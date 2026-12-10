import { analyzeHands, displayFlipsCamera } from './source/gestures/gesture-engine.js';
import { Calibration, STEPS } from './source/gestures/calibration.js';
import { Camera } from './source/gestures/camera.js';
import { HandTracker } from './source/gestures/hand-tracker.js';
import { CommandController } from './source/gestures/command-controller.js';
import { CONFIG } from './source/gestures/config.js';
import { createHandOverlay, inconsistentHandTracks } from './hand-overlay.js';

export function mountGestures(panel, source, wake, { CameraInput = Camera, Tracker = HandTracker } = {}) {
  const video = panel.querySelector('video');
  const viewport = video.parentElement;
  const overlay = createHandOverlay(viewport.querySelector('canvas'), video);
  const mirrorView = panel.querySelector('[data-mirror-view]');
  const counter = panel.querySelector('[data-hand-count]');
  const progress = panel.querySelector('[data-calibration-progress]');
  const button = panel.querySelector('[data-camera]');
  const calibrate = panel.querySelector('[data-calibrate]');
  const mirrored = panel.querySelector('[data-mirrored]');
  const status = panel.querySelector('[role="status"]');
  const calibration = new Calibration();
  const camera = new CameraInput(video);
  const listener = { signal: source.signal };
  let enabled = false;
  let starting = false;
  let calibrating = false;
  let previous = null;
  let previousPreview = null;
  let strictLightAt = null;
  let anatomy;
  let deviceId;
  let tracks;
  let lastSeen;
  const flip = () => displayFlipsCamera(mirrorView.checked, mirrored.checked);
  const controller = new CommandController({
    onNotice(event) {
      if (event.phase === 'local') source.send(event.code);
    },
  });
  const tracker = new Tracker({
    video,
    onError: () => close('Error de seguimiento. Reactiva la cámara.'),
    onFrame(hands, aspect, now, stalledSince, frame) {
      if (!enabled || !source.alive()) return;
      let result = analyzeHands(hands, {
        aspect, calibration: calibration.result, sourceMirrored: mirrored.checked, previous,
        previousPreview, retainLights: strictLightAt !== null && now - strictLightAt <= CONFIG.lightsHoldMs,
      });
      if (!calibrating && calibration.result && inconsistentHandTracks(tracks, result.bySide)) {
        result = { ...result, kind: 'conflict', code: null, bySide: {} };
      } else if (result.bySide.Left && result.bySide.Right) {
        tracks = result.bySide;
        lastSeen = now;
      } else if (!hands.length && now - lastSeen > CONFIG.lossMs) tracks = undefined;
      overlay.frame(result.bySide, hands, flip(), calibration.result?.references);
      const count = viewport.querySelector('canvas').dataset.landmarks ?? '0';
      counter.textContent = `${count} / 42 landmarks`;
      if (calibrating) {
        calibration.update(hands, aspect, now);
        if (calibration.result) {
          const signature = Object.keys(calibration.result.labels).find(label => calibration.result.labels[label] === 'Right');
          if (anatomy && anatomy !== signature) {
            calibration.reset({ sourceMirrored: mirrored.checked });
            status.textContent = 'La lateralidad cambió. Repite desde tu mano derecha física.';
            return;
          }
          anatomy = signature;
          calibrating = false;
          progress.hidden = true;
          controller.start();
          status.textContent = 'Calibración lista. Muestra ambas manos.';
        } else {
          const info = calibration.status;
          const hint = `Paso ${info.step + 1}/${info.total}. ${STEPS[info.step]} ${info.message}`;
          progress.value = info.progress;
          if (status.textContent !== hint) status.textContent = hint;
        }
        return;
      }
      if (!calibration.result) return;
      if (result.code !== 16) strictLightAt = null;
      else if (result.evidence !== 'compatible') strictLightAt = now;
      if (stalledSince !== undefined) result.since = stalledSince;
      controller.update(result, now, { frame, stalled: stalledSince !== undefined });
      previous = result.kind === 'direction' ? result.code : null;
      previousPreview = result.rightCode;
      const hint = result.kind === 'conflict'
        ? 'Lateralidad dudosa. Separa las manos y vuelve a neutral.'
        : result.kind === 'lost'
        ? 'Calibración lista. Mantén ambas manos en el cuadro.'
        : 'Calibración lista. Seguimiento activo.';
      if (status.textContent !== hint) status.textContent = hint;
    },
  });

  function close(message = 'Activa la cámara y calibra ambas manos.', notify = true) {
    if (notify && (enabled || starting)) source.send(0);
    enabled = starting = calibrating = false;
    tracker.stop();
    camera.stop();
    controller.close();
    calibration.reset({ sourceMirrored: mirrored.checked });
    previous = previousPreview = strictLightAt = null;
    tracks = lastSeen = undefined;
    calibrate.disabled = true;
    button.disabled = false;
    button.textContent = 'Activar cámara';
    viewport.hidden = progress.hidden = true;
    overlay.clear();
    status.textContent = message;
  }

  button.addEventListener('click', async () => {
    if (enabled) { close(); return; }
    const ticket = source.ticket();
    starting = true;
    button.disabled = true;
    status.textContent = 'Preparando cámara y seguimiento de manos…';
    try {
      if (!await camera.start(() => close('La cámara dejó de enviar vídeo.')) || !source.alive() ||
          ticket !== source.ticket()) return;
      if (!await tracker.start() || !source.alive() || ticket !== source.ticket()) return;
      const nextId = camera.stream?.getVideoTracks()[0]?.getSettings?.().deviceId;
      if (deviceId && nextId && deviceId !== nextId) anatomy = undefined;
      deviceId = nextId;
      starting = false;
      enabled = true;
      viewport.hidden = false;
      viewport.classList.toggle('mirrored', flip());
      button.disabled = calibrate.disabled = false;
      button.textContent = 'Cerrar cámara';
      status.textContent = 'Calibra antes de dar órdenes.';
      wake();
    } catch {
      if (source.alive() && ticket === source.ticket()) close('No se pudo iniciar la cámara o el modelo local.');
    }
  }, listener);

  calibrate.addEventListener('click', () => {
    source.send(0);
    controller.close();
    calibration.reset({ sourceMirrored: mirrored.checked });
    tracks = lastSeen = undefined;
    previous = previousPreview = strictLightAt = null;
    calibrating = true;
    progress.hidden = false;
    progress.value = 0;
    status.textContent = STEPS[0];
  }, listener);
  mirrored.addEventListener('change', () => {
    anatomy = undefined;
    if (enabled || starting) close('Cambió el espejo de origen. Activa y calibra de nuevo.');
  }, listener);
  mirrorView.addEventListener('change', () => viewport.classList.toggle('mirrored', flip()), listener);
  source.signal.addEventListener('abort', () => { close(undefined, false); overlay.dispose(); }, { once: true });
  return { reset: () => close('Detenido. Reactiva y calibra la cámara.', false) };
}
