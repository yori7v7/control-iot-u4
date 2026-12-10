import { CONFIG, STOP, TILT_COMMANDS, TURN_COMMANDS } from './config.js';
import { circularDifference, deviceAngles, deviceRotation, normalizeRotation,
  relativePose, rotationDot, screenNormalVertical, screenRight, screenTurn } from './rotation.js';

export { circularDifference } from './rotation.js';
export const validAngles = sample => Number.isFinite(sample?.alpha) && sample.alpha >= 0 && sample.alpha < 360 &&
  Number.isFinite(sample.beta) && Math.abs(sample.beta) <= 180 &&
  Number.isFinite(sample.gamma) && Math.abs(sample.gamma) <= 90;

export class OrientationEngine {
  constructor(config = CONFIG) {
    this.config = config;
    this.reset();
  }

  reset() {
    this.neutral = null;
    this.window = null;
    this.calibrating = false;
    this.lastAt = -Infinity;
    this.clearFilter();
  }

  clearFilter() {
    this.filtered = null;
    this.sector = null;
    this.wheelPhase = 'idle';
  }

  beginCalibration() {
    this.neutral = null;
    this.window = null;
    this.calibrating = true;
    this.clearFilter();
  }

  calibrate(rotation, at) {
    const window = this.window;
    const alignment = window ? rotationDot(rotation, window.anchor) : 0;
    if (!window || Math.abs(alignment) < Math.cos(this.config.neutralJitter * Math.PI / 360)) {
      this.window = { anchor: rotation, sum: [...rotation], at };
      return;
    }
    const sign = Math.sign(alignment);
    window.sum = window.sum.map((sum, i) => sum + rotation[i] * sign);
    if (at - window.at < this.config.stabilityMs) return;
    const neutralRotation = normalizeRotation(window.sum);
    const right = screenRight(neutralRotation);
    if (!right) {
      this.window = null;
      return;
    }
    this.neutralRotation = neutralRotation;
    this.right = right;
    this.wheelAvailable = screenNormalVertical(neutralRotation) <= this.config.wheelMaxVerticalNormal;
    this.neutral = Object.freeze(deviceAngles(neutralRotation));
    this.window = null;
    this.calibrating = false;
  }

  tiltCode({ forward, right }) {
    const { tiltEnter, tiltExit, sectorHysteresis } = this.config;
    const threshold = this.sector === null ? tiltEnter : tiltExit;
    if (Math.hypot(forward, right) + 1e-9 < threshold) {
      this.sector = null;
      return STOP;
    }
    const angle = Math.atan2(right, forward) * 180 / Math.PI;
    if (this.sector === null ||
      Math.abs(circularDifference(angle, this.sector * 45)) > 22.5 + sectorHysteresis) {
      this.sector = Math.round((angle + 360) / 45) % TILT_COMMANDS.length;
    }
    return TILT_COMMANDS[this.sector];
  }

  wheelIntent(wheel, pose, relative) {
    if (!this.wheelAvailable) return null;
    const { wheelTransition, wheelEnter, wheelExit, wheelMaxSwing, tiltExit } = this.config;
    const magnitude = Math.abs(wheel.angle);
    const aligned = wheel.swing <= wheelMaxSwing;
    const side = wheel.angle < 0 ? 'left' : 'right';
    if (this.wheelPhase === 'idle') {
      if (!aligned || magnitude < wheelTransition) return null;
      this.wheelPhase = 'approach';
    }
    if (magnitude < tiltExit && Math.hypot(pose.forward, pose.right) < tiltExit &&
      Math.hypot(relative.forward, relative.right) < tiltExit) {
      this.wheelPhase = 'idle';
      this.sector = null;
      return null;
    }
    if (this.wheelPhase === 'approach') {
      if (!aligned || magnitude < wheelTransition) this.wheelPhase = 'return';
      else if (magnitude + 1e-9 >= wheelEnter) this.wheelPhase = side;
    }
    if (this.wheelPhase === 'left' || this.wheelPhase === 'right') {
      if (aligned && side === this.wheelPhase && magnitude + 1e-9 >= wheelExit) {
        return { kind: 'turn', code: TURN_COMMANDS[side] };
      }
      this.wheelPhase = 'return';
    }
    return { kind: 'wheel-transition', code: null };
  }

  update(sample, now = sample?.at) {
    const { sampleMaxAgeMs, sampleMaxGapMs, filterWeight } = this.config;
    const at = sample?.at;
    if (!Number.isFinite(at) || !Number.isFinite(now) || now < at || now - at > sampleMaxAgeMs ||
      at <= this.lastAt || !validAngles(sample)) {
      this.window = null;
      this.clearFilter();
      return { kind: 'invalid', code: null };
    }
    if (this.lastAt !== -Infinity && at - this.lastAt > sampleMaxGapMs) {
      this.window = null;
      this.clearFilter();
    }
    this.lastAt = at;
    const rotation = deviceRotation(sample);
    if (this.calibrating) this.calibrate(rotation, at);
    if (!this.neutral) return { kind: this.calibrating ? 'calibrating' : 'uncalibrated', code: null };

    const pose = relativePose(rotation, this.neutralRotation, this.right);
    if (!pose) {
      this.clearFilter();
      return { kind: 'conflict', code: STOP };
    }
    const relative = { ...pose };
    if (this.filtered) {
      relative.heading = circularDifference(
        this.filtered.heading + circularDifference(relative.heading, this.filtered.heading) * filterWeight, 0);
      for (const axis of ['forward', 'right']) {
        relative[axis] = this.filtered[axis] + (relative[axis] - this.filtered[axis]) * filterWeight;
      }
    }
    this.filtered = relative;
    const wheel = screenTurn(rotation, this.neutralRotation);
    const wheelIntent = this.wheelIntent(wheel, pose, relative);
    if (wheelIntent) return { ...wheelIntent, relative, pose, wheel };
    const tilt = this.tiltCode(relative);
    return { kind: tilt === STOP ? 'neutral' : 'tilt', code: tilt, relative, pose, wheel };
  }
}
