const base = [
  [0,0,0], [-.19,-.23,.04], null, null, null, [-.3,-.78,0], null, null, null,
  [0,-1,0], null, null, null, [.23,-.92,0], null, null, null, [.45,-.74,0], null, null, null,
];
export const FIST = 'FFFFF';
export const INDEX = 'FEFFF';

export function hand(label, pose, { direction = 0, aspect = 16 / 9, scale = 0.20, rotate = 0,
  flip = false, toward = false, pinch = true } = {}) {
  const points = base.map(point => point && [...point]);
  for (const [which, start] of [1,5,9,13,17].entries()) {
    const p = points[start];
    const at = (v, n) => p.map((value, i) => value + v[i] * n);
    if (pose[which] === 'E') {
      const t = direction * Math.PI / 180;
      const v = which === 0 ? [-.32,-.03,0] : which === 1
        ? toward ? [0,.002,.29] : [Math.sin(t)*.29,-Math.cos(t)*.29,0]
        : [which === 2 && pose === 'FEEFF' ? .15 : (which - 2) * .032,-.28,0];
      for (let n = 1; n <= 3; n++) points[start + n] = at(v, n);
    } else if (which === 0) {
      points[2] = [-.35,-.43,.085];
      points[3] = [-.17,-.6,.18];
      points[4] = [-.06,-.64,.24];
    } else {
      points[start + 1] = at([0,-.18,0], 1);
      points[start + 2] = at([0,-.18,.19], 1);
      points[start + 3] = at([0,.02,.24], 1);
    }
  }
  if (pose === 'FFEEE' && pinch) points[4] = [...points[8]];
  const radians = rotate * Math.PI / 180;
  const rotated = points.map(([x,y,z]) => [x*Math.cos(radians)-y*Math.sin(radians),
    x*Math.sin(radians)+y*Math.cos(radians),z]);
  const world = rotated.map(([x,y,z]) => ({ x: x*scale, y: y*scale, z: z*scale }));
  const landmarks = rotated.map(([x,y,z]) => ({ x: (label === 'Left' ? .31 : .68) +
    (flip ? x : -x)*scale/aspect, y: .55+y*scale, z: z*scale/aspect }));
  return { label, score: .97, world, landmarks };
}
