import { CONFIG } from './config.js';

const subtract = (a, b) => a.map((x, i) => x - b[i]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const length = v => Math.hypot(...v);
const unit = (v, n = length(v)) => v.map(x => x / n);
const cross = ([a,b,c], [x,y,z]) => [b*z-c*y,c*x-a*z,a*y-b*x];
const degrees = radians => radians * 180 / Math.PI;
const between = (a, b) => degrees(Math.atan2(length(cross(a, b)), dot(a, b)));
const coordinates = ({x,y,z}, aspect = 1) => [x * aspect,y,z * aspect];
const bases = [1,5,9,13,17];
const names = ['Pulgar','Índice','Medio','Anular','Meñique'];
const segmentAgreement = Math.cos(35*Math.PI/180);

function palmFrame(points) {
  const vertical = subtract(points[9], points[0]);
  const palm = length(vertical);
  if (!Number.isFinite(palm) || palm < 0.0001) return null;
  const forward = unit(vertical, palm);
  const span = subtract(points[5], points[17]);
  const advance = dot(span, forward);
  const radial = span.map((v, i) => v - advance * forward[i]);
  if (!(length(radial) / palm >= 0.12)) return null;
  const lateral = unit(radial);
  const normal = cross(lateral, forward);
  return points.map(point => {
    const wrist = subtract(point, points[0]);
    return [dot(wrist,lateral)/palm, dot(wrist,forward)/palm, dot(wrist,normal)/palm];
  });
}

function measure(points, start) {
  const [base, first, second, tip] = points.slice(start, start + 4);
  const bones = [subtract(first, base), subtract(second, first), subtract(tip, second)];
  const sizes = bones.map(length);
  const chain = sizes.reduce((sum, size) => sum + size, 0);
  const delta = subtract(tip, base);
  const span = length(delta);
  return {
    valid: sizes.every(size => size >= 0.025) && chain >= (start === 1 ? 0.14 : 0.20),
    span, ratio: span / chain, advance: delta[1], side: Math.abs(delta[0]), depth: Math.abs(delta[2]),
    palmDistance: length(subtract(tip, [0,0.55,0])),
    knuckleDistance: length(subtract(tip, points[start === 1 ? 5 : start])),
    mcp: degrees(Math.atan2(Math.abs(bones[0][2]), bones[0][1])),
    minimumJoint: 180 - Math.max(between(bones[0], bones[1]), between(bones[1], bones[2])),
  };
}

function longState(m, strict, config) {
  const compact = m.minimumJoint <= (strict ? 135 : 145) && m.ratio <= (strict ? 0.85 : 0.88) &&
    m.advance <= (strict ? 0.18 : 0.23) && m.palmDistance <= 0.92;
  // Un dedo cerrado en MCP puede conservar PIP y DIP casi rectas.
  const foldedAtBase = m.mcp >= (strict ? 65 : 58) && m.advance <= (strict ? 0.15 : 0.22) &&
    m.side <= (strict ? 0.28 : 0.38) && m.depth >= 0.25 &&
    m.knuckleDistance <= (strict ? 0.84 : 0.90);
  if (compact || foldedAtBase) return 'recogido';
  if (m.minimumJoint >= config.extensionAngle && m.ratio >= config.extensionRatio && m.span >= 0.30) {
    return 'extendido';
  }
  return 'ambiguo';
}

function thumbState(m, strict) {
  const near = m.knuckleDistance <= (strict ? 0.60 : 0.72) && m.palmDistance <= 0.83;
  if (near && (m.minimumJoint <= 145 || m.span <= 0.64)) return 'recogido';
  if (m.minimumJoint >= 125 && m.ratio >= 0.80 && !near) return 'extendido';
  return 'ambiguo';
}

function inspectFinger(world, image, i, generic, config) {
  const shape = i === 0 ? thumbState : longState;
  const start = bases[i];
  const model = world && measure(world, start);
  const imageMeasure = image && measure(image, start);
  if (!model?.valid && !imageMeasure?.valid) return null;
  const useWorld = !!model?.valid;
  const measures = useWorld ? model : imageMeasure;
  const source = useWorld ? 'world landmarks' : 'image landmarks';
  let state = shape(measures, !useWorld, config);
  const samePointsInImage = imageMeasure?.valid ? shape(imageMeasure, true, config) : null;
  if (i === 1) {
    // Una curva pequeña sigue dejando una cadena larga y orientada hacia fuera de la palma.
    if (state === 'ambiguo' && measures.minimumJoint >= (useWorld ? 129 : 133) &&
        measures.ratio >= 0.88 && measures.span >= 0.40 && measures.advance >= 0.35) state = 'extendido';
  } else {
    // La extensión en imagen veta el repliegue. Para el pulgar se conserva la comprobación anatómica 3D.
    const clearImageExtension = samePointsInImage === 'extendido' &&
      (imageMeasure.advance > 0.31 || imageMeasure.side > 0.43);
    if (state === 'recogido' && clearImageExtension) state = 'ambiguo';
    if (state === 'ambiguo' && useWorld && generic?.state === 'flex' &&
        (i === 0 ? generic.thumb : measures.advance <= 0.34 && samePointsInImage !== 'extendido')) state = 'recogido';
  }
  return { ...measures, state, source, name: names[i] };
}

export function inspectDirectionalPose(hand, aspect, hasWorld, generic, config) {
  const image = palmFrame(hand.landmarks.map(point => coordinates(point, aspect)));
  const world = hasWorld ? palmFrame(hand.world.map(point => coordinates(point))) : null;
  if (!world && !image) return { valid: false, fingers: [], reason: 'Base de palma insuficiente para verificar la postura.' };
  const fingers = bases.map((_,i) => inspectFinger(world,image,i,generic?.fingers[i] &&
    { state: generic.fingers[i].state, thumb: ['across','tucked'].includes(generic.thumbState) }, config));
  const used = [...new Set(fingers.filter(Boolean).map(finger => finger.source))];
  const source = used.join(' + ') || null;
  const bad = fingers.findIndex(finger => !finger);
  if (bad >= 0) return { valid: false, fingers, source, reason: names[bad] + ' sin geometría suficiente.' };
  if (fingers[1].state !== 'extendido') return { valid: false, fingers, source, reason: 'El índice no está claramente extendido.' };
  const others = [fingers[0], ...fingers.slice(2)];
  const pending = others.filter(finger => finger.state !== 'recogido');
  return pending.length ? { valid: false, fingers, source,
    reason: pending.map(finger => finger.name + (finger.state === 'extendido' ? ' extendido' : ' sin cierre verificable')).join(', ') + '.' } :
    { valid: true, fingers, source, reason: null };
}

function imageAngle(vector) {
  return (degrees(Math.atan2(vector[0], -vector[1])) + 360) % 360;
}

// Tres cuerdas solapadas. Los segmentos sumados del algoritmo anterior eran
// algebraicamente equivalentes a usar sólo 5→8.
export function directionalImage(hand, aspect, axisSign, config = CONFIG) {
  const points = hand.landmarks.map(point => coordinates(point, aspect));
  const palm = length(subtract(points[9],points[0]));
  if (palm < 0.008 || !Number.isFinite(palm)) return null;
  const chord = subtract(points[8],points[5]);
  const projected = Math.hypot(chord[0],chord[1]);
  const lengths = { palm, projected: projected / palm, raw: projected >= 0.0001 ? imageAngle(chord) : null,
    rawIndex: chord.map(value => value/palm),
    operatorIndex: [chord[0]*axisSign, chord[1], chord[2]].map(value => value/palm) };
  if (lengths.projected < config.projection || projected / length(chord) < config.projectionFraction) {
    return { ...lengths, angle: null, reason: 'Índice con proyección insuficiente en el plano de la imagen.' };
  }
  const vectors = [];
  for (const [from,to,weight] of [[5,8,0.40],[5,7,0.30],[6,8,0.30]]) {
    const [x,y] = subtract(points[to],points[from]);
    const norm = Math.hypot(x,y);
    if (norm/palm >= 0.10) vectors.push({ x:x/norm, y:y/norm, weight });
  }
  const reference = vectors[0];
  const agree = vectors.filter(v => v.x*reference.x + v.y*reference.y >= segmentAgreement);
  if (agree.length < 2) return { ...lengths, angle: null, reason: 'Direcciones de los segmentos del índice incoherentes.' };
  const [x,y] = agree.reduce(([a,b],v) => [a+v.x*v.weight,b+v.y*v.weight],[0,0]);
  return { ...lengths, angle: imageAngle([axisSign*x,y]), reason: null };
}
