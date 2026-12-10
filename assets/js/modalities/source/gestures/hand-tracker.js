import { CONFIG } from './config.js';

const vendor = new URL('../../../../../vendor/mediapipe/', import.meta.url);
export async function loadDetector() {
  const { FilesetResolver, HandLandmarker } = await import(new URL('vision_bundle.mjs', vendor).href);
  const files = await FilesetResolver.forVisionTasks(new URL('wasm', vendor).href);
  return HandLandmarker.createFromOptions(files, {
    baseOptions: {
      modelAssetPath: new URL('../../../../vendor/mediapipe/hand_landmarker.task', import.meta.url).href,
      delegate: 'CPU',
    },
    runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: 0.55,
    minHandPresenceConfidence: 0.55, minTrackingConfidence: 0.55,
  });
}

export class HandTracker {
  constructor({ video, onFrame, onError, load = loadDetector, fps = CONFIG.maxFps }) {
    Object.assign(this, { video, onFrame, onError, load, fps });
    this.generation = 0;
  }

  async start() {
    this.stop();
    const generation = this.generation;
    let detector;
    try { detector = await this.load(); }
    catch (error) { if (generation === this.generation) throw error; return false; }
    if (generation !== this.generation) { detector.close(); return false; }
    this.detector = detector;
    let previous = -1, previousTime = -Infinity, lastOutput = performance.now();
    const frame = now => {
      if (generation !== this.generation) return;
      try {
        if (this.video.readyState >= 2 && this.video.currentTime !== previous && now - previousTime >= 1000 / this.fps) {
          previous = this.video.currentTime;
          previousTime = lastOutput = now;
          const sampledAt = performance.now();
          const result = detector.detectForVideo(this.video, now);
          const completedAt = performance.now();
          const hands = result.landmarks.map((landmarks, i) => {
            const label = (result.handedness ?? result.handednesses)?.[i]?.[0];
            return { landmarks, world: result.worldLandmarks?.[i],
              label: label?.categoryName ?? label?.displayName, score: label?.score };
          });
          this.onFrame(hands, this.video.videoWidth / this.video.videoHeight, now, undefined, { sampledAt, completedAt });
        } else if (now - lastOutput >= 70) {
          this.onFrame([], this.video.videoWidth / this.video.videoHeight, now, lastOutput);
        }
      } catch (error) {
        if (generation === this.generation) this.onError(error);
        return;
      }
      if (generation === this.generation) this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
    return true;
  }

  stop() {
    this.generation++;
    if (this.raf !== undefined) cancelAnimationFrame(this.raf);
    this.raf = undefined;
    this.detector?.close();
    this.detector = null;
  }
}
