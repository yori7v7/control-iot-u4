import { CONFIG, DIRECTIONS } from './config.js';
import { directionalImage, inspectDirectionalPose } from './directional-pose.js';

export const CONNECTIONS = [
  [0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],
  [10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17],
];
const CHAINS = [[1,2,3,4],[5,6,7,8],[9,10,11,12],[13,14,15,16],[17,18,19,20]];
const minus = (a, b) => a.map((v, i) => v - b[i]);
const norm = v => Math.hypot(...v);
const dot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
const wrap = value => (value % 360 + 360) % 360;
const directionOf = ([x, y]) => wrap(Math.atan2(x, -y) * 180 / Math.PI);
const GEOMETRY_REASONS = {
  landmarks: 'Landmarks incompletos o inválidos.',
  'out-of-frame': 'Mano fuera del encuadre.',
  geometry: 'Geometría insuficiente. Muestra la palma y los dedos completos.',
};
export const angularDistance = (a, b) => Math.abs(wrap(a - b + 180) - 180);

export function angle(a, b) {
  const divisor = norm(a) * norm(b);
  if (!Number.isFinite(divisor) || divisor < 1e-10) return NaN;
  return Math.acos(Math.max(-1, Math.min(1, dot(a, b) / divisor))) * 180 / Math.PI;
}

export function complete(points) {
  if (!Array.isArray(points) || points.length !== 21) return false;
  for (const point of points) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y) || !Number.isFinite(point.z)) return false;
  }
  return true;
}

function finger(points, [a, b, c, d], palm, palmAxis, palmCenter) {
  const ab = minus(points[b], points[a]);
  const bc = minus(points[c], points[b]);
  const cd = minus(points[d], points[c]);
  const joints = [180 - angle(ab, bc), 180 - angle(bc, cd)];
  const span = minus(points[d], points[a]);
  const path = norm(ab) + norm(bc) + norm(cd);
  if (!joints.every(Number.isFinite) || path < palm * (a === 1 ? 0.14 : 0.20)) return null;
  const length = norm(span);
  return { joints, span, distal: cd, ratio: length / path, palmReach: dot(span, palmAxis) / palm,
    baseAngle: angle(ab, palmAxis), tipToBase: length / palm, tipToPalm: norm(minus(points[d], palmCenter)) / palm };
}

function longFingerState({ joints, ratio, palmReach, baseAngle, tipToPalm }, config) {
  const smallerJoint = Math.min(...joints);
  const folded = (smallerJoint <= config.flexionAngle && ratio <= 0.89) ||
    (ratio <= config.flexionRatio && smallerJoint <= 145);
  const returned = palmReach < -0.07 && tipToPalm < 0.67 && smallerJoint <= 144 && ratio <= 0.89;
  const closesAtBase = palmReach < -0.12 && tipToPalm <= 0.37 && baseAngle >= 106;
  if (folded || returned || closesAtBase) return 'flex';
  if (smallerJoint >= config.extensionAngle && ratio >= config.extensionRatio) return 'ext';
  return '?';
}

function classifyThumb(points, palm, radialUnit, thumb, indexState, pinch, radialReach, rules) {
  const gap = norm(minus(points[4], points[5])) / palm;
  if (indexState === 'flex' && radialReach <= rules.besideReach && gap <= rules.besideBase &&
      pinch <= rules.besideIndex && thumb.tipToBase <= rules.besideSpan) return 'across';
  if (radialReach >= rules.outwardReach && Math.min(...thumb.joints) >= rules.extensionAngle &&
      thumb.ratio >= rules.extensionRatio) return 'extended';

  // La punta puede quedar sobre los nudillos aunque la articulación distal esté casi recta.
  const nearby = [5, 6, 9, 10].concat(indexState === 'flex' ? [7, 8] : []);
  const nearFingers = Math.min(...nearby.map(point => norm(minus(points[4], points[point])))) / palm;
  const longAndStraight = Math.min(...thumb.joints) >= 152 && thumb.ratio >= 0.92 && thumb.tipToBase > 0.72;
  const foldsAcrossPalm = dot(thumb.span, radialUnit) / palm <= -0.13;
  if (radialReach <= rules.acrossReach && nearFingers <= rules.nearFingers &&
      (!longAndStraight || foldsAcrossPalm)) return 'across';
  if (radialReach <= rules.tuckedReach && gap <= rules.nearBase &&
      (Math.min(...thumb.joints) <= 125 || thumb.ratio <= 0.81)) return 'tucked';
  return 'ambiguous';
}

const minJoint = fingerInfo => Math.min(...fingerInfo.joints);
const bend = fingerInfo => 360 - fingerInfo.joints[0] - fingerInfo.joints[1];
function pinchConditions(fingers, longStates, pinch, pinchImage, config) {
  const [thumb, index, ...others] = fingers;
  const converges = angle(thumb.distal, index.distal) >= 32;
  return {
    proximity3D: pinch <= config.pinch,
    proximity2D: pinchImage <= config.pinchImage,
    curve: bend(thumb) >= 18 && bend(index) >= 18 && bend(thumb) + bend(index) >= 44,
    convergence: converges,
    outer: others.map((fingerInfo, i) => longStates[i + 1] === 'ext' ||
      (longStates[i + 1] === '?' && minJoint(fingerInfo) >= 124 && fingerInfo.ratio >= 0.87 &&
        fingerInfo.palmReach >= 0.33)),
  };
}

function isPinch(checks) {
  return checks.proximity3D && checks.proximity2D && checks.curve && checks.convergence &&
    checks.outer.every(Boolean);
}

export const cameraAxisSign = (sourceMirrored = false) => sourceMirrored ? 1 : -1;
// El espejo de pantalla nunca se usa como referencia de la dirección del operador.
export const displayFlipsCamera = (mirror, sourceMirrored = false) => Boolean(mirror) !== sourceMirrored;

export function inspectHandGeometry(hand, aspect, config = CONFIG, axisSign = -1) {
  if (!complete(hand?.landmarks) || !Number.isFinite(aspect) || aspect <= 0) {
    return { info: null, reason: 'landmarks' };
  }
  const { x: wristX, y: wristY } = hand.landmarks[0];
  const cropped = hand.landmarks.some(({ x, y }) => x < -0.15 || x > 1.15 || y < -0.15 || y > 1.15);
  if (wristX < 0 || wristX > 1 || wristY < 0 || wristY > 1 || cropped) return { info: null, reason: 'out-of-frame' };
  const image = hand.landmarks.map(({ x, y, z }) => [x * aspect, y, z * aspect]);
  const hasWorld = complete(hand.world);
  const points = hasWorld ? hand.world.map(({ x, y, z }) => [x, y, z]) : image;
  const palmVector = minus(points[9], points[0]);
  const palm = norm(palmVector);
  const imagePalm = norm(minus(image[9], image[0]));
  if (!Number.isFinite(palm) || !Number.isFinite(imagePalm) || palm < 0.0001 || imagePalm < 0.008) {
    return { info: null, reason: 'geometry' };
  }
  const palmAxis = palmVector.map(value => value / palm);
  const palmCenter = points[0].map((value, axis) => value + palmVector[axis] / 2);
  const width = minus(points[5], points[17]);
  const parallel = dot(width, palmAxis);
  const radial = width.map((value, axis) => value - parallel * palmAxis[axis]);
  const radialLength = norm(radial);
  if (!Number.isFinite(radialLength) || radialLength < palm * 0.12) return { info: null, reason: 'geometry' };
  const fingers = CHAINS.map(indices => finger(points, indices, palm, palmAxis, palmCenter));
  if (fingers.some(value => !value)) return { info: null, reason: 'geometry' };

  const longStates = fingers.slice(1).map(info => longFingerState(info, config));
  const pinch = norm(minus(points[4], points[8])) / palm;
  const pinchImage = Math.hypot(...minus(image[4], image[8]).slice(0, 2)) / imagePalm;
  const radialUnit = radial.map(value => value / radialLength);
  const thumbReach = dot(minus(points[4], points[5]), radialUnit) / palm;
  const ok = pinchConditions(fingers, longStates, pinch, pinchImage, config);
  const thumbState = isPinch(ok) ? 'pinch' : classifyThumb(points, palm, radialUnit,
    fingers[0], longStates[0], pinch, thumbReach, config.thumb);
  const thumbPosture = thumbState === 'extended' ? 'ext' : thumbState === 'ambiguous' ? '?' : 'flex';
  const posture = [thumbPosture, ...longStates];
  const indexPath = [minus(image[6], image[5]), minus(image[7], image[6]), minus(image[8], image[7])];
  const rawIndex = indexPath.reduce((sum, segment) => sum.map((v, i) => v + segment[i]), [0,0,0]);
  const [x, y, z] = rawIndex;
  const operatorIndex = [x * axisSign, y, z];
  const projected = Math.hypot(x, y);
  const direction = projected / imagePalm >= config.projection && projected / norm(rawIndex) >= config.projectionFraction
    ? directionOf(operatorIndex) : null;
  const info = {
    palm, imagePalm, palmVector, posture, direction, projected: projected / imagePalm,
    rawIndex: rawIndex.map(value => value / imagePalm),
    operatorIndex: operatorIndex.map(value => value / imagePalm),
    rawAngle: projected >= 0.0001 ? directionOf(rawIndex) : null,
    geometrySource: hasWorld ? 'world' : 'image', thumbState,
    fingers: fingers.map((fingerInfo, i) => ({ ...fingerInfo, state: posture[i] })),
    joints: fingers.map(item => item.joints),
    pinch, pinchImage, ok, thumbReach,
    thumbKnuckleDistance: Math.min(...[5, 6, 9, 10].map(i => norm(minus(points[4], points[i])))) / palm,
    lSpread: angle(fingers[0].span, fingers[1].span),
    vSpread: angle(fingers[1].span, fingers[2].span),
  };
  return { info, reason: null };
}

export function handGeometry(hand, aspect, config = CONFIG, axisSign = -1) {
  return inspectHandGeometry(hand, aspect, config, axisSign).info;
}

export function sector(degrees, previous = null, extra = CONFIG.hysteresis) {
  const old = DIRECTIONS.findIndex(([code]) => code === previous);
  if (old >= 0 && angularDistance(degrees, old * 45) <= 22.5 + extra) return previous;
  return DIRECTIONS[Math.floor((wrap(degrees) + 22.5) / 45) % 8][0];
}

function calibratedAngle(angle, calibration, sign) {
  const relative = wrap(angle - (calibration?.angleOffset ?? 0));
  const rawRight = calibration?.references?.rawRight;
  if (!Number.isFinite(rawRight)) return relative;
  const measured = wrap(sign * rawRight - (calibration.angleOffset ?? 0));
  const axis = Math.max(78, Math.min(102, measured));
  const halfTurn = relative >= 180 ? 180 : 0;
  const withinHalf = relative - halfTurn;
  return halfTurn + (withinHalf <= axis
    ? withinHalf * 90 / axis
    : 90 + (withinHalf - axis) * 90 / (180 - axis));
}

function commandSector(degrees, previous) {
  const nearest = sector(degrees, null, 0);
  const index = DIRECTIONS.findIndex(([code]) => code === nearest);
  return nearest === previous || angularDistance(degrees, index * 45) <= 18.5 ? nearest : null;
}

const pose = info => info.posture.map(value => value === 'ext' ? 'E' : value === 'flex' ? 'F' : '?').join('');
const within = (value, [low, high]) => value >= low && value <= high;
function naturalFist(info) {
  if (!info || !info.posture.slice(1).every(state => state === 'flex')) return false;
  if (info.thumbState === 'across' || info.thumbState === 'tucked') return true;
  const thumb = info.fingers[0];
  return info.thumbState === 'ambiguous' && info.thumbReach <= 0.21 && info.thumbKnuckleDistance <= 0.55 &&
    thumb.tipToPalm <= 0.88 && (thumb.tipToBase <= 0.66 || (minJoint(thumb) <= 135 && thumb.ratio <= 0.89));
}

function lightsConditions(info, config, retain) {
  const [thumb, index, ...others] = info.fingers;
  return {
    thumb: thumb.state === 'ext' || (thumb.state === '?' && info.thumbReach >= (retain ? 0.10 : 0.14) &&
      minJoint(thumb) >= (retain ? 117 : 122) && thumb.ratio >= (retain ? 0.78 : 0.80)),
    index: index.state === 'ext' || (retain && index.state === '?' &&
      minJoint(index) >= 130 && index.ratio >= 0.84),
    folded: others.map(digit => digit.state === 'flex' || (retain && digit.state === '?' &&
      minJoint(digit) <= 145 && digit.ratio <= 0.87 && digit.palmReach <= 0.24 && digit.tipToPalm <= 0.93)),
    separation: within(info.lSpread, retain ? config.lightsSpreadHold : config.lSpread),
  };
}

const isLight = checks => checks.thumb && checks.index && checks.folded.every(Boolean) && checks.separation;
function leftGesture(info, config, retainLights) {
  const lights = lightsConditions(info, config, false);
  const continued = retainLights ? lightsConditions(info, config, true) : null;
  const separated = info.pinch >= config.openTipGap && info.pinchImage >= config.openImageGap;
  const openReason = info.thumbState === 'pinch' ? 'Las puntas forman OK.' :
    !separated ? 'Pulgar e índice cercanos o solapados. Se requiere separación para palma abierta.' :
    !info.posture.every(state => state === 'ext') ? 'La palma abierta requiere cinco dedos extendidos.' :
    info.lSpread < config.openSpread ? 'Abre lateralmente el pulgar para definir la palma abierta.' :
      'Cinco dedos extendidos y puntas separadas. Palma abierta aceptada.';
  Object.assign(info, { lights, continuedLights: continued, openReason });
  if (info.thumbState === 'pinch') return { candidate: 128, reason: null };
  if (isLight(lights)) return { candidate: 16, reason: null };
  if (continued && isLight(continued)) return { candidate: 16, reason: null, lightsRetained: true };
  switch (pose(info)) {
    case 'EEFFF': return { candidate: null, reason: 'Forma una L abriendo el ángulo entre pulgar e índice.' };
    case 'FEEFF': return within(info.vSpread, config.vSpread) ? { candidate: 32, reason: null } :
      { candidate: null, reason: 'Separa índice y medio para marcar la V.' };
    case 'FFEEE': return { candidate: null, reason: 'Forma un aro y junta las puntas de pulgar e índice para OK.' };
    case 'EEEEE': return separated && info.lSpread >= config.openSpread ? { candidate: 64, reason: null } :
      { candidate: null, reason: openReason };
    default: return { candidate: null, reason: info.fist ? 'Puño neutral.' :
      info.posture.includes('?') ? 'Uno o más dedos de la mano izquierda están en una postura intermedia.' :
        'La combinación de dedos de la mano izquierda no coincide con L, V, OK ni palma abierta.' };
  }
}

function rightGesture(info, angularSector) {
  if (info.fist) return { candidate: null, reason: 'Puño neutral.' };
  if (!info.directional.valid) return { candidate: null, reason: info.directional.reason };
  return angularSector === null ? { candidate: null, reason: info.view?.reason ?? 'Falta una proyección válida del índice.' } :
    { candidate: angularSector, reason: null };
}

export function analyzeHands(identity, { aspect = 1, calibration = null, previous = null,
  previousPreview = null, retainLights = false, config = CONFIG } = {}) {
  const bySide = {};
  const detections = [];
  let ambiguous = identity.ambiguous;
  const sign = calibration?.axisSign ?? cameraAxisSign();
  for (const { hand, side } of identity.detections) {
    const detection = { side, label: hand.label, score: hand.score, reason: null };
    detections.push(detection);
    if (!side) {
      detection.reason = 'Lateralidad sin confianza suficiente.';
      continue;
    }
    const { info, reason } = inspectHandGeometry(hand, aspect, config, sign);
    const right = side === 'Right' && (info || reason === 'geometry');
    const view = right ? directionalImage(hand, aspect, sign, config) : null;
    const directional = view ? inspectDirectionalPose(hand, aspect, complete(hand.world), info, config) : null;
    if (right) Object.assign(detection, { view, directional });
    if (!info && !directional?.valid) {
      detection.reason = GEOMETRY_REASONS[reason];
      ambiguous = true;
      continue;
    }
    const reference = calibration?.palms?.[side];
    const scaled = reference ? (info?.imagePalm ?? view.palm) / reference : 1;
    if (scaled < 0.34 || scaled > 3.2) {
      detection.reason = 'Distancia de la mano fuera del rango de calibración.';
      ambiguous = true;
      continue;
    }
    bySide[side] = { ...info, hand, fist: naturalFist(info),
      scaleDeviation: scaled - 1 };
    if (right) {
      Object.assign(bySide.Right, { directional: directional ?? { valid:false, fingers:[] }, view });
      if (!info) {
        bySide.Right.posture = directional.fingers.map(finger => finger.state === 'recogido' ? 'flex' :
          finger.state === 'extendido' ? 'ext' : '?');
      }
    }
  }
  const { Left: left, Right: right } = bySide;
  const view = right?.view ?? detections.find(detection => detection.side === 'Right' && detection.view)?.view;
  const operatorAngle = view?.angle ?? null;
  const degrees = operatorAngle === null ? null : calibratedAngle(operatorAngle, calibration, sign);
  const paired = !ambiguous && left?.fist && !!right;
  const angularSector = degrees === null ? null : sector(degrees, paired ? previous : previousPreview, config.hysteresis);
  const directionalCommand = calibration?.references && degrees !== null
    ? commandSector(degrees, paired ? previous : null) : angularSector;
  if (right) Object.assign(right, rightGesture(right, directionalCommand));
  if (left) Object.assign(left, leftGesture(left, config, retainLights));
  const rightCode = right?.candidate ?? null;
  const auxiliary = left?.candidate ?? null;
  const payload = { bySide, detections, degrees, angularSector, operatorAngle, rightCode, auxiliary, leftNeutral: left?.fist === true,
    rightNeutral: right?.fist === true, code: null, reason: null };
  if (ambiguous) return { ...payload, kind: 'ambiguous', reason: detections.find(d => d.reason)?.reason ?? 'Lateralidad dudosa.' };
  if (!left || !right) return { ...payload, kind: 'lost',
    reason: left ? 'Falta la mano derecha.' : right ? 'Falta la mano izquierda.' : 'Muestra ambas manos.' };
  if (left.fist && right.fist) return { ...payload, kind: 'stop', code: 0 };
  if (rightCode !== null && auxiliary !== null) return { ...payload, kind: 'conflict',
    reason: 'Se detectaron dos acciones a la vez.' };
  if (left.fist && rightCode !== null) return { ...payload, kind: 'direction', code: rightCode };
  if (right.fist && auxiliary !== null) return { ...payload, kind: 'auxiliary', code: auxiliary,
    ...(left.lightsRetained ? { evidence: 'compatible', reason: 'L compatible. Falta una lectura inequívoca.' } : {}) };
  return { ...payload, kind: 'ambiguous', reason: rightCode !== null ? 'Cierra el puño izquierdo para mover.' :
    auxiliary !== null ? 'Cierra el puño derecho para usar la función auxiliar.' :
      'Ajusta los dedos según el gesto y mantén la otra mano en puño.' };
}
