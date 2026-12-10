const RAD = Math.PI / 180;
const EPSILON = 1e-8;
const IDENTITY = [1, 0, 0, 0];
const UPRIGHT = [Math.SQRT1_2, Math.SQRT1_2, 0, 0];
const HORIZONTAL_RIGHT = [1, 0];

export const circularDifference = (angle, base) => ((angle - base + 180) % 360 + 360) % 360 - 180;
export const rotationDot = (a, b) => a.reduce((sum, value, i) => sum + value * b[i], 0);
export const normalizeRotation = rotation => {
  const length = Math.hypot(...rotation);
  return rotation.map(value => value / length);
};

function multiply([a, x, y, z], [b, u, v, w]) {
  return [a * b - x * u - y * v - z * w, a * u + x * b + y * w - z * v,
    a * v - x * w + y * b + z * u, a * w + x * v - y * u + z * b];
}

const conjugate = ([w, x, y, z]) => [w, -x, -y, -z];
const worldYaw = clockwise => [Math.cos(clockwise * RAD / 2), 0, 0, -Math.sin(clockwise * RAD / 2)];

export function deviceRotation({ alpha, beta, gamma }) {
  const pitch = beta * RAD / 2;
  const roll = gamma * RAD / 2;
  // W3C Z-X'-Y'': las rotaciones se aplican en los ejes intrínsecos del dispositivo.
  return multiply(multiply(worldYaw(-alpha), [Math.cos(pitch), Math.sin(pitch), 0, 0]),
    [Math.cos(roll), 0, Math.sin(roll), 0]);
}

export function deviceAngles([w, x, y, z]) {
  const r11 = 1 - 2 * (y * y + z * z);
  const r21 = 2 * (x * y + w * z);
  const r12 = 2 * (x * y - w * z);
  const r22 = 1 - 2 * (x * x + z * z);
  const r31 = 2 * (x * z - w * y);
  const r32 = 2 * (y * z + w * x);
  const r33 = 1 - 2 * (x * x + y * y);
  const cosine = Math.hypot(r12, r22) * (r33 < -EPSILON ? -1 : 1);
  const sign = Math.sign(cosine);
  const vertical = Math.abs(cosine) < EPSILON;
  const alpha = (vertical ? Math.atan2(r21, r11) : Math.atan2(-r12 * sign, r22 * sign)) / RAD;
  return { alpha: (alpha + 360) % 360, beta: Math.atan2(r32, vertical ? 0 : cosine) / RAD,
    gamma: vertical ? 0 : Math.atan2(-r31 * sign, Math.abs(r33)) / RAD };
}

export function screenRight([w, x, y, z]) {
  const right = [1 - 2 * (y * y + z * z), 2 * (x * y + w * z)];
  const length = Math.hypot(...right);
  return length >= 0.2 ? right.map(value => value / length) : null;
}

export function relativePose(rotation, neutral, [rightX, rightY]) {
  const delta = multiply(rotation, conjugate(neutral));
  const twistLength = Math.hypot(delta[0], delta[3]);
  // Un giro horizontal de 180° deja indeterminada la separación entre inclinación y rumbo.
  if (twistLength < EPSILON) return null;
  const twist = [delta[0] / twistLength, 0, 0, delta[3] / twistLength];
  const [w, x, y] = multiply(delta, conjugate(twist));
  const length = Math.hypot(x, y);
  const scale = length < EPSILON ? 0 : 2 * Math.atan2(length, w) / (RAD * length);
  return {
    heading: circularDifference(-2 * Math.atan2(twist[3], twist[0]) / RAD, 0),
    // Inclinar el borde superior hacia delante equivale al giro negativo sobre la derecha del neutral.
    forward: -(x * rightX + y * rightY) * scale,
    right: (-x * rightY + y * rightX) * scale,
  };
}

export function screenTurn(rotation, neutral) {
  // Q neutral^-1 * Q actual expresa el giro en los ejes de la pantalla calibrada.
  const [w, x, y, z] = multiply(conjugate(neutral), rotation);
  return {
    angle: circularDifference(-2 * Math.atan2(z, w) / RAD, 0),
    swing: 2 * Math.atan2(Math.hypot(x, y), Math.hypot(w, z)) / RAD,
  };
}

export function screenNormalVertical([, x, y]) {
  return Math.abs(1 - 2 * (x * x + y * y));
}

// Valores positivos del simulador conservan el sentido del gesto, también en diagonales grandes.
export function simulatedAngles({ alpha, beta, gamma }, upright = false) {
  const radius = Math.hypot(beta, gamma);
  const half = radius * RAD / 2;
  const scale = radius === 0 ? 0 : Math.sin(half) / radius;
  const rotation = multiply([Math.cos(half), -beta * scale, gamma * scale, 0], worldYaw(alpha));
  return deviceAngles(upright ? multiply(rotation, UPRIGHT) : rotation);
}

export function simulatorControls(angles, upright = false) {
  if (!angles) return { alpha: 0, beta: 0, gamma: 0 };
  const pose = relativePose(deviceRotation(angles), upright ? UPRIGHT : IDENTITY, HORIZONTAL_RIGHT);
  return { alpha: (Math.round(pose.heading) + 360) % 360, beta: Math.round(pose.forward), gamma: Math.round(pose.right) };
}
