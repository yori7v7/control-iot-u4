import { movementMatches } from '../controllers/CommandService.js';
import { Command } from '../models/Command.js';
import { leaseClock, leaseDeadline, maintainLease, renewWithFallback } from '../services/physical-heartbeat.js?v=5';
import { isTwinDirection, TWIN_COMMANDS, TWIN_MOTION_LIMITS as limits,
  TWIN_ORIGINAL_ESTIMATE_MS, TWIN_ORIGINAL_PULSE_MS } from './twin-motion.js';
import { createTwinPhysicalEvents, isPhysicalEvidence, isPhysicalMovement } from './twin-physical-events.js';

const FRESH_MS = 30000;
const RECONCILE_MS = 4000;
const CORRELATION_MS = 5000;
const STOP_ACK_MS = 2500;
const MAX_CANDIDATES = 16;

function eventTime(value, localClock) {
  if (typeof value !== 'string') return NaN;
  const normalized = localClock || /(?:Z|[+-]\d{2}:\d{2})$/i.test(value) ? value : value + 'Z';
  const fraction = /\.(\d{4,})/.exec(normalized)?.[1].slice(3, 6) ?? '';
  return Date.parse(normalized) + Number('0.' + fraction);
}

function inhibited(status) {
  return status.estado === 'inhibido' && status.demo_original === false &&
    status.demo_original_pendiente === false;
}

function physicalReady(status) {
  return status?.estado === 'disponible_con_ack' && status.protocolo_dispositivo === 'iot43-e1' &&
    status.dispositivo_listo === true;
}

function catalogFor(rows, vehicleId, originalAllowed) {
  const catalog = new Map();
  for (const command of Command.forVehicle(rows, vehicleId)) {
    if (!command.active || (command.code === 64 && !originalAllowed) || !Object.hasOwn(TWIN_COMMANDS, command.code)) continue;
    if (catalog.has(command.code)) throw new TypeError('Código activo ambiguo.');
    catalog.set(command.code, command);
  }
  return catalog;
}

// One lifetime per selected remote mode. No write is retried.
export function createTwinSync({ vehicleId, api, connect, sessionValid, onChange, onPose,
  onStop, physicalBuyer = false, controlMode = physicalBuyer ? 'physical' : 'logical',
  localClock = false, now = Date.now, elapsed = () => performance.now(),
  heartbeat = (permit, since, lost, settings) =>
    maintainLease(renewWithFallback(api, settings.renew), permit, since, lost, settings),
  voiceHealth = options => api.getVoiceHealth(options) }) {
  const scope = new AbortController();
  const options = { signal: scope.signal };
  const state = { ws: 'connecting', ready: false, armed: false, dispatch: null,
    phase: 'Verificando sesión, catálogo y WSS.', history: [], events: [], demos: [],
    stored: null, groq: null };
  let snapshot = false;
  let catalog = new Map();
  let connection = 0;
  let watermark = -Infinity;
  let latestRequest;
  let waiting;
  let draining = false;
  let stopPending = false;
  let priorityStop;
  let lease;
  let leaseUntil = 0;
  let turnWss = false;
  let closeHeartbeat;
  let armAttempt = 0;
  let claiming = false;
  let leaving;
  let mayNeedStop = false;
  let stopRecorded = false;
  let deadline;
  let proofDeadline;
  let observation;
  let reconciling;
  let demo;
  let remoteDemo;
  let originalUntil = 0;
  const seen = new Set();
  const retired = new Map();
  const acknowledged = new Set();
  const evidenceOrder = new Map();
  const physical = createTwinPhysicalEvents({ now, confirm: confirmPhysicalTicket, apply({ movement, id, remainingMs, demoAgeMs }) {
    acknowledged.add(id);
    if (acknowledged.size > 128) acknowledged.delete(acknowledged.values().next().value);
    if (movement.codigo === 0) {
      const original = originalPending();
      originalUntil = 0;
      animate(movement, 0);
      publish(original ? 'DETENER reconocido. Cancelación de DEMO original solicitada.'
        : 'DETENER reconocido por el dispositivo. Salida reportada en cero.');
    } else if (!priorityStop) {
      if (movement.codigo === 128) originalUntil = 0;
      animate(movement, remainingMs, demoAgeMs);
      publish(movement.codigo === 64 ? 'Pulso Q6 reconocido. Secuencia estimada.'
        : 'ACK recibido del dispositivo. Pose estimada.');
    }
  } });

  function confirmPhysicalTicket(ticket, time) {
    if (time <= ticket.physicalAfter) return;
    ticket.signed = true;
    if (priorityStop !== ticket) return;
    mayNeedStop = false;
    stopRecorded = true;
    demo = undefined;
    finishPhysicalStop(ticket);
  }

  function publish(phase) {
    if (scope.signal.aborted) return;
    if (phase) state.phase = phase;
    onChange({ ...state, stopping: stopPending, codes: [...catalog.keys()],
      physical: Boolean(lease), claiming });
  }

  function canArm() {
    return state.ready && state.ws === 'connected' && state.dispatch &&
      (controlMode === 'physical' ? physicalBuyer && physicalReady(state.dispatch) : inhibited(state.dispatch)) &&
      catalog.has(0) && sessionValid() && (!lease || leaseClock() < leaseUntil) &&
      !stopPending && !claiming && !scope.signal.aborted;
  }

  function originalPending() {
    return elapsed() < originalUntil || state.dispatch?.demo_original_pendiente === true;
  }

  function arm() {
    if (!canArm()) return false;
    if (controlMode === 'physical') return armPhysical();
    state.armed = true;
    publish('Registro iniciado. Las órdenes solo se guardan en el servidor.');
    return true;
  }

  async function armPhysical() {
    const attempt = ++armAttempt;
    claiming = true;
    publish('Solicitando turno físico al servidor.');
    const started = leaseClock();
    try {
      const proof = await (turnWss ? socket.controlTurn(null) : api.maintainPhysicalControl());
      const granted = proof.permiso_control;
      const grantedSince = Number.isInteger(proof.vigencia_ms) ? started : leaseClock();
      const until = leaseDeadline(proof, grantedSince);
      if (attempt !== armAttempt || scope.signal.aborted || !sessionValid() ||
          state.ws !== 'connected' || !physicalReady(state.dispatch) || until <= leaseClock()) {
        void api.releasePhysicalControl(granted).catch(() => {});
        return false;
      }
      lease = granted;
      leaseUntil = until;
      closeHeartbeat = heartbeat(granted, grantedSince, reason => {
        if (lease === granted) stop({ disarm: true, reason: reason + ' Control desarmado.' });
      }, {
        ownerAlive: () => lease === granted && state.ws === 'connected' && sessionValid(),
        renew: turnWss ? (permit, limits) => socket.controlTurn(permit, limits) : undefined,
        initialUntil: until, clock: leaseClock,
        onProof: expires => { if (lease === granted) leaseUntil = expires; },
      });
      state.armed = true;
      publish('Control físico habilitado. Las órdenes se envían al dispositivo.');
      return true;
    } catch {
      if (attempt !== armAttempt) return false;
      if (lease) releaseLease();
      publish('El turno físico no está disponible.');
      return false;
    } finally {
      claiming = false;
      publish();
    }
  }

  function releaseLease() {
    armAttempt += 1;
    closeHeartbeat?.();
    closeHeartbeat = undefined;
    const previous = lease;
    lease = undefined;
    leaseUntil = 0;
    if (previous) void api.releasePhysicalControl(previous).catch(() => {});
  }

  function invalidate() {
    if (latestRequest?.command && latestRequest.started !== undefined && !latestRequest.matched) {
      retired.set(latestRequest.command.id, elapsed() + FRESH_MS);
    }
    latestRequest = waiting = undefined;
    // A planned start only accepts its events once its POST has actually started.
    if (demo) demo.acceptEvents = false;
    clearTimeout(deadline);
    clearTimeout(proofDeadline);
  }

  function stop({ disarm = false, reason, request = true, force = false } = {}) {
    const shouldWrite = mayNeedStop || (force && state.armed && !stopRecorded);
    const permit = lease;
    if (!permit) originalUntil = 0;
    if (!stopPending && (shouldWrite || !latestRequest?.stop)) invalidate();
    remoteDemo = undefined;
    if (controlMode !== 'physical' || disarm || force || shouldWrite || !request) onStop();
    if (disarm) {
      state.armed = false;
      releaseLease();
    }
    if (request && shouldWrite && !scope.signal.aborted && !stopPending) {
      stopPending = true;
      publish(reason || 'STOP local. Solicitando registro de DETENER.');
      const command = catalog.get(0);
      if (permit && command) {
        const ticket = { command, stop: true, events: [], physicalStop: permit };
        priorityStop = latestRequest = ticket;
        void write(ticket).finally(() => {
          if (priorityStop !== ticket) return;
          if (!state.armed) { finishPhysicalStop(ticket); return; }
          ticket.ackTimer = setTimeout(() => {
            if (priorityStop !== ticket) return;
            stop({ disarm: true, request: false, reason: 'DETENER sin ACK del dispositivo. Control desarmado.' });
            finishPhysicalStop(ticket);
          }, STOP_ACK_MS);
        });
      } else void drain();
    } else {
      publish(reason);
    }
  }

  function finishPhysicalStop(ticket) {
    if (priorityStop !== ticket) return;
    clearTimeout(ticket.ackTimer);
    priorityStop = undefined;
    stopPending = false;
    publish();
    void drain();
  }

  function unsafe(phase, accessLost) {
    state.ready = false;
    state.dispatch = null;
    physical.reset();
    if (accessLost) {
      catalog.clear();
      state.history = [];
      state.events = [];
      state.demos = [];
      state.stored = null;
    }
    stop({ disarm: true, reason: phase, request: false });
  }

  function setDispatch(value) {
    const wasInhibited = state.dispatch && inhibited(state.dispatch);
    const wasPhysical = physicalReady(state.dispatch);
    state.dispatch = value;
    if (physicalReady(value)) {
      if (state.armed && !lease) stop({ disarm: true, request: false, reason: 'Se detuvo el registro. El servidor habilitó el despacho físico.' });
      else if (!wasPhysical) publish(controlMode === 'physical' && physicalBuyer
        ? 'Dispositivo verificado. Habilita el control cuando el equipo esté listo.'
        : 'Despacho físico disponible. El registro lógico requiere despacho inhibido.');
      return;
    }
    if (wasPhysical || lease) {
      stop({ disarm: true, request: false, reason: 'Enlace físico perdido. Control desarmado.' });
      return;
    }
    if (!inhibited(value)) {
      const reason = 'Control suspendido. Puedes observar la unidad.';
      if (state.armed || wasInhibited) stop({ disarm: true, request: false, reason });
      else publish(reason);
    }
  }

  function history() {
    if (scope.signal.aborted || observation) return;
    const version = connection;
    observation = api.getMovementHistory(options).then(rows => {
      if (version === connection && state.ready) state.history = rows;
    }).catch(() => {}).finally(() => { observation = undefined; publish(); });
  }

  function reconcile() {
    if (!snapshot || scope.signal.aborted) return;
    if (reconciling?.version === connection) return;
    const version = connection;
    const attempt = armAttempt;
    const slot = { version };
    reconciling = slot;
    const current = () => !scope.signal.aborted && version === connection && attempt === armAttempt;
    void (async () => {
      const dispatch = await api.getDispatch(options);
      if (!current()) return;
      const first = !state.ready;
      if (!first && dispatch.revision_comandos !== undefined &&
          dispatch.revision_comandos === state.dispatch?.revision_comandos) {
        setDispatch(dispatch);
        publish();
        return;
      }
      const [rows, stored, demos] = await Promise.all([api.getCommands(options),
        first ? api.getVehicleState(options) : state.stored,
        first ? api.getDemos(options) : state.demos]);
      if (!current()) return;
      const next = catalogFor(rows, vehicleId, controlMode === 'physical'
        ? dispatch.demo_original === true : inhibited(dispatch) && dispatch.demo_original_logica === true);
      if (state.armed && [...catalog.values()].some(command => next.get(command.code)?.id !== command.id)) {
        stop({ disarm: true, reason: 'Cambió el catálogo efectivo. Vuelve a armar al verificarlo.' });
      }
      catalog = next;
      state.stored = stored;
      state.demos = demos.filter(item => item?.id_vehiculo === vehicleId && Number.isInteger(item.id_demo) &&
        item.id_demo > 0 && typeof item.nombre === 'string' && item.activo === true);
      state.ready = true;
      setDispatch(dispatch);
      publish(first && inhibited(dispatch)
        ? (controlMode === 'physical' ? 'Despacho físico inhibido. El equipo permanece en observación.'
          : 'Conexión verificada. Inicia el registro para guardar órdenes.')
        : undefined);
      if (first) history();
    })().catch(error => {
      if (current()) {
        const accessLost = !sessionValid() || [401, 403, 404].includes(error.status);
        const transient = ['network', 'timeout'].includes(error.kind) || [502, 503, 504].includes(error.status);
        // The authenticated renewal verifies the turn while a status request has a transient failure.
        if (state.ws === 'connected' && (lease || physicalReady(state.dispatch)) &&
            !accessLost && transient) {
          publish('WSS sigue en línea. Consulta de estado pendiente.');
        } else unsafe('Permisos o estado sin verificar. Control suspendido.', accessLost);
      }
    }).finally(() => { if (reconciling === slot) reconciling = undefined; });
  }

  function socketState(value) {
    if (scope.signal.aborted || value === state.ws) return;
    state.ws = value;
    if (value !== 'connected') turnWss = false;
    if (state.ready || snapshot) {
      connection += 1;
      snapshot = state.ready = false;
      physical.reset();
      stop({ disarm: true, reason: 'Conexión interrumpida. Control suspendido.' });
    } else publish();
  }

  function animate(event, durationMs, demoAgeMs) {
    if (!Object.hasOwn(TWIN_COMMANDS, event.codigo)) return;
    if (event.fisico && isTwinDirection(event.codigo) && !Number.isInteger(durationMs)) return;
    if (isTwinDirection(event.codigo) && durationMs < limits.minDurationMs && event.tipo_evento !== 'demo_movimiento') {
      onStop();
      return;
    }
    if (event.codigo === 64) {
      originalUntil = elapsed() + TWIN_ORIGINAL_ESTIMATE_MS - (demoAgeMs ?? 0);
    }
    if (isTwinDirection(event.codigo) || event.codigo === 64) stopRecorded = false;
    onPose(event.codigo, { durationMs, ...(demoAgeMs !== undefined && { demoAgeMs }) }, event);
  }

  function remainingDuration(event, time) {
    return Math.max(0, Math.floor(event.duracion_ms - Math.max(0, now() - time)));
  }

  function match(ticket) {
    if (ticket.matched || ticket !== latestRequest || !ticket.response ||
        elapsed() - ticket.started > CORRELATION_MS || ticket.events.length >= MAX_CANDIDATES) return;
    const matches = ticket.events.filter(event => movementMatches(event, ticket.response));
    if (matches.length !== 1) return;
    ticket.matched = true;
    clearTimeout(proofDeadline);
    const event = matches[0];
    if (event.fisico) {
      if (!acknowledged.has(event.id_evento)) publish('Orden registrada por HTTP y WSS. Esperando ACK.');
      return;
    }
    if (event !== state.events[0]) return;
    let remaining = ticket.durationMs;
    if (isTwinDirection(event.codigo)) {
      remaining = Math.max(0, Math.floor(ticket.until - elapsed()));
      if (Number.isInteger(event.duracion_ms)) {
        remaining = Math.min(remaining, remainingDuration(event, eventTime(event.timestamp, localClock)));
      }
    }
    if (!ticket.stop && event.codigo !== 64) animate(event, remaining);
    publish(ticket.stop ? 'DETENER registrado y observado por WSS.' :
      'Orden registrada y correlacionada por WSS. Pose estimada.');
  }

  function eventReceived(event) {
    if (scope.signal.aborted || state.ws !== 'connected' || event.id_vehiculo !== vehicleId) return;
    if (event.tipo_evento === 'estado_actual') {
      if (snapshot) return;
      snapshot = true;
      turnWss = event.turno_fisico_wss === true;
      const date = eventTime(event.timestamp, localClock);
      if (Number.isFinite(date) && date <= now() + FRESH_MS) watermark = Math.max(watermark, date);
      state.stored = event.estado;
      reconcile();
      return;
    }
    const time = eventTime(event.timestamp, localClock);
    const evidence = isPhysicalEvidence(event);
    const physicalMovement = isPhysicalMovement(event);
    const stream = evidence ? 'evidence' : event.tipo_evento === 'movimiento' ? 'movement' : 'demo';
    const previous = evidenceOrder.get(stream) ?? (stream === 'movement' ? watermark : -Infinity);
    if (!snapshot || !event.id_evento || seen.has(event.id_evento) || !Number.isFinite(time) ||
        Math.abs(now() - time) > FRESH_MS || (!evidence && !physicalMovement && time < previous)) return;
    if (!['movimiento', 'demo_inicio', 'demo_movimiento', 'demo_fin', 'demo_cancelada', 'demo_error',
      'despachado', 'ack_dispositivo']
      .includes(event.tipo_evento)) return;
    seen.add(event.id_evento);
    if (seen.size > 256) seen.delete(seen.values().next().value);
    if (!evidence && !physicalMovement) evidenceOrder.set(stream, time);
    if (stream === 'movement' && !physicalMovement) watermark = Math.max(watermark, time);
    state.events = [event, ...state.events].slice(0, 10);
    const pending = latestRequest;
    const candidate = pending?.started !== undefined && pending.command?.id === event.id_comando &&
      elapsed() - pending.started <= CORRELATION_MS;
    if (evidence || physicalMovement) {
      if (physicalMovement && event.tipo_evento === 'movimiento') {
        state.stored = { comando: event.comando };
        if (candidate && !pending.matched && pending.events.length < MAX_CANDIDATES) {
          pending.events.push(event);
          match(pending);
        } else if (!candidate) history();
      }
      physical.accept(event, time, candidate && (lease || pending.physicalStop) ? pending : undefined);
      publish();
      return;
    }
    if (event.tipo_evento === 'movimiento') {
      state.stored = { comando: event.comando };
      if (event.codigo === 64 && event.duracion_ms === TWIN_ORIGINAL_PULSE_MS && !stopPending &&
          now() - time < TWIN_ORIGINAL_ESTIMATE_MS) {
        animate(event, event.duracion_ms, Math.max(0, now() - time));
      }
      if (event.codigo === 0) {
        originalUntil = 0;
        if (!pending?.stop && !stopPending) {
          mayNeedStop = false;
          stopRecorded = true;
          stop({ request: false, reason: 'DETENER registrado por WSS.' });
        } else onStop();
        animate(event);
      }
      if (candidate && !pending.matched) {
        if (pending.events.length < MAX_CANDIDATES) pending.events.push(event);
        match(pending);
      } else if (!event.fisico && event.codigo !== 0 && event.codigo !== 64 && !stopPending && !(retired.get(event.id_comando) > elapsed()) &&
          (!pending?.response || !movementMatches(event, pending.response))) {
        if (!isTwinDirection(event.codigo)) animate(event);
        else if (Number.isInteger(event.duracion_ms)) animate(event, remainingDuration(event, time));
        else {
          onStop();
          publish('Orden registrada. El servidor no informó su duración.');
        }
      }
      if (!pending || pending.command?.id !== event.id_comando) history();
    } else if (event.tipo_evento === 'demo_inicio') {
      if ((!demo || demo.acceptEvents) && !stopPending) {
        remoteDemo = { id: event.id_demo, step: 0 };
        stopRecorded = false;
      }
    } else if (event.tipo_evento === 'demo_movimiento') {
      if (remoteDemo?.id === event.id_demo && remoteDemo.step < event.orden && !stopPending) {
        remoteDemo.step = event.orden;
        if (!event.fisico) animate(event, Math.min(event.duracion_ms, 12000));
      }
    } else if ((remoteDemo?.id === event.id_demo || demo?.id === event.id_demo) &&
        (!event.fisico || !physical.newerThan(time))) {
      remoteDemo = demo = undefined;
      mayNeedStop = false;
      onStop();
    }
    publish();
  }

  async function write(ticket) {
    try {
      const dispatch = ticket.physicalStop || lease ? state.dispatch : await api.getDispatch(options);
      if (scope.signal.aborted) return;
      if (!ticket.physicalStop) setDispatch(dispatch);
      const permit = ticket.physicalStop || (physicalReady(dispatch) && lease && leaseClock() < leaseUntil && lease);
      if ((!permit && !inhibited(dispatch)) || !sessionValid() ||
          (!ticket.stop && (!state.armed || (ticket !== latestRequest)))) {
        if (ticket.stop) publish('STOP visual. Registro de DETENER sin confirmar.');
        return;
      }
      if (!ticket.stop && state.dispatch.revision_comandos !== undefined &&
          ticket.revision !== state.dispatch.revision_comandos) {
        stop({ disarm: true, reason: 'El catálogo cambió antes del envío. Orden descartada.' });
        reconcile();
        return;
      }
      const remaining = ticket.until === undefined ? undefined : Math.floor(ticket.until - elapsed());
      if (remaining !== undefined && remaining < limits.minDurationMs) {
        stop({ reason: 'La dirección venció antes de enviarse.' });
        return;
      }
      ticket.started = elapsed();
      ticket.physicalAfter = physical.confirmedAt();
      if (!ticket.stop) {
        if (ticket.demoId) demo = { id: ticket.demoId, acceptEvents: true };
        mayNeedStop = mayNeedStop || Boolean(ticket.demoId) ||
          (ticket.command && (isTwinDirection(ticket.command.code) || ticket.command.code === 64));
        if (mayNeedStop) stopRecorded = false;
        if (ticket.command && isTwinDirection(ticket.command.code) && !permit) {
          clearTimeout(deadline);
          deadline = setTimeout(() => stop({ reason: 'Plazo vencido. STOP local y solicitud de DETENER.' }), remaining);
        }
      }
      if (ticket.demoId) {
        await api.startDemo(ticket.demoId, permit || undefined);
        if (ticket === latestRequest) publish('DEMO programada aceptada. Sus pasos se observan por WSS.');
        return;
      }
      const response = await api.sendCommand(ticket.command.id, permit || remaining !== undefined || ticket.command.code === 64 ? {
        ...(permit && { permiso_control: permit }),
        duracion_ms: ticket.stop ? 0 : remaining ?? ticket.durationMs ?? 300,
        modalidad: { manual: 'manual', gestures: 'gestos', sensors: 'sensores', voice: 'voz' }[ticket.mode] || 'manual',
      } : undefined);
      if (scope.signal.aborted || ticket !== latestRequest) return;
      if (response.codigo !== ticket.command.code || response.comando !== ticket.command.name) {
        stop({ disarm: true, reason: 'Respuesta distinta al catálogo efectivo. Control suspendido.' });
        return;
      }
      if (ticket.stop) {
        if (!ticket.physicalStop) {
          mayNeedStop = false;
          stopRecorded = true;
          demo = undefined;
        }
      }
      ticket.response = response;
      match(ticket);
      if (!ticket.matched) publish(ticket.stop ? 'DETENER aceptado y registrado. Esperando confirmación WSS.' :
        'Orden aceptada y registrada. Esperando evento WSS.');
      if (!ticket.matched && ticket === latestRequest) {
        clearTimeout(proofDeadline);
        const remainingProof = Math.max(0, CORRELATION_MS - (elapsed() - ticket.started));
        proofDeadline = setTimeout(() => {
          if (ticket === latestRequest) publish(ticket.stop ? 'DETENER registrado por HTTP. Evento WSS sin confirmar.'
            : 'Registro HTTP confirmado. Evento WSS sin confirmar.');
        }, remainingProof);
      }
      history();
    } catch (error) {
      if (scope.signal.aborted) return;
      if (ticket !== latestRequest) return;
      if (ticket.signed && ![401, 403, 409].includes(error.status)) return;
      if (ticket.stop) {
        if (ticket.physicalStop && state.armed && (['network', 'timeout'].includes(error.kind) ||
            [502, 503, 504].includes(error.status))) {
          publish('STOP solicitado. Esperando confirmación del dispositivo.');
        } else stop({ disarm: true, request: false, reason: 'STOP visual. Registro de DETENER sin confirmar.' });
      } else {
        stop({ disarm: true, reason: 'Orden rechazada o resultado incierto. Control suspendido.' });
      }
    }
  }

  async function drain() {
    if (draining) return;
    draining = true;
    try {
      while (!scope.signal.aborted && !priorityStop && (stopPending || waiting)) {
        if (stopPending) {
          const command = catalog.get(0);
          if (command) {
            latestRequest = { command, events: [], stop: true };
            await write(latestRequest);
          } else publish('STOP visual. DETENER ausente del catálogo.');
          stopPending = false;
          publish();
        } else {
          const ticket = waiting;
          waiting = undefined;
          await write(ticket);
        }
      }
    } finally {
      draining = false;
      leaving?.();
      leaving = undefined;
    }
  }

  function enqueue(values) {
    if (latestRequest?.command && !latestRequest.matched && latestRequest.started !== undefined) {
      retired.set(latestRequest.command.id, elapsed() + FRESH_MS);
    }
    clearTimeout(proofDeadline);
    latestRequest = waiting = { ...values, events: [], revision: state.dispatch.revision_comandos };
    publish('Orden solicitada. Verificando inhibición y permisos.');
    void drain();
    return true;
  }

  function send(code, durationMs, mode) {
    const command = catalog.get(code);
    if (!state.armed || !canArm() || demo || remoteDemo || code === 0) return false;
    if (!command) {
      publish('Esa orden no está autorizada para la unidad.');
      return false;
    }
    if (code === 64) {
      if (originalPending()) return false;
      durationMs = TWIN_ORIGINAL_PULSE_MS;
      originalUntil = elapsed() + TWIN_ORIGINAL_ESTIMATE_MS;
    } else if (lease && originalPending() && code !== 128) return false;
    const directional = isTwinDirection(code);
    if (directional) {
      if (controlMode !== 'physical') durationMs ??= limits.defaultDurationMs;
      const max = mode === 'voice' ? limits.extendedDurationMs : limits.maxDurationMs;
      if (!Number.isInteger(durationMs) || durationMs < limits.minDurationMs || durationMs > max) return false;
    }
    return enqueue({ command, durationMs, mode, until: directional ? elapsed() + durationMs : undefined });
  }

  const socket = connect({ onState: socketState, onEvent: eventReceived, signal: options.signal });
  async function groq() {
    try { state.groq = (await voiceHealth(options)).providers.groq; }
    catch { state.groq = null; }
    publish();
  }
  const poll = setInterval(reconcile, RECONCILE_MS);
  publish();
  socket.start();
  void groq();

  return { arm, canArm, stop, send, armed: () => state.armed,
    neutral: () => state.armed && Boolean(lease) && !mayNeedStop && !stopPending && !waiting,
    stopping: () => stopPending,
    canSend: code => state.armed && canArm() && catalog.has(code) && !demo && !remoteDemo &&
      (!originalPending() || (code !== 64 && (!lease || code === 128))),
    play(id) {
      return state.armed && canArm() && !demo && !remoteDemo && !(lease && originalPending()) &&
        state.demos.some(item => item.id_demo === id) && enqueue({ demoId: id });
    },
    leave() {
      stop({ disarm: true, reason: 'Cambio de modo. Se detuvo el gemelo.' });
      return draining ? new Promise(resolve => { leaving = resolve; }) : Promise.resolve();
    },
    close() {
      releaseLease();
      scope.abort();
      clearInterval(poll);
      if (priorityStop) clearTimeout(priorityStop.ackTimer);
      priorityStop = undefined;
      invalidate();
      socket.stop();
      onStop();
    },
  };
}
