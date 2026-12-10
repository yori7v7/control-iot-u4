import { CONFIG } from './config.js';

export class FistEvidence {
  constructor(startedAt) {
    this.startedAt = startedAt;
    this.lastSample = null;
    this.lastCompleted = null;
    this.waitingForFrame = false;
    this.firstFists = this.lastFists = null;
    this.lastIssue = '';
  }

  noteMissingFrame() {
    this.waitingForFrame = true;
  }

  record(kind, frame) {
    // Los avisos sin resultado nuevo no son una observación de la postura.
    if (!frame) return;
    const { sampledAt, completedAt } = frame;
    if (!Number.isFinite(sampledAt) || !Number.isFinite(completedAt) ||
        sampledAt < this.startedAt || sampledAt <= (this.lastSample ?? -Infinity) ||
        completedAt < sampledAt) return;
    this.lastSample = sampledAt;
    this.lastCompleted = completedAt;
    this.waitingForFrame = false;
    this.lastIssue = kind !== 'stop' ? 'La última postura no mostró ambos puños.' :
      completedAt - sampledAt > CONFIG.armingFrameAgeMs ? 'La inferencia entregó fotogramas demasiado antiguos.' : '';
    if (this.lastIssue) {
      this.firstFists = this.lastFists = null;
      return;
    }
    if (this.lastFists === null || sampledAt - this.lastFists > CONFIG.armingFrameAgeMs) {
      this.firstFists = sampledAt;
    }
    this.lastFists = sampledAt;
  }

  elapsed(now) {
    const fresh = !this.waitingForFrame && this.lastFists !== null &&
      now >= this.lastCompleted &&
      now - this.lastFists <= CONFIG.armingFrameAgeMs;
    return fresh ? this.lastFists - this.firstFists : 0;
  }

  failureReason(expiresAt) {
    if (this.waitingForFrame || this.lastCompleted === null ||
        expiresAt - this.lastCompleted > CONFIG.armingFrameAgeMs) {
      return 'La cámara no entregó fotogramas nuevos al finalizar.';
    }
    if (this.lastIssue) return this.lastIssue;
    if (expiresAt - this.lastSample > CONFIG.armingFrameAgeMs) {
      return 'El último fotograma era demasiado antiguo.';
    }
    return 'No se confirmaron ambos puños durante 250 ms seguidos.';
  }
}

export class ArmingWindow {
  constructor(startedAt) {
    this.deadline = startedAt + CONFIG.armingMs;
    this.expiresAt = this.deadline + CONFIG.armingConfirmMs;
    this.evidence = new FistEvidence(startedAt);
  }

  noteMissingFrame() { this.evidence.noteMissingFrame(); }

  record(kind, frame) {
    if (frame?.completedAt < this.expiresAt) this.evidence.record(kind, frame);
  }

  remaining(now) { return Math.max(0, this.deadline - now); }

  hasRecentFists(now) {
    return now >= this.deadline && now < this.expiresAt && this.evidence.elapsed(now) >= CONFIG.stableMs;
  }

  failureReason() { return this.evidence.failureReason(this.expiresAt); }
}
