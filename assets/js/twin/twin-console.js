import { JoystickController } from '../controllers/JoystickController.js';
import { DashboardView } from '../ui/DashboardView.js';
import { ConnectionIndicators } from '../ui/ConnectionIndicators.js';
import { formatCommandName } from '../ui/commandLabels.js';
import { mountGestures } from '../modalities/gestures.js';
import { mountSensors } from '../modalities/sensors.js';
import { mountVoice } from '../modalities/voice.js';
import { createForkliftModel } from './twin-model.js';
import { createTwinMotion, TWIN_COMMANDS, TWIN_MOTION_LIMITS } from './twin-motion.js';
import { createTwinRenderer } from './twin-renderer.js';
import { createTwinArbiter } from './twin-arbiter.js';
import { createTwinHorn } from './twin-horn.js';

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

export function mountTwinConsole({ signal, voiceToken }) {
  if (signal.aborted) return;
  const id = value => document.getElementById(value);
  const dashboard = new DashboardView(document);
  const section = id('twin-console-template').content.firstElementChild.cloneNode(true);
  const select = selector => section.querySelector(selector);
  const stop = id('stop');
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
  const poseReset = select('[data-pose-reset]');
  const cameraView = select('[data-camera-view]');
  const fullscreen = select('[data-camera-full]');
  const model = createForkliftModel();
  const motion = createTwinMotion(model, {
    maxDurationMs: TWIN_MOTION_LIMITS.extendedDurationMs, travelRadiusMeters: 0.7, maxHornMs: 1000,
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
    program.disabled = !ready || monitoring || state.state === 'programa';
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

  function manualMode(source) {
    const canSend = key => source.alive() && ready && !arbiter.busy() && Object.hasOwn(commandCodes, key);
    dashboard.setCatalog([], key => canSend(key) && source.send(commandCodes[key]));
    dashboard.setControl({ armed: true, canCommand: canSend, canStop: ready, catalogReady: ready, catalogStatus: 'DEMO local' });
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
    if (!ready || activeView !== 'control') return;
    const panel = panels.find(item => item.dataset.twinPanel === mode);
    arbiter.select(mode, source => mode === 'manual' ? manualMode(source)
      : controls[mode](panel, source, wake, { voiceToken }));
    stop.disabled = false;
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
    select('.twin-inputs').hidden = monitoring;
    localHistory.hidden = !monitoring;
    text(select('#twin-title'), monitoring ? 'Monitoreo del gemelo' : 'Control del gemelo');
    for (const link of document.querySelectorAll('a[data-view]')) {
      if (link.dataset.view === next) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    if (monitoring) arbiter.release();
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
  const indicators = new ConnectionIndicators(document);
  for (const channel of ['api', 'ws', 'rds']) indicators.set(channel, 'not-required');
  changeView();

  try {
    renderer = createTwinRenderer(select('.twin-canvas'), model, {
      gridSpan: 1.6,
      onContextChange(available) {
        ready = available;
        arbiter.setBlocked(!available);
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
  window.addEventListener('pagehide', () => arbiter.release(), options);
  window.addEventListener('pageshow', event => { if (event.persisted) selectMode(); }, options);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) arbiter.release();
    else selectMode();
  }, options);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.repeat && ready && !event.defaultPrevented) arbiter.stop();
  }, options);
  stop.addEventListener('click', () => arbiter.stop(), options);
  select('[data-full-stop]').addEventListener('click', () => arbiter.stop(), options);
  input.addEventListener('change', selectMode, options);
  program.addEventListener('click', () => arbiter.play(practiceRun), options);
  poseReset.addEventListener('click', () => { if (motion.resetPose()) wake(); }, options);
  cameraView.addEventListener('change', () => renderer?.setView(cameraView.value), options);
  select('[data-camera-reset]').addEventListener('click', () => {
    cameraView.value = 'orbit';
    renderer?.setView('orbit');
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
    arbiter.release();
    renderer?.dispose();
    const geometries = new Set();
    const materials = new Set();
    model.traverse(part => {
      if (part.isMesh) { geometries.add(part.geometry); materials.add(part.material); }
    });
    for (const geometry of geometries) geometry.dispose();
    for (const material of materials) material.dispose();
    oldPosition.replaceWith(manual);
    section.remove();
    id('twin-control-host').hidden = id('twin-monitor-host').hidden = true;
    id('monitor-view').setAttribute('aria-labelledby', 'monitor-title');
    document.body.classList.remove('twin-active');
    id('refresh').hidden = false;
    stop.disabled = true;
  }, { once: true });
}
