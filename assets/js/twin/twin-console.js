import { JoystickController } from '../controllers/JoystickController.js';
import { DashboardView } from '../ui/DashboardView.js';
import { ConnectionIndicators } from '../ui/ConnectionIndicators.js';
import { ApiClient } from '../services/ApiClient.js';
import { ConnectionService } from '../services/ConnectionService.js';
import { WebSocketClient } from '../services/WebSocketClient.js';
import { startBrowserHeartbeat } from '../services/physical-heartbeat.js?v=2';
import { formatCommandName } from '../ui/commandLabels.js';
import { mountGestures } from '../modalities/gestures.js';
import { mountSensors } from '../modalities/sensors.js';
import { mountVoice, remoteVoiceHealth } from '../modalities/voice.js';
import { createForkliftModel } from './twin-model.js';
import { createTwinMotion, isTwinDirection, TWIN_COMMANDS, TWIN_MOTION_LIMITS } from './twin-motion.js';
import { createTwinRenderer } from './twin-renderer.js';
import { createTwinArbiter } from './twin-arbiter.js';
import { createTwinHorn } from './twin-horn.js';
import { createTwinSync } from './twin-sync.js';

const controls = { gestures: mountGestures, sensors: mountSensors, voice: mountVoice };
const commandCodes = Object.fromEntries(Object.entries(TWIN_COMMANDS).map(([code, key]) => [key, Number(code)]));
const sourceLabels = { manual: 'Manual', gestures: 'Gestos', sensors: 'Giroscopio', voice: 'Voz', programa: 'DEMO programada' };
const stateLabels = {
  detenido: 'Detenido', demostracion: 'DEMO original estimada', programa: 'Recorrido de práctica',
  vencido: 'Orden vencida', finalizado: 'DEMO finalizada', interrumpido: 'Interrumpido', limite: 'Límite del área',
};
// In-process equivalent of the repository's existing practice sequence.
const practiceRun = [[1, 900], [0, 250], [4, 900], [0, 250], [0, 100]];
const decimal = new Intl.NumberFormat('es-MX', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const commandLabel = code => formatCommandName(TWIN_COMMANDS[code]);
const deviceLabels = { inhibido: 'Despacho inhibido · conexión no informada',
  sin_dispositivo: 'Sin dispositivo conectado', disponible_sin_ack: 'Conectado · sin ACK',
  disponible_con_ack: 'Conectado · ACK firmado' };
const eventLabels = { demo_inicio: 'DEMO iniciada', demo_fin: 'DEMO finalizada',
  demo_cancelada: 'DEMO cancelada', demo_error: 'DEMO interrumpida',
  despachado: 'Despachado', ack_dispositivo: 'ACK del dispositivo' };

export function mountTwinConsole({ signal, voiceToken, platform = () => null }) {
  if (signal.aborted) return;
  const id = value => document.getElementById(value);
  const dashboard = new DashboardView(document);
  const section = id('twin-console-template').content.firstElementChild.cloneNode(true);
  const select = selector => section.querySelector(selector);
  const stop = id('stop');
  const stopPosition = document.createComment('parada del panel');
  stop.before(stopPosition);
  select('.twin-mode-actions').append(stop);
  const manual = id('joystick').closest('.drive-panel');
  const oldPosition = document.createComment('control manual');
  manual.before(oldPosition);
  const manualPanel = select('[data-twin-panel="manual"]');
  manualPanel.append(manual);
  const panels = Array.from(section.querySelectorAll('[data-twin-panel]'));
  const input = select('#twin-modality');
  const canvasCard = select('.twin-canvas-card');
  const readouts = Object.fromEntries(['state', 'last', 'time', 'speed', 'fps'].map(key => [key, select(`[data-twin-${key}]`)]));
  const canvasStatus = select('.twin-canvas-status');
  const horn = select('.twin-claxon');
  const hornSound = createTwinHorn(signal);
  const audioInput = { signal, capture: true };
  section.addEventListener('click', hornSound.enable, audioInput);
  section.addEventListener('keydown', hornSound.enable, audioInput);
  const localHistory = select('.twin-local-history');
  const history = select('.twin-events');
  const program = select('[data-program]');
  const operation = select('#twin-operation');
  const embedded = window.parent !== window && new URLSearchParams(location.search).get('modalidad');
  if (Object.hasOwn(controls, embedded)) {
    input.value = embedded;
    operation.value = 'physical';
  }
  const remoteMode = () => operation.value !== 'demo';
  const physicalMode = () => operation.value === 'physical';
  const retainGestures = () => physicalMode() && input.value === 'gestures';
  const arm = select('[data-arm-real]');
  const inputs = select('.twin-inputs');
  const realDemos = select('[data-real-demo]');
  const indicators = new ConnectionIndicators(document);
  const poseReset = select('[data-pose-reset]');
  const cameraView = select('[data-camera-view]');
  const cameraReset = select('[data-camera-reset]');
  const fullscreen = select('[data-camera-full]');
  const model = createForkliftModel();
  const motion = createTwinMotion(model, {
    maxDurationMs: 12000, travelRadiusMeters: 0.7, maxHornMs: 1000,
  });
  const front = model.getObjectByName('work-lamp-lens').material;
  const rear = model.getObjectByName('rear-lens').material;
  const options = { signal };
  let renderer;
  let activeView;
  let ready = false;
  let clockStart;
  let frames = 0;
  let lamps = false;
  let lastCommand = '—';
  let real;
  let realHealth;
  let realState;
  let realRole;
  let lastEvents;
  let lastRows;
  let realDemoKey;
  let selectedOperation = operation.value;

  function text(element, content) {
    if (element.textContent !== content) element.textContent = content;
  }

  function wake() { renderer?.invalidate(); }

  function render(state) {
    section.dataset.motion = state.state;
    const monitoring = activeView === 'monitoreo';
    text(readouts.state, state.state === 'movimiento' ? commandLabel(state.code) : stateLabels[state.state]);
    text(readouts.last, lastCommand);
    text(readouts.time, `${decimal.format(Math.ceil(state.remainingMs / 100) / 10)} s`);
    text(readouts.speed, state.speedMetersPerSecond || !state.angularRadiansPerSecond
      ? `${decimal.format(state.speedMetersPerSecond * 100)} cm/s`
      : `${Math.round(Math.abs(state.angularRadiansPerSecond) * 180 / Math.PI)} °/s`);
    if (horn.hidden === state.horn) {
      horn.hidden = !state.horn;
      if (state.horn) hornSound.play(state.hornRemainingMs);
      else hornSound.stop();
    }
    program.disabled = !ready || monitoring || state.state === 'programa' ||
      (remoteMode() && (!realState?.armed || realState.stopping || !realDemos.value));
    poseReset.disabled = !ready || state.pending;
    if (lamps !== state.lights) {
      lamps = state.lights;
      front.emissive.setHex(lamps ? 0xffdea8 : 0);
      rear.emissive.setHex(lamps ? 0xfc3434 : 0);
      front.emissiveIntensity = rear.emissiveIntensity = 1.55;
    }
    if (!state.pending) {
      clockStart = undefined;
      frames = 0;
      text(readouts.fps, '—');
    }
    wake();
  }

  const arbiter = createTwinArbiter({
    motion,
    real: () => real,
    inputEnabled: () => !document.hidden && (!remoteMode() || Boolean(real?.armed())),
    onChange: render,
    onCommand(code, source) {
      lastCommand = code === null ? 'Recorrido de práctica' : commandLabel(code);
      const entry = document.createElement('li');
      const label = document.createElement('strong');
      const when = document.createElement('span');
      label.textContent = lastCommand;
      when.textContent = `${sourceLabels[source] || 'Consola'} · ${new Date().toLocaleTimeString('es-MX')}`;
      entry.append(label, when);
      history.prepend(entry);
      if (history.children.length > 10) history.lastElementChild.remove();
    },
  });

  function manualAvailable(key) {
    return ready && !arbiter.busy() && Object.hasOwn(commandCodes, key) &&
      (operation.value === 'demo' || real?.canSend(commandCodes[key]));
  }

  function renderManual() {
    dashboard.setControl({ armed: true, canCommand: manualAvailable, canStop: ready, catalogReady: ready,
      catalogStatus: !remoteMode() ? 'Simulación' : physicalMode() ? 'Control físico' : 'Registro lógico' });
  }

  function manualMode(source) {
    const canSend = key => source.alive() && manualAvailable(key);
    dashboard.setCatalog([], key => {
      const code = commandCodes[key];
      const durationMs = isTwinDirection(code) ? TWIN_MOTION_LIMITS.defaultDurationMs : undefined;
      return canSend(key) && source.send(code, { durationMs });
    });
    renderManual();
    const joystick = new JoystickController({
      element: id('joystick'), knob: id('joystick-knob'), canCommand: canSend,
      onDirection: key => source.holdDirection(commandCodes[key]), onRelease: () => source.send(0),
      onPreview: key => dashboard.setPreview(key),
    });
    source.signal.addEventListener('abort', () => joystick.destroy(), { once: true });
    return { reset: () => joystick.reset() };
  }

  function selectMode() {
    const mode = input.value;
    for (const panel of panels) panel.hidden = panel.dataset.twinPanel !== mode;
    section.dataset.modality = mode;
    if (!ready || activeView !== 'control' || document.hidden ||
        (remoteMode() && !real?.armed() && !retainGestures())) return;
    const panel = panels.find(item => item.dataset.twinPanel === mode);
    arbiter.select(mode, source => mode === 'manual' ? manualMode(source)
      : controls[mode](panel, source, wake, { voiceToken, physical: physicalMode,
        onMicrophoneSettled: () => { if (document.hidden) suspend(); },
      }));
    stop.disabled = false;
  }

  function showOperation() {
    const remote = remoteMode();
    const physical = physicalMode();
    const monitoring = activeView === 'monitoreo';
    const modeStatus = physical
      ? (realState?.physical ? 'Control habilitado' : 'Control desarmado')
      : (realState?.armed ? 'Registro activo' : 'Registro detenido');
    text(select('[data-arm-status]'), !remote ? 'Solo en pantalla' : monitoring ? 'Solo observación' : modeStatus);
    select('.twin-real-status').hidden = !remote || !realState;
    select('[data-real-access]').hidden = !remote || Boolean(realState);
    select('.twin-remote-history').hidden = !remote || !monitoring || !realState;
    localHistory.hidden = remote || !monitoring;
    inputs.hidden = monitoring;
    select('[data-q6-unavailable]').hidden = !remote || !realState?.ready ||
      realState.dispatch?.estado !== 'disponible_con_ack' || realState.codes.includes(64);
    select('[data-sensor-code="64"]').disabled = remote && !real?.canSend(64);
    for (const panel of panels) {
      panel.hidden = panel.dataset.twinPanel !== input.value ||
        (remote && !realState?.armed && !retainGestures());
    }
    select('[data-saved-route]').hidden = !remote || !realState?.demos.length;
    program.hidden = remote && !realState?.demos.length;
    text(program, !remote ? 'Simular recorrido' : physical ? 'Ejecutar recorrido en el vehículo' : 'Registrar recorrido');
    select('[data-propose]').hidden = remote;
    select('[data-transcript]').readOnly = remote;
    arm.hidden = monitoring || !remote;
    stop.hidden = monitoring;
    stop.disabled = false;
    arm.disabled = !ready || (!realState?.armed && !real?.canArm());
    text(arm, physical
      ? (realState?.armed ? 'Desarmar control físico' : 'Habilitar control físico')
      : (realState?.armed ? 'Detener registro' : 'Iniciar registro'));
    text(select('[data-full-stop]'), remote ? 'Detener gemelo' : 'Detener simulación');
    text(readouts.state.previousElementSibling, remote ? 'Pose estimada' : 'Estado');
  }

  function updateRouteNote() {
    const route = realState?.demos.find(item => String(item.id_demo) === realDemos.value);
    const description = typeof route?.descripcion === 'string' && route.descripcion.trim();
    text(select('[data-route-note]'), description || (physicalMode()
      ? 'El recorrido utiliza el vehículo de esta unidad.'
      : 'El recorrido se registra en el servidor.'));
  }

  function rows(target, records) {
    target.replaceChildren(...records.map(({ label, detail }) => {
      const item = document.createElement('li');
      const name = document.createElement('strong');
      const when = document.createElement('span');
      name.textContent = label;
      when.textContent = detail;
      item.append(name, when);
      return item;
    }));
  }

  function renderReal(state) {
    const wasArmed = realState?.armed;
    realState = state;
    indicators.set('ws', state.ws === 'connected' && !state.ready ? 'checking' : state.ws);
    text(select('[data-real-status]'), state.phase);
    text(select('[data-real-device]'), state.dispatch?.estado === 'inhibido' && state.dispatch.dispositivo_listo
      ? 'ACK firmado · despacho inhibido' : deviceLabels[state.dispatch?.estado] || 'Sin verificar');
    text(select('[data-real-groq]'), !state.groq ? 'Sin verificar' : !state.groq.configurado ? 'Sin configurar'
      : state.groq.conectividad === 'respuesta_observada' ? 'Respuesta observada' : 'Conectividad sin verificar');
    text(select('[data-real-stored]'), realRole === 'invitado' ? 'El backend reserva el historial a compradores.'
      : state.stored?.comando ? 'Último estado registrado: ' + formatCommandName(state.stored.comando) : 'Sin estado registrado.');
    if (state.events !== lastEvents) {
      lastEvents = state.events;
      rows(select('[data-real-events]'), state.events.map(event => ({
        label: eventLabels[event.tipo_evento]
          ? [eventLabels[event.tipo_evento], event.tipo_evento === 'despachado' || event.tipo_evento === 'ack_dispositivo'
            ? commandLabel(event.codigo) : ''].filter(Boolean).join(' · ') : formatCommandName(event.comando),
        detail: 'WSS · ' + event.timestamp,
      })));
    }
    if (state.history !== lastRows) {
      lastRows = state.history;
      rows(select('[data-real-history]'), state.history.map(row => ({
        label: formatCommandName(row.comando), detail: row.origen + ' · ' + (row.fecha_hora || 'Sin fecha'),
      })));
    }
    const key = JSON.stringify(state.demos.map(item => [item.id_demo, item.nombre]));
    if (key !== realDemoKey) {
      realDemoKey = key;
      const previous = realDemos.value;
      realDemos.replaceChildren(new Option('Selecciona un recorrido', ''),
        ...state.demos.map(item => new Option(item.nombre, item.id_demo)));
      if (Array.from(realDemos.options).some(item => item.value === previous)) realDemos.value = previous;
    }
    updateRouteNote();
    showOperation();
    if (wasArmed && !state.armed) {
      if (retainGestures()) arbiter.stop({ remote: false, record: false });
      else arbiter.release({ remote: false });
    }
    if (state.armed && !wasArmed) selectMode();
    if (state.armed && input.value === 'manual') renderManual();
    render(motion.snapshot());
  }

  function closeReal() {
    const transport = real;
    real = undefined;
    realHealth?.stop();
    realHealth = undefined;
    transport?.close();
    realState = undefined;
    realDemoKey = undefined;
    realDemos.replaceChildren();
  }

  function changeOperation() {
    arbiter.release({ remote: false });
    closeReal();
    motion.dispatch(0);
    motion.resetPose({ auxiliaries: true });
    lastCommand = '—';
    const session = remoteMode() && platform();
    text(select('[data-twin-unit]'), !session ? 'RC-IOT-001'
      : session.vehicleId === 1 ? 'RC-IOT-001 · Unidad 1' : 'Unidad ' + session.vehicleId);
    showOperation();
    if (!session) {
      for (const channel of ['api', 'ws', 'rds']) indicators.set(channel, 'not-required');
      selectMode();
      render(motion.snapshot());
      return;
    }
    realRole = session.role;
    const api = new ApiClient({ baseUrl: session.baseUrl, vehicleId: session.vehicleId,
      session: session.token, operatorApiKey: '', onUnauthorized: session.onUnauthorized });
    const socketUrl = new URL('/plataforma/ws/vehiculos/' + session.vehicleId, session.baseUrl);
    socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:';
    real = createTwinSync({
      vehicleId: session.vehicleId, api, sessionValid: session.sessionValid,
      physicalBuyer: session.vehicleId === 1 && session.role === 'usuario',
      controlMode: operation.value,
      heartbeat: (permit, since, lost, { ownerAlive }) => startBrowserHeartbeat(
        { baseUrl: session.baseUrl, vehicleId: session.vehicleId, session: session.token }, api,
        permit, since, lost, ownerAlive,
      ),
      voiceHealth: remoteVoiceHealth,
      localClock: socketUrl.protocol === 'ws:',
      connect: ({ signal: socketSignal, ...callbacks }) => new WebSocketClient({
        ...callbacks, url: socketUrl.href, vehicleId: session.vehicleId, expectedProtocol: 'iot43',
        getProtocols: async () => {
          const { ticket } = await session.request('/vehiculos/' + session.vehicleId + '/ticket',
            { method: 'POST', signal: socketSignal });
          return ['iot43', ticket];
        },
      }),
      onChange: renderReal,
      onStop: () => render(motion.dispatch(0)),
      onPose(code, opts, event) {
        if (!ready || (document.hidden && activeView !== 'monitoreo')) return;
        lastCommand = commandLabel(code);
        const shortStep = event.tipo_evento === 'demo_movimiento' && opts.durationMs > 0 &&
          opts.durationMs < TWIN_MOTION_LIMITS.minDurationMs && isTwinDirection(code);
        render(shortStep ? motion.playProgram([[code, opts.durationMs]]) :
          motion.dispatch(code, { ...opts, confirmed: event.fisico === true }));
      },
    });
    realHealth = new ConnectionService({ api,
      onApiState: value => indicators.set('api', value),
      onDatabaseState: value => indicators.set('rds', value),
    });
    void realHealth.start();
    showOperation();
  }

  function changeView(focus = false) {
    const next = location.hash === '#monitoreo' ? 'monitoreo' : 'control';
    if (activeView === next) return;
    activeView = next;
    const monitoring = next === 'monitoreo';
    const host = id(monitoring ? 'twin-monitor-host' : 'twin-control-host');
    id('control-view').hidden = monitoring;
    id('monitor-view').hidden = !monitoring;
    host.hidden = false;
    host.append(section);
    id('monitor-view').setAttribute('aria-labelledby', monitoring ? 'twin-title' : 'monitor-title');
    document.body.dataset.view = next;
    showOperation();
    text(select('#twin-title'), monitoring ? 'Monitoreo del gemelo' : 'Control del gemelo');
    for (const link of document.querySelectorAll('a[data-view]')) {
      if (link.dataset.view === next) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    if (monitoring) {
      arbiter.release();
      if (real?.armed()) real.stop({ disarm: true, reason: 'MONITOREO en observación.' });
    }
    else selectMode();
    render(motion.snapshot());
    if (focus) select('#twin-title').focus({ preventScroll: true });
  }

  document.body.classList.add('twin-active');
  stop.hidden = false;
  stop.disabled = true;
  id('refresh').hidden = true;
  id('vehicle-name').textContent = 'Montacargas · HJ2025-1D';
  id('vehicle-detail-name').textContent = 'Montacargas · HJ2025-1D';
  for (const channel of ['api', 'ws', 'rds']) indicators.set(channel, 'not-required');
  changeView();

  try {
    renderer = createTwinRenderer(select('.twin-canvas'), model, {
      gridSpan: 1.6,
      onContextChange(available) {
        ready = available;
        arbiter.setBlocked(!available);
        if (!available && real) suspend();
        canvasStatus.hidden = available;
        text(canvasStatus, 'Contexto gráfico interrumpido.');
        if (available) {
          arbiter.release();
          selectMode();
        }
      },
      onFrame(timestamp) {
        const { state, watching } = arbiter.tick(timestamp);
        if (state.pending) {
          clockStart ??= timestamp;
          frames += 1;
          const elapsed = timestamp - clockStart;
          if (elapsed >= 500) {
            text(readouts.fps, String(Math.round((frames - 1) * 1000 / elapsed)));
            frames = 1;
            clockStart = timestamp;
          }
        }
        return state.pending || watching;
      },
    });
    ready = true;
    stop.disabled = false;
    canvasStatus.hidden = true;
    selectMode();
    render(motion.snapshot());
  } catch {
    text(canvasStatus, 'El gemelo requiere WebGL 2. Revisa el navegador y recarga.');
  }

  window.addEventListener('hashchange', () => {
    if (['', '#control', '#monitoreo'].includes(location.hash)) changeView(true);
  }, options);
  function suspend() {
    if (retainGestures()) arbiter.stop({ remote: false, record: false });
    else arbiter.release({ remote: false });
    if (real) real.stop({ disarm: true, reason: 'Control suspendido. Actívalo nuevamente cuando estés listo.' });
  }

  window.addEventListener('pagehide', suspend, options);
  if (Object.hasOwn(controls, embedded)) {
    window.addEventListener('message', event => {
      if (event.source === window.parent && event.origin === location.origin && event.data === 'iot-cerrar-control') {
        real?.stop({ disarm: true, force: true, reason: 'Control físico cerrado.' });
        arbiter.release({ remote: false });
      }
    }, options);
  }
  window.addEventListener('offline', () => {
    if (!real) return;
    suspend();
    void realHealth?.refresh();
  }, options);
  window.addEventListener('pageshow', event => { if (event.persisted) selectMode(); }, options);
  document.addEventListener('visibilitychange', () => {
    if (activeView === 'monitoreo') {
      if (!document.hidden) wake();
    } else if (document.hidden) {
      // A microphone permission prompt can temporarily obscure the document.
      // Only keep a signed turn if the vehicle is neutral and inputs stay blocked.
      if (!(arbiter.microphonePending() && real?.neutral())) suspend();
    }
    else selectMode();
  }, options);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.repeat && ready && !event.defaultPrevented) arbiter.stop({ forceRemote: true });
  }, options);
  stop.addEventListener('click', () => arbiter.stop({ forceRemote: true }), options);
  select('[data-full-stop]').addEventListener('click', () => arbiter.stop({ forceRemote: true }), options);
  input.addEventListener('change', () => { arbiter.release(); selectMode(); showOperation(); }, options);
  operation.addEventListener('change', async () => {
    const next = operation.value;
    if (next === selectedOperation) return;
    if (real) {
      operation.value = selectedOperation;
      operation.disabled = true;
      await real.leave();
      if (signal.aborted) return;
      operation.value = next;
      operation.disabled = false;
    }
    selectedOperation = next;
    changeOperation();
  }, options);
  arm.addEventListener('click', () => {
    if (real?.armed()) real.stop({ disarm: true, reason: physicalMode() ? 'Control desarmado.' : 'Registro detenido.' });
    else real?.arm();
  }, options);
  realDemos.addEventListener('change', () => {
    updateRouteNote();
    render(motion.snapshot());
  }, options);
  program.addEventListener('click', () => {
    if (real) real.play(Number(realDemos.value));
    else if (operation.value === 'demo') arbiter.play(practiceRun);
  }, options);
  poseReset.addEventListener('click', () => { if (motion.resetPose()) wake(); }, options);
  cameraView.addEventListener('change', () => renderer?.setView(cameraView.value), options);
  // Keep a held keyboard command on its controller when the camera is reset by mouse.
  cameraReset.addEventListener('mousedown', event => event.preventDefault(), options);
  cameraReset.addEventListener('click', () => {
    cameraView.value = 'orbit';
    renderer?.resetView();
  }, options);
  for (const button of section.querySelectorAll('[data-camera-zoom]')) {
    button.addEventListener('click', () => renderer?.zoom(button.dataset.cameraZoom === 'in' ? 1.2 : 1 / 1.2), options);
  }
  if (document.fullscreenEnabled && canvasCard.requestFullscreen) {
    fullscreen.hidden = false;
    fullscreen.addEventListener('click', async () => {
      const request = document.fullscreenElement ? document.exitFullscreen() : canvasCard.requestFullscreen();
      try { await request; }
      catch { canvasStatus.hidden = false; text(canvasStatus, 'Pantalla completa no disponible.'); }
    }, options);
    document.addEventListener('fullscreenchange', () => {
      fullscreen.setAttribute('aria-label', document.fullscreenElement ? 'Salir de pantalla completa' : 'Pantalla completa');
    }, options);
  }
  signal.addEventListener('abort', () => {
    arbiter.release({ remote: false });
    closeReal();
    renderer?.dispose();
    const geometries = new Set();
    const materials = new Set();
    model.traverse(part => {
      if (part.isMesh) { geometries.add(part.geometry); materials.add(part.material); }
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    stopPosition.replaceWith(stop);
    oldPosition.replaceWith(manual);
    section.remove();
    id('twin-control-host').hidden = id('twin-monitor-host').hidden = true;
    id('monitor-view').setAttribute('aria-labelledby', 'monitor-title');
    document.body.classList.remove('twin-active');
    id('refresh').hidden = false;
    stop.disabled = true;
  }, { once: true });
}
