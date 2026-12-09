import { formatCommandName } from '../ui/commandLabels.js';
import { createTwinMotion, TWIN_COMMANDS, TWIN_MOTION_LIMITS } from './twin-motion.js';

const labels = {
  detenido: 'Detenido',
  movimiento: 'En movimiento',
  demostracion: 'Demostración estimada',
  vencido: 'Orden vencida',
  finalizado: 'Demostración finalizada',
  interrumpido: 'Interrumpido',
  limite: 'Límite del área',
};

const formatDecimal = new Intl.NumberFormat('es-MX', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

export function mountTwinDemo(document, model, requestFrame) {
  const motion = createTwinMotion(model);
  const panel = document.querySelector('#demo-panel');
  const stage = document.querySelector('#stage');
  const controls = panel.querySelector('fieldset');
  const duration = panel.querySelector('#demo-duration');
  const center = panel.querySelector('#demo-center');
  const stops = document.querySelectorAll('[data-demo-stop]');
  const horn = stage.querySelector('#demo-horn');
  const status = panel.querySelector('#demo-status');
  const last = panel.querySelector('#demo-last');
  const remaining = panel.querySelector('#demo-remaining');
  const speed = panel.querySelector('#demo-speed');
  const fps = panel.querySelector('#demo-fps');
  const lights = panel.querySelector('[data-command="16"]');
  const velocity = panel.querySelector('[data-command="32"]');
  const frontLenses = model.getObjectByName('work-lamp-lens').material;
  const rearLenses = model.getObjectByName('rear-lens').material;
  let available = false;
  let lampsOn = false;
  let fpsStart = null;
  let frames = 0;

  duration.min = TWIN_MOTION_LIMITS.minDurationMs;
  duration.max = TWIN_MOTION_LIMITS.maxDurationMs;
  duration.value = TWIN_MOTION_LIMITS.defaultDurationMs;

  function write(element, value) {
    if (element.textContent !== value) element.textContent = value;
  }

  function draw(state) {
    write(status, state.state === 'movimiento' ? formatCommandName(TWIN_COMMANDS[state.code]) : labels[state.state]);
    write(last, state.lastCode === null ? '—' : formatCommandName(TWIN_COMMANDS[state.lastCode]));
    write(remaining, `${(Math.ceil(state.remainingMs / 100) / 10).toFixed(1)} s`);
    write(speed, state.speedMetersPerSecond === 0 && state.angularRadiansPerSecond !== 0
      ? `${Math.round(Math.abs(state.angularRadiansPerSecond) * 180 / Math.PI)} °/s`
      : `${formatDecimal.format(state.speedMetersPerSecond * 100)} cm/s`);
    if (horn.hidden === state.horn) horn.hidden = !state.horn;
    const centerDisabled = !available || state.pending;
    if (center.disabled !== centerDisabled) center.disabled = centerDisabled;
    if (lights.getAttribute('aria-pressed') !== String(state.lights)) lights.setAttribute('aria-pressed', String(state.lights));
    if (velocity.getAttribute('aria-pressed') !== String(state.fast)) velocity.setAttribute('aria-pressed', String(state.fast));
    write(velocity.querySelector('small'), state.fast ? 'Rápida' : 'Normal');
    if (lampsOn !== state.lights) {
      frontLenses.emissive.setHex(state.lights ? 0xffdea8 : 0x000000);
      rearLenses.emissive.setHex(state.lights ? 0xfc3434 : 0x000000);
      frontLenses.emissiveIntensity = rearLenses.emissiveIntensity = 1.55;
      lampsOn = state.lights;
    }
    if (!state.pending) {
      fpsStart = null;
      frames = 0;
      write(fps, '—');
    }
  }

  function dispatch(code, options) {
    if (!available) return;
    draw(motion.dispatch(code, options));
    requestFrame();
  }

  function interrupt() {
    draw(motion.interrupt());
    requestFrame();
  }

  panel.addEventListener('click', event => {
    const button = event.target.closest('button[data-command]');
    if (!button || !available) return;
    const code = Number(button.dataset.command);
    if (code < 16 && !duration.reportValidity()) return;
    dispatch(code, { durationMs: duration.valueAsNumber });
  });
  center.addEventListener('click', () => {
    if (motion.resetPose()) requestFrame();
  });
  for (const stop of stops) stop.addEventListener('click', () => dispatch(0));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.repeat && motion.snapshot().pending) dispatch(0);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) interrupt();
  });
  document.defaultView.addEventListener('pagehide', interrupt);

  return {
    setAvailable(value) {
      available = value;
      controls.disabled = !value;
      for (const stop of stops) stop.disabled = !value;
      draw(value ? motion.snapshot() : motion.interrupt());
    },
    onFrame(timestamp) {
      const state = motion.advance(timestamp);
      draw(state);
      if (state.pending) {
        if (fpsStart === null) fpsStart = timestamp;
        else frames += 1;
        const elapsed = timestamp - fpsStart;
        if (elapsed >= 500) {
          write(fps, String(Math.round(frames * 1000 / elapsed)));
          fpsStart = timestamp;
          frames = 0;
        }
      }
      return state.pending;
    },
  };
}
