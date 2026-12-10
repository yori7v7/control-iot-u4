import { OrientationEngine } from './source/sensors/orientation-engine.js';
import { screenReference, SensorManager } from './source/sensors/sensor-manager.js';
import { arbitrate, CommandController, localAdapter } from './source/sensors/command-controller.js';
import { CONFIG } from './source/sensors/config.js';
import { TWIN_COMMANDS } from '../twin/twin-motion.js';

export function mountSensors(panel, source, wake, { Manager = SensorManager, platform = window } = {}) {
  const sensorButton = panel.querySelector('[data-sensor]');
  const calibrate = panel.querySelector('[data-calibrate]');
  const hold = panel.querySelector('[data-hold]');
  const auxiliary = panel.querySelectorAll('[data-sensor-code]');
  const status = panel.querySelector('[role="status"]');
  const listener = { signal: source.signal };
  const engine = new OrientationEngine();
  const now = () => performance.now();
  let last = null;
  let frame = null;
  let quiet = false;
  let pulse = null;
  let demoRunning = false;
  const controller = new CommandController({
    adapter: localAdapter(({ code, kind }) => {
      if (!quiet) source.send(code, {
        durationMs: code === 128 ? CONFIG.pulseMs : kind === 'direction' ? 5000 : undefined,
      });
    }),
    onState: () => renderHold(),
  });
  function renderHold() {
    hold.setAttribute('aria-pressed', String(controller.held));
    for (const button of auxiliary) button.disabled = !controller.held;
  }
  const manager = new Manager({
    platform,
    onMotion() {},
    onFault(detail) {
      if (!source.alive()) return;
      clear(detail);
    },
    onStatus(state, detail) {
      if (!source.alive()) return;
      sensorButton.textContent = state === 'off' ? 'Activar sensores' : 'Apagar sensores';
      calibrate.disabled = state !== 'active';
      if (state !== 'active') {
        status.textContent = detail;
        if (state === 'paused' || state === 'resuming') clear(detail);
      }
      wake();
    },
    onOrientation(sample, timestamp) {
      const next = `${screenReference(platform)}:${manager.absolute}`;
      if (frame !== null && next !== frame) clear('Cambió la referencia. Calibra de nuevo.');
      frame = next;
      const pose = engine.update(sample, timestamp);
      last = { pose, timestamp: sample.at };
      if (pulse && timestamp >= pulse.until) pulse = null;
      if (demoRunning && pose.kind !== 'neutral') {
        demoRunning = false;
        source.send(0);
      }
      const intent = arbitrate({ orientation: pose, manual: pulse?.code, shake: null });
      controller.update(intent, timestamp);
      const hint = !engine.neutral ? (engine.calibrating ? 'Mantén el teléfono quieto en posición neutra.' : 'Calibra en posición neutra.')
        : controller.held && pose.code ? TWIN_COMMANDS[pose.code].replaceAll('_', ' ')
          : controller.held ? 'Habilitado. Inclina o gira el teléfono.' : 'Calibrado. Mantén pulsada la habilitación.';
      if (status.textContent !== hint) status.textContent = hint;
      hold.disabled = !engine.neutral;
    },
  });

  function clear(reason) {
    releaseHold(reason);
    engine.reset();
    last = frame = null;
    hold.disabled = true;
    status.textContent = reason;
  }

  function startHold() {
    const time = now();
    if (last && time - last.timestamp <= CONFIG.sampleMaxAgeMs &&
        controller.start(arbitrate({ orientation: last.pose, manual: null, shake: null }), time)) return;
    status.textContent = 'Vuelve a neutral y mantén pulsada la habilitación.';
  }

  function releaseHold(reason = 'Habilitación liberada.') {
    if (demoRunning && !quiet) source.send(0);
    demoRunning = false;
    pulse = null;
    controller.stop(now(), typeof reason === 'string' ? reason : 'Habilitación liberada.');
    renderHold();
  }

  sensorButton.addEventListener('click', () => {
    if (manager.state === 'off') void manager.activate();
    else manager.deactivate();
    wake();
  }, listener);
  for (const button of auxiliary) {
    button.addEventListener('pointerdown', event => event.preventDefault(), listener);
    button.addEventListener('click', () => {
      const time = now();
      if (!controller.held || !last || time - last.timestamp > CONFIG.sampleMaxAgeMs ||
          last.pose.kind !== 'neutral' || controller.active !== null || pulse || demoRunning) {
        return;
      }
      const code = Number(button.dataset.sensorCode);
      if (code === 64) demoRunning = source.send(code);
      else pulse = { code, until: time + CONFIG.pulseMs };
    }, listener);
  }
  calibrate.addEventListener('click', () => {
    clear('Mantén el teléfono quieto en posición neutra.');
    engine.beginCalibration();
  }, listener);
  hold.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    hold.setPointerCapture?.(event.pointerId);
    startHold();
  }, listener);
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture', 'blur']) {
    hold.addEventListener(event, releaseHold, listener);
  }
  hold.addEventListener('keydown', event => {
    if (!event.repeat && [' ', 'Enter'].includes(event.key)) {
      event.preventDefault();
      startHold();
    }
  }, listener);
  hold.addEventListener('keyup', event => {
    if ([' ', 'Enter'].includes(event.key)) releaseHold();
  }, listener);
  source.signal.addEventListener('abort', () => { releaseHold(); manager.deactivate(); }, { once: true });
  hold.disabled = calibrate.disabled = true;
  renderHold();
  sensorButton.textContent = 'Activar sensores';
  status.textContent = 'Activa los sensores con el teléfono en vertical.';
  return {
    reset() { quiet = true; releaseHold(); quiet = false; },
    watch(timestamp) { manager.check(Math.max(timestamp, now())); return manager.state !== 'off'; },
  };
}
