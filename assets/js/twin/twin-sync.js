import { movementMatches } from '../controllers/CommandService.js';
import { Command } from '../models/Command.js';
import { isTwinDirection, TWIN_COMMANDS, TWIN_MOTION_LIMITS as limits } from './twin-motion.js';

const FRESH_MS = 30000;
const RECONCILE_MS = 4000;
const CORRELATION_MS = 5000;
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

function catalogFor(rows, vehicleId) {
  const catalog = new Map();
  for (const command of Command.forVehicle(rows, vehicleId)) {
    if (!command.active || command.code === 64 || !Object.hasOwn(TWIN_COMMANDS, command.code)) continue;
    if (catalog.has(command.code)) throw new TypeError('Código activo ambiguo.');
    catalog.set(command.code, command);
  }
  return catalog;
}

// One lifetime per selected REAL session. No write is retried.
export function createTwinSync({ vehicleId, api, connect, sessionValid, onChange, onPose,
  onStop, localClock = false, now = Date.now, elapsed = () => performance.now() }) {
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
  let leaving;
  let mayNeedStop = false;
  let stopRecorded = false;
  let deadline;
  let proofDeadline;
  let observation;
  let reconciling;
  let demo;
  let remoteDemo;
  const seen = new Set();
  const retired = new Map();

  function publish(phase) {
    if (scope.signal.aborted) return;
    if (phase) state.phase = phase;
    onChange({ ...state, stopping: stopPending, codes: [...catalog.keys()] });
  }

  function canArm() {
    return state.ready && state.ws === 'connected' && state.dispatch && inhibited(state.dispatch) &&
      catalog.has(0) && sessionValid() && !stopPending && !scope.signal.aborted;
  }

  function arm() {
    if (!canArm()) return false;
    state.armed = true;
    publish('Armado para registro lógico. Despacho físico inhibido.');
    return true;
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
    if (!stopPending && (shouldWrite || !latestRequest?.stop)) invalidate();
    remoteDemo = undefined;
    onStop();
    if (disarm) state.armed = false;
    if (request && shouldWrite && !scope.signal.aborted && !stopPending) {
      stopPending = true;
      publish(reason || 'STOP local. Solicitando registro de DETENER.');
      void drain();
    } else {
      publish(reason);
    }
  }

  function unsafe(phase, accessLost) {
    state.ready = false;
    state.dispatch = null;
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
    state.dispatch = value;
    if (!inhibited(value)) {
      const reason = 'Despacho físico sin inhibición verificada. REAL queda en observación.';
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
    const slot = { version };
    reconciling = slot;
    void (async () => {
      const dispatch = await api.getDispatch(options);
      if (scope.signal.aborted || version !== connection) return;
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
      if (scope.signal.aborted || version !== connection) return;
      const next = catalogFor(rows, vehicleId);
      if (state.armed && [...catalog.values()].some(command => next.get(command.code)?.id !== command.id)) {
        stop({ disarm: true, reason: 'Cambió el catálogo efectivo. Vuelve a armar al verificarlo.' });
      }
      catalog = next;
      state.stored = stored;
      state.demos = demos.filter(item => item?.id_vehiculo === vehicleId && Number.isInteger(item.id_demo) &&
        item.id_demo > 0 && typeof item.nombre === 'string' && item.activo === true);
      state.ready = true;
      setDispatch(dispatch);
      publish(first && inhibited(dispatch) ? 'WSS verificado. Armado requerido para registrar órdenes.' : undefined);
      if (first) history();
    })().catch(error => {
      if (version === connection && !scope.signal.aborted) {
        unsafe('Permisos o estado sin verificar. REAL desarmado.', [401, 403, 404].includes(error.status));
      }
    }).finally(() => { if (reconciling === slot) reconciling = undefined; });
  }

  function socketState(value) {
    if (scope.signal.aborted) return;
    state.ws = value;
    if (state.ready || snapshot) {
      connection += 1;
      snapshot = state.ready = false;
      stop({ disarm: true, reason: 'WSS interrumpido. Parada visual y REAL desarmado.' });
    } else publish();
  }

  function animate(event, durationMs) {
    if (event.codigo === 64 || !Object.hasOwn(TWIN_COMMANDS, event.codigo)) return;
    if (isTwinDirection(event.codigo) && durationMs < limits.minDurationMs && event.tipo_evento !== 'demo_movimiento') {
      onStop();
      return;
    }
    if (isTwinDirection(event.codigo)) stopRecorded = false;
    onPose(event.codigo, { durationMs }, event);
  }

  function match(ticket) {
    if (ticket.matched || ticket !== latestRequest || !ticket.response ||
        elapsed() - ticket.started > CORRELATION_MS || ticket.events.length >= MAX_CANDIDATES) return;
    const matches = ticket.events.filter(event => movementMatches(event, ticket.response));
    if (matches.length !== 1) return;
    ticket.matched = true;
    clearTimeout(proofDeadline);
    const event = matches[0];
    if (event !== state.events[0]) return;
    const remaining = isTwinDirection(event.codigo)
      ? Math.max(0, Math.floor(ticket.until - elapsed())) : ticket.durationMs;
    if (!ticket.stop) animate(event, remaining);
    publish(ticket.stop ? 'DETENER registrado y observado por WSS.' :
      'Orden registrada y correlacionada por WSS. Pose estimada.');
  }

  function eventReceived(event) {
    if (scope.signal.aborted || state.ws !== 'connected' || event.id_vehiculo !== vehicleId) return;
    if (event.tipo_evento === 'estado_actual') {
      if (snapshot) return;
      snapshot = true;
      const date = eventTime(event.timestamp, localClock);
      if (Number.isFinite(date) && date <= now() + FRESH_MS) watermark = Math.max(watermark, date);
      state.stored = event.estado;
      reconcile();
      return;
    }
    const time = eventTime(event.timestamp, localClock);
    if (!snapshot || !event.id_evento || seen.has(event.id_evento) || !Number.isFinite(time) ||
        Math.abs(now() - time) > FRESH_MS || time < watermark) return;
    if (!['movimiento', 'demo_inicio', 'demo_movimiento', 'demo_fin', 'demo_cancelada', 'demo_error']
      .includes(event.tipo_evento)) return;
    seen.add(event.id_evento);
    if (seen.size > 256) seen.delete(seen.values().next().value);
    watermark = time;
    state.events = [event, ...state.events].slice(0, 10);
    if (event.tipo_evento === 'movimiento') {
      const pending = latestRequest;
      const candidate = pending?.command?.id === event.id_comando && pending.started !== undefined &&
        !pending.matched && elapsed() - pending.started <= CORRELATION_MS;
      state.stored = { comando: event.comando };
      if (event.codigo === 0) {
        if (!pending?.stop && !stopPending) {
          mayNeedStop = false;
          stopRecorded = true;
          stop({ request: false, reason: 'DETENER registrado por WSS.' });
        } else onStop();
        animate(event);
      }
      if (candidate) {
        if (pending.events.length < MAX_CANDIDATES) pending.events.push(event);
        match(pending);
      } else if (event.codigo !== 0 && !stopPending && !(retired.get(event.id_comando) > elapsed()) &&
          (!pending?.response || !movementMatches(event, pending.response))) {
        animate(event, isTwinDirection(event.codigo) ? limits.defaultDurationMs : undefined);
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
        animate(event, Math.min(event.duracion_ms, 12000));
      }
    } else if (remoteDemo?.id === event.id_demo || demo?.id === event.id_demo) {
      remoteDemo = demo = undefined;
      mayNeedStop = false;
      onStop();
    }
    publish();
  }

  async function write(ticket) {
    let attempted = false;
    try {
      const dispatch = await api.getDispatch(options);
      if (scope.signal.aborted) return;
      setDispatch(dispatch);
      if (!inhibited(dispatch) || !sessionValid() ||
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
      attempted = true;
      ticket.started = elapsed();
      if (!ticket.stop) {
        if (ticket.demoId) demo = { id: ticket.demoId, acceptEvents: true };
        mayNeedStop = mayNeedStop || Boolean(ticket.demoId) ||
          (ticket.command && isTwinDirection(ticket.command.code));
        if (mayNeedStop) stopRecorded = false;
        if (ticket.command && isTwinDirection(ticket.command.code)) {
          clearTimeout(deadline);
          deadline = setTimeout(() => stop({ reason: 'Plazo vencido. STOP local y solicitud de DETENER.' }), remaining);
        }
      }
      if (ticket.demoId) {
        await api.startDemo(ticket.demoId);
        if (ticket === latestRequest) publish('DEMO programada aceptada. Sus pasos se observan por WSS.');
        return;
      }
      const response = await api.sendCommand(ticket.command.id);
      if (scope.signal.aborted || ticket !== latestRequest) return;
      if (response.codigo !== ticket.command.code || response.comando !== ticket.command.name) {
        stop({ disarm: true, reason: 'Respuesta distinta al catálogo efectivo. REAL desarmado.' });
        return;
      }
      if (ticket.stop) {
        mayNeedStop = false;
        stopRecorded = true;
        demo = undefined;
      }
      ticket.response = response;
      publish(ticket.stop ? 'DETENER aceptado y registrado. Esperando confirmación WSS.' :
        'Orden aceptada y registrada. Esperando evento WSS.');
      match(ticket);
      if (!ticket.matched && ticket === latestRequest) {
        clearTimeout(proofDeadline);
        const remainingProof = Math.max(0, CORRELATION_MS - (elapsed() - ticket.started));
        proofDeadline = setTimeout(() => {
          if (ticket === latestRequest) publish(ticket.stop ? 'DETENER registrado por HTTP. Evento WSS sin confirmar.'
            : 'Registro HTTP confirmado. Evento WSS sin confirmar.');
        }, remainingProof);
      }
      history();
    } catch {
      if (scope.signal.aborted) return;
      if (ticket.stop) {
        state.armed = false;
        publish('STOP visual. Registro de DETENER sin confirmar.');
      } else if (ticket === latestRequest || !attempted) {
        stop({ disarm: true, reason: 'Orden rechazada o resultado incierto. REAL desarmado.' });
      }
    }
  }

  async function drain() {
    if (draining) return;
    draining = true;
    try {
      while (!scope.signal.aborted && (stopPending || waiting)) {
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

  function send(code, durationMs) {
    const command = catalog.get(code);
    if (!state.armed || !canArm() || demo || remoteDemo || code === 0) return false;
    if (!command) {
      publish('El catálogo efectivo no autoriza esa orden en REAL.');
      return false;
    }
    const directional = isTwinDirection(code);
    if (directional) {
      durationMs ??= limits.defaultDurationMs;
      if (!Number.isInteger(durationMs) || durationMs < limits.minDurationMs || durationMs > limits.extendedDurationMs) return false;
    }
    return enqueue({ command, durationMs, until: directional ? elapsed() + durationMs : undefined });
  }

  const socket = connect({ onState: socketState, onEvent: eventReceived, signal: options.signal });
  async function groq() {
    try { state.groq = (await api.getVoiceHealth(options)).providers.groq; }
    catch { state.groq = null; }
    publish();
  }
  const poll = setInterval(reconcile, RECONCILE_MS);
  publish();
  socket.start();
  void groq();

  return { arm, canArm, stop, send, armed: () => state.armed,
    canSend: code => state.armed && canArm() && catalog.has(code) && !demo && !remoteDemo,
    play(id) {
      return state.armed && canArm() && !demo && !remoteDemo &&
        state.demos.some(item => item.id_demo === id) && enqueue({ demoId: id });
    },
    leave() {
      stop({ disarm: true, reason: 'Saliendo de REAL. STOP visual.' });
      return draining ? new Promise(resolve => { leaving = resolve; }) : Promise.resolve();
    },
    close() {
      scope.abort();
      clearInterval(poll);
      invalidate();
      socket.stop();
      onStop();
    },
  };
}
