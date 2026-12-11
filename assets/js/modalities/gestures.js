import { analyzeHands, displayFlipsCamera } from './source/gestures/gesture-engine.js';
import { Calibration, STEPS } from './source/gestures/calibration.js';
import { Camera } from './source/gestures/camera.js';
import { HandIdentity } from './source/gestures/hand-identity.js';
import { HandTracker } from './source/gestures/hand-tracker.js';
import { CommandController } from './source/gestures/command-controller.js';
import { CONFIG } from './source/gestures/config.js';
import { createHandOverlay } from './hand-overlay.js';
import { isTwinDirection } from '../twin/twin-motion.js';

export function mountGestures(panel, source, wake, { CameraInput = Camera, Tracker = HandTracker,
  physical = () => false } = {}) {
  const video = panel.querySelector('video');
  const viewport = video.parentElement;
  const canvas = viewport.querySelector('canvas');
  const overlay = createHandOverlay(canvas, video);
  const mirrorView = panel.querySelector('[data-mirror-view]');
  const counter = panel.querySelector('[data-hand-count]');
  const progress = panel.querySelector('[data-calibration-progress]');
  const button = panel.querySelector('[data-camera]');
  const calibrate = panel.querySelector('[data-calibrate]');
  const mirrored = panel.querySelector('[data-mirrored]');
  const status = panel.querySelector('[role="status"]');
  const calibration = new Calibration();
  const identity = new HandIdentity();
  const camera = new CameraInput(video);
  const listener = { signal: source.signal };
  let enabled = false;
  let starting = false;
  let calibrating = false;
  let previous = null;
  let previousPreview = null;
  let strictLightAt = null;
  let identityBlocked = false;
  let neutralFrame = false;
  let awaitingNeutral = false;
  let wasArmed = false;
  let awaitingStop = false;
  let trackingBlocked = false;
  const flip = () => displayFlipsCamera(mirrorView.checked, mirrored.checked);
  const controller = new CommandController({
    onNotice(event) {
      if (event.phase !== 'local') return;
      if (isTwinDirection(event.code)) source.holdDirection(event.code);
      else source.send(event.code, { rearm: neutralFrame });
    },
  });
  const tracker = new Tracker({
    video,
    onError: () => close('Error de seguimiento. Reactiva la cámara.'),
    onFrame(hands, aspect, now, stalledSince, frame) {
      if (!enabled || !source.alive()) return;
      const resolved = identity.resolve(hands, now);
      overlay.frame(resolved.detections, flip(), calibration.result?.references);
      const count = canvas.dataset.landmarks ?? '0';
      counter.textContent = `${count} / 42 landmarks`;
      if (calibrating) {
        calibration.update(resolved, aspect, now);
        if (calibration.result) {
          calibrating = false;
          progress.hidden = true;
          controller.start();
          status.textContent = physical() && !source.enabled()
            ? 'Calibración lista. Habilita el control físico y muestra ambos puños.'
            : 'Calibración lista. Muestra ambas manos.';
        } else {
          const info = calibration.status;
          const hint = `Paso ${info.step + 1}/${info.total}. ${STEPS[info.step]} ${info.message}`;
          progress.value = info.progress;
          if (status.textContent !== hint) status.textContent = hint;
        }
        return;
      }
      if (resolved.ambiguous) {
        neutralFrame = false;
        if (calibration.result && !identityBlocked) {
          controller.stop('Lateralidad dudosa.');
          controller.start();
          previous = previousPreview = strictLightAt = null;
        }
        identityBlocked = true;
        const hint = 'Lateralidad dudosa. Separa las manos para recuperar el seguimiento.';
        if (status.textContent !== hint) status.textContent = hint;
        return;
      }
      const recovered = identityBlocked;
      identityBlocked = false;
      if (recovered && !calibration.result) status.textContent = 'Calibra antes de dar órdenes.';
      if (!calibration.result) return;
      const result = analyzeHands(resolved, {
        aspect, calibration: calibration.result, previous, previousPreview,
        retainLights: strictLightAt !== null && now - strictLightAt <= CONFIG.lightsHoldMs,
      });
      if (!source.enabled()) {
        wasArmed = false;
        status.textContent = 'Calibración lista. Habilita el control físico y muestra ambos puños.';
        return;
      }
      if (!wasArmed && physical()) awaitingNeutral = true;
      wasArmed = true;
      const fists = result.kind === 'stop';
      if (awaitingNeutral) {
        if (!fists) {
          status.textContent = 'Calibración lista. Muestra ambos puños antes de mover.';
          return;
        }
        awaitingNeutral = false;
        controller.start();
      }
      if (source.stopping()) {
        if (!awaitingStop) {
          controller.start();
          previous = previousPreview = strictLightAt = null;
        }
        if (fists && !neutralFrame) source.send(0);
        neutralFrame = fists;
        awaitingStop = true;
        status.textContent = 'DETENER pendiente de confirmación. La calibración sigue lista.';
        return;
      }
      awaitingStop = false;
      if (result.code !== 16) strictLightAt = null;
      else if (result.evidence !== 'compatible') strictLightAt = now;
      if (stalledSince !== undefined) result.since = stalledSince;
      neutralFrame = fists;
      // The recognizer already bounds intermittent loss and ambiguity. A
      // conflict requests STOP on its first frame.
      const unsafe = result.kind === 'conflict';
      if ((unsafe && !trackingBlocked) || (result.kind === 'auxiliary' && previous !== null)) {
        source.send(0, { rearm: false });
      }
      trackingBlocked = unsafe;
      controller.update(result, now, { frame, stalled: stalledSince !== undefined });
      previous = result.kind === 'direction' ? result.code : null;
      previousPreview = result.rightCode;
      const hint = fists
        ? 'DETENER. Abre la mano derecha para dar una nueva dirección.'
        : result.kind === 'conflict'
        ? result.reason
        : result.kind === 'lost'
        ? 'Calibración lista. Mantén ambas manos en el cuadro.'
        : 'Calibración lista. Seguimiento activo.';
      if (status.textContent !== hint) status.textContent = hint;
    },
  });

  function close(message = 'Activa la cámara y calibra ambas manos.', notify = true) {
    if (notify && (enabled || starting)) source.send(0);
    enabled = starting = calibrating = false;
    awaitingNeutral = wasArmed = awaitingStop = trackingBlocked = false;
    tracker.stop();
    camera.stop();
    controller.close();
    calibration.reset({ sourceMirrored: mirrored.checked });
    previous = previousPreview = strictLightAt = null;
    identity.reset(mirrored.checked);
    identityBlocked = false;
    calibrate.disabled = true;
    button.disabled = false;
    button.textContent = 'Activar cámara';
    viewport.hidden = progress.hidden = true;
    overlay.clear();
    status.textContent = message;
  }

  button.addEventListener('click', async () => {
    if (enabled) { close(); return; }
    starting = true;
    button.disabled = true;
    status.textContent = 'Preparando cámara y seguimiento de manos…';
    try {
      if (!await camera.start(() => close('La cámara dejó de enviar vídeo.')) || !source.alive()) return;
      if (!await tracker.start() || !source.alive()) return;
      identity.reset(mirrored.checked);
      starting = false;
      enabled = true;
      viewport.hidden = false;
      viewport.classList.toggle('mirrored', flip());
      button.disabled = calibrate.disabled = false;
      button.textContent = 'Cerrar cámara';
      status.textContent = 'Calibra antes de dar órdenes.';
      wake();
    } catch {
      if (source.alive()) close('No se pudo iniciar la cámara o el modelo local.');
    }
  }, listener);

  calibrate.addEventListener('click', () => {
    source.send(0);
    controller.close();
    calibration.reset({ sourceMirrored: mirrored.checked });
    identityBlocked = false;
    trackingBlocked = false;
    previous = previousPreview = strictLightAt = null;
    calibrating = true;
    progress.hidden = false;
    progress.value = 0;
    status.textContent = STEPS[0];
  }, listener);
  mirrored.addEventListener('change', () => {
    if (enabled || starting) close('Cambió el espejo de origen. Activa y calibra de nuevo.');
  }, listener);
  mirrorView.addEventListener('change', () => {
    viewport.classList.toggle('mirrored', flip());
    overlay.setFlip(flip());
  }, listener);
  source.signal.addEventListener('abort', () => { close(undefined, false); overlay.dispose(); }, { once: true });
  return { reset() {
    previous = previousPreview = strictLightAt = null;
    neutralFrame = false;
    if (calibration.result) {
      controller.close();
      awaitingNeutral = true;
      status.textContent = 'Calibración conservada. Muestra ambos puños antes de mover.';
    }
  } };
}
