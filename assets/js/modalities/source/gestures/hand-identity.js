import { CONFIG } from './config.js';

const opposite = { Left: 'Right', Right: 'Left' };
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

export class HandIdentity {
  constructor() {
    this.reset();
  }

  reset(sourceMirrored = false) {
    this.sourceMirrored = sourceMirrored;
    this.tracks = {};
  }

  resolve(hands, now) {
    const detections = hands.map(hand => {
      const wrist = hand.landmarks?.[0];
      const reliable = Object.hasOwn(opposite, hand.label) && Number.isFinite(hand.score) &&
        hand.score >= CONFIG.handednessScore && Number.isFinite(wrist?.x) && Number.isFinite(wrist?.y);
      // MediaPipe Tasks reports the subject's side for an unmirrored input frame.
      const side = reliable ? (this.sourceMirrored ? opposite[hand.label] : hand.label) : null;
      return { hand, side };
    });
    const left = detections.filter(({ side }) => side === 'Left');
    const right = detections.filter(({ side }) => side === 'Right');
    if (left.length > 1) for (const detection of left) detection.side = null;
    if (right.length > 1) for (const detection of right) detection.side = null;

    const recent = side => {
      const track = this.tracks[side];
      return track && now - track.at <= CONFIG.lossMs ? track : null;
    };
    const oldLeft = recent('Left'), oldRight = recent('Right');
    const leftWrist = left[0]?.hand.landmarks[0], rightWrist = right[0]?.hand.landmarks[0];
    // Wrist proximity can veto an abrupt swap. It never assigns a hand's side.
    if (oldLeft && oldRight && left.length <= 1 && right.length <= 1) {
      const direct = (leftWrist ? distance(leftWrist, oldLeft.wrist) : 0) +
        (rightWrist ? distance(rightWrist, oldRight.wrist) : 0);
      const swapped = (leftWrist ? distance(leftWrist, oldRight.wrist) : 0) +
        (rightWrist ? distance(rightWrist, oldLeft.wrist) : 0);
      if (swapped < .12 && direct - swapped > .14) {
        // Keep the last trusted positions while the incompatible detections persist.
        oldLeft.at = oldRight.at = now;
        for (const detection of detections) detection.side = null;
      }
    }
    const ambiguous = detections.some(({ side }) => !side);
    if (!ambiguous) {
      for (const { hand, side } of detections) this.tracks[side] = { wrist: hand.landmarks[0], at: now };
    }
    return { detections, ambiguous };
  }
}
