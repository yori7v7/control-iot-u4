import { OrientationEngine } from './source/sensors/orientation-engine.js';
import { screenReference, SensorManager } from './source/sensors/sensor-manager.js';
import { arbitrate, CommandController, localAdapter } from './source/sensors/command-controller.js';
import { CONFIG } from './source/sensors/config.js';
import { bindPortraitLock } from './source/sensors/portrait-lock.js';
import { TWIN_COMMANDS } from '../twin/twin-motion.js';

const holdKeys = new Set([' ', 'Enter']);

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
  let calibrationFrame = null;
  let recovering = false;
  let neutralSince = null;
  let needsCalibration = '';
  let press = null;
  let quiet = false;
  let display = screenReference(platform);

  function report(message) {
    if (status.textContent !== message) status.textContent = message;
  }

  function send(code, durationMs) {
    if (!quiet) source.send(code, { durationMs });
  }

  const controller = new CommandController({
    adapter: localAdapter(({ code, kind }) => {
      if (kind === 'direction') {
        if (!quiet) source.holdDirection(code);
      } else send(code, code === 128 ? CONFIG.pulseMs : undefined);
    }),
    onState: () => hold.setAttribute('aria-pressed', String(controller.held)),
  });

  const manager = new Manager({
    platform,
    onMotion() {},
    onFault(detail) {
      if (!source.alive()) return;
      suspend(detail, { forgetCalibration: manager.state === 'off' });
    },
    onStatus(state, detail) {
      if (!source.alive()) return;
      sensorButton.textContent = state === 'off' ? 'Activar sensores' : 'Apagar sensores';
      calibrate.disabled = state !== 'active' || engine.calibrating;
      if (state !== 'active') {
        if (state === 'paused' || state === 'resuming') suspend(detail);
        else report(detail);
      }
      wake();
    },
    onOrientation(sample, timestamp) {
      display = screenReference(platform);
      const absolute = manager.absolute;
      if (calibrationFrame && (display !== calibrationFrame.display ||
          (absolute !== null && calibrationFrame.absolute !== null && absolute !== calibrationFrame.absolute))) {
        const reason = 'Cambió la referencia. Calibra de nuevo en vertical.';
        suspend(reason, { forgetCalibration: true });
        needsCalibration = reason;
      }
      const wasCalibrating = engine.calibrating;
      const pose = engine.update(sample, timestamp);
      if (wasCalibrating && engine.neutral) calibrationFrame = { display, absolute };
      if (calibrationFrame) calibrationFrame.absolute ??= absolute;
      if (recovering) {
        const alignedTurn = engine.wheelAvailable && pose.wheel?.swing <= CONFIG.wheelMaxSwing &&
          Math.abs(pose.wheel.angle) >= CONFIG.tiltEnter;
        const neutral = pose.kind === 'neutral' && !alignedTurn &&
          Math.hypot(pose.pose.forward, pose.pose.right) < CONFIG.tiltEnter;
        if (!neutral || (last && sample.at - last.timestamp > CONFIG.sampleMaxGapMs)) neutralSince = null;
        if (neutral) {
          neutralSince ??= sample.at;
          recovering = sample.at - neutralSince < CONFIG.stabilityMs;
        }
      }
      last = { pose, timestamp: sample.at };
      // 5.2 suspends movement during the wheel approach and return while keeping the hold armed.
      const intent = pose.kind === 'wheel-transition'
        ? { kind: 'suspended', code: null, reason: 'Giro de volante en transición.' }
        : arbitrate({ orientation: pose });
      controller.update(intent, timestamp);
      hold.disabled = !engine.neutral || recovering;
      calibrate.disabled = engine.calibrating;
      if (engine.calibrating) report('Mantén el teléfono quieto en posición neutra.');
      else if (!engine.neutral) report(needsCalibration || 'Calibra en posición neutra.');
      else if (recovering) report('Vuelve a neutral para recuperar la habilitación.');
      else if (controller.held) report(intent.reason || (pose.code ? TWIN_COMMANDS[pose.code].replaceAll('_', ' ')
        : 'Habilitado. Inclina o gira el teléfono.'));
      else report('Calibrado. Mantén pulsada la habilitación.');
    },
  });

  function suspend(reason, { forgetCalibration = false } = {}) {
    releaseHold(reason);
    last = null;
    recovering = !forgetCalibration && Boolean(engine.neutral);
    neutralSince = null;
    if (recovering) engine.update(null, now());
    else {
      engine.reset();
      calibrationFrame = null;
      needsCalibration = '';
    }
    hold.disabled = true;
    report(reason);
  }

  function startHold(owner) {
    if (press) return false;
    const time = now();
    if (!recovering && last && screenReference(platform) && time - last.timestamp <= CONFIG.sampleMaxAgeMs &&
        controller.start(arbitrate({ orientation: last.pose }), time)) {
      press = owner;
      return true;
    }
    report('Vuelve a neutral y mantén pulsada la habilitación.');
    return false;
  }

  function releaseHold(reason = 'Habilitación liberada.') {
    const id = press?.pointerId;
    press = null;
    controller.stop(now(), reason);
    if (id !== undefined && hold.hasPointerCapture(id)) hold.releasePointerCapture(id);
  }

  function screenChanged() {
    const next = screenReference(platform);
    if (next === display) return;
    display = next;
    manager.syncScreen(now(), true);
  }

  if (platform.screen?.orientation?.addEventListener) {
    platform.screen.orientation.addEventListener('change', screenChanged, listener);
  } else if ('onorientationchange' in platform) platform.addEventListener('orientationchange', screenChanged, listener);
  else platform.matchMedia?.('(orientation: portrait)').addEventListener?.('change', screenChanged, listener);
  platform.addEventListener('blur', () => releaseHold('Ventana sin foco.'), listener);

  const portraitNote = panel.querySelector('[data-portrait-note]');
  portraitNote.hidden = true;
  bindPortraitLock(panel.querySelector('[data-portrait-lock]'), { platform, signal: source.signal,
    onExit: suspend, report(message) { portraitNote.textContent = message; portraitNote.hidden = false; },
  });

  sensorButton.addEventListener('click', () => {
    if (manager.state === 'off') void manager.activate();
    else manager.deactivate();
    wake();
  }, listener);
  for (const button of auxiliary) {
    button.addEventListener('click', () => {
      releaseHold('Auxiliar táctil.');
      const code = Number(button.dataset.sensorCode);
      send(code, code === 128 ? CONFIG.pulseMs : undefined);
    }, listener);
  }
  calibrate.addEventListener('click', () => {
    suspend('Mantén el teléfono quieto en posición neutra.', { forgetCalibration: true });
    engine.beginCalibration();
    calibrate.disabled = true;
  }, listener);
  hold.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !startHold({ pointerId: event.pointerId })) return;
    try { hold.setPointerCapture(event.pointerId); }
    catch { releaseHold('No se pudo mantener el contacto táctil.'); }
  }, listener);
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    hold.addEventListener(name, event => {
      if (press?.pointerId === event.pointerId) releaseHold();
    }, listener);
  }
  hold.addEventListener('keydown', event => {
    if (!holdKeys.has(event.key)) return;
    event.preventDefault();
    if (!event.repeat) startHold({ key: event.key });
  }, listener);
  hold.addEventListener('keyup', event => {
    if (press?.key === event.key) releaseHold();
  }, listener);
  hold.addEventListener('blur', () => {
    if (press?.key) releaseHold();
  }, listener);
  source.signal.addEventListener('abort', () => { releaseHold(); manager.deactivate(); }, { once: true });
  hold.disabled = calibrate.disabled = true;
  hold.setAttribute('aria-pressed', 'false');
  sensorButton.textContent = 'Activar sensores';
  status.textContent = 'Activa los sensores con el teléfono en vertical.';
  return {
    reset() { quiet = true; releaseHold(); quiet = false; },
    watch(timestamp) { manager.check(Math.max(timestamp, now())); return manager.state !== 'off'; },
  };
}
