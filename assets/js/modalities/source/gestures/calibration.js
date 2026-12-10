import { CONFIG } from './config.js';
import { angularDistance, cameraAxisSign, inspectHandGeometry } from './gesture-engine.js';

export const STEPS = [
  'Muestra sólo tu mano derecha cerrada. Deja el pulgar apoyado con naturalidad.',
  'Retira la derecha y muestra sólo tu mano izquierda cerrada, con el pulgar relajado.',
  'Con la izquierda fuera del cuadro, apunta con el índice derecho hacia arriba.',
  'Con la izquierda fuera del cuadro, apunta con el índice derecho hacia el lado de tu propia mano derecha.',
];

const MIN_SAMPLES = 4;
const MAX_PAUSE_MS = 220;
const MAX_SAMPLES = 48;
const MAX_DRIFT = 22;
const MAX_TILT = 12;
const RIGHT_TOLERANCE = 20;
const FRAME_MARGIN = 0.035;
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const signed = value => ((value + 540) % 360) - 180;

const messages = {
  waiting: 'Muestra la mano indicada.',
  'out-of-frame': 'Mano fuera del encuadre o sin detección. Acércala al centro.',
  'one-hand': 'Deja únicamente la mano indicada dentro del cuadro.',
  landmarks: 'El seguimiento es incompleto. Muestra la mano entera y evita taparla.',
  handedness: 'Lateralidad inestable. Gira un poco la mano y evita cubrirla.',
  'wrong-hand': 'Mano incorrecta detectada. Retírala y muestra la indicada.',
  fist: 'Puño todavía no reconocido. Recoge los cuatro dedos y apoya el pulgar con naturalidad.',
  index: 'Postura todavía no reconocida. Extiende el índice y recoge los otros dedos.',
  direction: 'Ajusta el índice hacia la dirección indicada.',
  'opposite-side': 'El índice apunta al lado opuesto. Guíate por tu lado derecho físico.',
  horizontal: 'Apunta hacia tu derecha con el índice casi horizontal.',
  hold: 'Mantén la postura.',
  capturing: 'Capturando muestras.',
  complete: 'Calibración completada. Mantén ambas manos dentro del cuadro.',
};

function closedFinger(finger) {
  // Los dedos doblados en el nudillo también pueden conservar IP casi rectas.
  if (finger.ratio <= 0.79) return finger.palmReach <= 0.46;
  return (Math.min(...finger.joints) <= 145 && finger.palmReach <= 0.41) ||
    (finger.tipToPalm <= 0.68 && finger.palmReach <= 0.18 && finger.tipToBase >= 0.20);
}

function clearlyOpenThumb(thumb) {
  return thumb.tipToPalm > 0.82 && thumb.tipToBase > 0.67 &&
    thumb.ratio >= 0.91 && Math.min(...thumb.joints) >= 146;
}

function closedPose([thumb, ...fingers]) {
  return !clearlyOpenThumb(thumb) && fingers.every(closedFinger);
}

function pointingPose(fingers) {
  const [thumb, index, ...others] = fingers;
  return !clearlyOpenThumb(thumb) && Math.min(...index.joints) >= 134 && index.ratio >= 0.87 &&
    index.tipToBase >= 0.32 && others.every(closedFinger);
}

export class Calibration {
  constructor(config = CONFIG) {
    this.config = config;
    this.reset();
  }

  reset({ sourceMirrored = false } = {}) {
    this.step = 0;
    this.capture = null;
    this.samples = [];
    this.result = null;
    this.axisSign = cameraAxisSign(sourceMirrored);
    this.condition = 'waiting';
  }

  get status() {
    const complete = Boolean(this.result);
    const requiredMs = this.config.debounceCalibrationMs;
    const elapsedMs = complete ? requiredMs : this.capture?.elapsed ?? 0;
    const validSamples = complete ? this.samples.at(-1).count : this.capture?.sizes.length ?? 0;
    const progress = Math.min(1, validSamples / MIN_SAMPLES, elapsedMs / requiredMs);
    return { step: this.step, total: STEPS.length, validSamples, requiredSamples: MIN_SAMPLES,
      elapsedMs, requiredMs, progress, condition: this.condition, message: messages[this.condition], complete };
  }

  reject(condition, now) {
    if (this.capture) {
      if (now - this.capture.lastAt > MAX_PAUSE_MS) this.capture = null;
      else this.capture.paused = true;
    }
    this.condition = condition;
    return null;
  }

  update(hands, aspect, now) {
    if (this.result) return this.result;
    if (hands.length === 0) return this.reject('out-of-frame', now);
    if (hands.length > 1) return this.reject('one-hand', now);
    const [hand] = hands;
    const { info, reason } = inspectHandGeometry(hand, aspect, this.config, this.axisSign);
    if (!info) return this.reject(reason === 'out-of-frame' ? reason : 'landmarks', now);
    if (hand.landmarks.some(({ x, y }) => x < -FRAME_MARGIN || x > 1 + FRAME_MARGIN ||
        y < -FRAME_MARGIN || y > 1 + FRAME_MARGIN)) return this.reject('out-of-frame', now);

    const { label, score } = hand;
    if (!['Left', 'Right'].includes(label) || !Number.isFinite(score) || score < this.config.handednessScore) {
      return this.reject('handedness', now);
    }
    const right = this.samples[0]?.label;
    if ((this.step === 1 && label === right) || (this.step >= 2 && label !== right)) {
      return this.reject('wrong-hand', now);
    }

    const pointing = this.step >= 2;
    if (!pointing && !closedPose(info.fingers)) return this.reject('fist', now);
    if (pointing && !pointingPose(info.fingers)) return this.reject('index', now);
    const direction = info.direction;
    if (this.step === 2 && (direction === null || angularDistance(direction, 0) > 34)) {
      return this.reject('direction', now);
    }
    if (this.step === 3) {
      const shift = Math.max(-MAX_TILT, Math.min(MAX_TILT, this.samples[2].deviation));
      const corrected = direction === null ? null : direction - shift;
      if (corrected !== null && angularDistance(corrected, 270) <= 38) {
        return this.reject('opposite-side', now);
      }
      if (corrected === null || angularDistance(corrected, 90) > RIGHT_TOLERANCE) {
        return this.reject('horizontal', now);
      }
    }

    if (this.capture && now - this.capture.lastAt > MAX_PAUSE_MS) this.capture = null;
    if (this.capture?.label !== undefined && this.capture.label !== label) {
      return this.reject('wrong-hand', now);
    }
    const axis = this.step === 3 ? 90 : 0;
    const deviation = pointing ? signed(direction - axis) : null;
    if (pointing && this.capture && (this.capture.axis !== axis ||
        Math.abs(deviation - median(this.capture.angles)) > MAX_DRIFT)) return this.reject('hold', now);

    if (!this.capture) this.capture = { label, axis, elapsed: 0, sizes: [], angles: [], lastAt: now, paused: false };
    const sample = this.capture;
    if (sample.sizes.length > 0 && now <= sample.lastAt) return null;
    if (!sample.paused) sample.elapsed += now - sample.lastAt;
    sample.paused = false;
    sample.lastAt = now;
    sample.sizes.push(info.imagePalm);
    if (pointing) sample.angles.push(deviation);
    if (sample.sizes.length > MAX_SAMPLES) {
      sample.sizes.shift();
      if (pointing) sample.angles.shift();
    }
    this.condition = sample.sizes.length === 1 ? 'hold' : 'capturing';
    if (sample.elapsed < this.config.debounceCalibrationMs || sample.sizes.length < MIN_SAMPLES) return null;

    this.samples.push({ label, palm: median(sample.sizes), count: sample.sizes.length,
      deviation: pointing ? median(sample.angles) : null, axis });
    this.capture = null;
    this.step++;
    this.condition = 'waiting';
    if (this.step < STEPS.length) return null;

    const [rightFist, leftFist, up, across] = this.samples;
    const raw = angle => ((angle * this.axisSign) + 360) % 360;
    this.result = {
      labels: { [rightFist.label]: 'Right', [leftFist.label]: 'Left' },
      palms: { Right: rightFist.palm, Left: leftFist.palm },
      axisSign: this.axisSign,
      angleOffset: Math.max(-MAX_TILT, Math.min(MAX_TILT, up.deviation)),
      references: { rawUp: raw(up.deviation), rawRight: raw(across.axis + across.deviation) },
    };
    this.condition = 'complete';
    return this.result;
  }
}
