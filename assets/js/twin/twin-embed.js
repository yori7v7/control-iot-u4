import { createForkliftModel } from './twin-model.js';
import { createTwinMotion, isTwinDirection, TWIN_COMMANDS, TWIN_MOTION_LIMITS,
  TWIN_ORIGINAL_PULSE_MS } from './twin-motion.js';
import { createTwinRenderer } from './twin-renderer.js';
import { formatCommandName } from '../ui/commandLabels.js';
import { createTwinPhysicalEvents, isPhysicalEvidence, isPhysicalMovement } from './twin-physical-events.js';

const TIMED = TWIN_MOTION_LIMITS;
const displayTime = new Intl.NumberFormat('es-MX', { maximumFractionDigits: 1 });
const standaloneModes = {
  'practica-5-1-cv-iot': 'gestures',
  'practica-5-2-sensores-iot': 'sensors',
  'practica-5-3-ia-iot': 'voice',
};

function addPhysicalPanel(host) {
  const mode = standaloneModes[location.pathname.split('/')[1]];
  if (!mode) return;
  const url = new URL('/control-iot-u4/', location.origin);
  url.searchParams.set('modalidad', mode);
  url.hash = 'control';
  const open = document.createElement('button');
  open.type = 'button';
  open.textContent = 'Abrir control físico';
  open.setAttribute('aria-haspopup', 'dialog');
  const dialog = document.createElement('dialog');
  dialog.className = 'twin-physical-panel';
  dialog.setAttribute('aria-label', 'Control físico supervisado');
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = 'Cerrar control físico';
  const frame = document.createElement('iframe');
  frame.title = 'Mandos y gemelo digital del vehículo';
  frame.allow = 'camera; microphone; accelerometer; gyroscope; fullscreen';
  open.addEventListener('click', () => {
    host.dispatchEvent(new Event('gemelo:detener'));
    if (!frame.hasAttribute('src')) frame.src = url.href;
    dialog.showModal();
  });
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => frame.contentWindow?.postMessage('iot-cerrar-control', url.origin));
  dialog.append(close, frame);
  host.querySelector('header')?.append(open);
  host.append(dialog);
}

export function mountTwinEmbed(host) {
  addPhysicalPanel(host);
  const canvas = host.querySelector('[data-twin-canvas]');
  const status = host.querySelector('[data-twin-state]');
  const model = createForkliftModel();
  const motion = createTwinMotion(model, { maxDurationMs: TIMED.extendedDurationMs });
  const front = model.getObjectByName('work-lamp-lens').material;
  const rear = model.getObjectByName('rear-lens').material;
  const seen = new Set();
  const physical = createTwinPhysicalEvents({ apply({ movement, remainingMs, demoAgeMs }) {
    origin = 'Pose estimada · ACK';
    if (isTwinDirection(movement.codigo) && remainingMs < TIMED.minDurationMs) stop();
    else command(movement.codigo, remainingMs, origin, true, demoAgeMs);
  } });
  let vehicle;
  let lastEvent = -Infinity;
  let origin = 'Simulación';
  let lastLabel = 'Detenido';
  let renderer;

  function paint(state) {
    const label = state.pending && state.remainingMs > 0
      ? (state.state === 'demostracion' ? 'DEMO original estimada' : lastLabel) +
        ' · ' + displayTime.format(Math.ceil(state.remainingMs / 100) / 10) + ' s'
      : state.state === 'vencido' ? 'Orden vencida' : lastLabel;
    const message = origin + ' · ' + label;
    if (status.textContent !== message) status.textContent = message;
    front.emissive.setHex(state.lights ? 0xffdea8 : 0);
    rear.emissive.setHex(state.lights ? 0xfc3434 : 0);
    return state.pending;
  }

  function command(code, durationMs, evidence, confirmed = false, demoAgeMs) {
    if (!renderer || (document.hidden && evidence === 'Simulación') || !Object.hasOwn(TWIN_COMMANDS, code)) return;
    if (isTwinDirection(code) && (!Number.isInteger(durationMs) || durationMs < TIMED.minDurationMs ||
        durationMs > TIMED.extendedDurationMs)) return;
    if (code === 64 && motion.advance().state === 'demostracion') return;
    origin = evidence;
    lastLabel = formatCommandName(TWIN_COMMANDS[code]);
    paint(motion.dispatch(code, { durationMs, confirmed, demoAgeMs }));
    renderer.invalidate();
  }

  function stop() {
    lastLabel = 'Detenido';
    paint(motion.dispatch(0));
    renderer?.invalidate();
  }

  function observe(event) {
    if (!event || !Number.isInteger(event.id_vehiculo)) return;
    if (event.tipo_evento === 'estado_actual') {
      vehicle = event.id_vehiculo;
      seen.clear();
      physical.reset();
      lastEvent = -Infinity;
      origin = 'Pose estimada';
      stop();
      return;
    }
    if (vehicle !== event.id_vehiculo || typeof event.id_evento !== 'string' || seen.has(event.id_evento) ||
        !Object.hasOwn(TWIN_COMMANDS, event.codigo)) return;
    const time = Date.parse(/(?:Z|[+-]\d{2}:\d{2})$/i.test(event.timestamp) ? event.timestamp : event.timestamp + 'Z');
    if (isPhysicalEvidence(event) || isPhysicalMovement(event)) {
      if (Math.abs(Date.now() - time) <= 30000) physical.accept(event, time);
      return;
    }
    if (!Number.isFinite(time) || time < lastEvent || Math.abs(Date.now() - time) > 30000) return;
    if (event.tipo_evento !== 'movimiento') return;
    if (event.codigo === 64 && event.duracion_ms !== TWIN_ORIGINAL_PULSE_MS) return;
    seen.add(event.id_evento);
    if (seen.size > 128) seen.delete(seen.values().next().value);
    if (event.codigo === 0) {
      lastEvent = time;
      stop();
    } else {
      lastEvent = time;
      if (isTwinDirection(event.codigo) && !Number.isInteger(event.duracion_ms)) {
        stop();
        status.textContent = 'Orden registrada · duración sin informar';
        return;
      }
      const age = Math.max(0, Date.now() - time);
      command(event.codigo, Math.floor(event.duracion_ms - age), 'Pose estimada · Registro lógico', false, age);
    }
  }

  try {
    renderer = createTwinRenderer(canvas, model, { gridSpan: .85, onFrame: time => paint(motion.advance(time)) });
  } catch {
    status.textContent = 'Visor sin WebGL 2. Los mandos siguen disponibles.';
    return;
  }
  host.addEventListener('gemelo:simular', ({ detail }) => command(
    detail.code, detail.durationMs ?? TIMED.maxDurationMs, 'Simulación'));
  host.addEventListener('gemelo:evento', ({ detail }) => observe(detail));
  function stopAndClear() {
    physical.reset();
    stop();
  }
  host.addEventListener('gemelo:detener', stopAndClear);
  host.querySelector('[data-twin-reset]').addEventListener('click', () => {
    renderer.resetView();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && origin === 'Simulación') stopAndClear();
    else if (!document.hidden) renderer.invalidate();
  });
  window.addEventListener('pagehide', stopAndClear);
  paint(motion.snapshot());
}

for (const host of document.querySelectorAll('[data-shared-twin]')) mountTwinEmbed(host);
