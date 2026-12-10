import { COMMANDS, CONFIG } from './config.js';
import { FistEvidence } from './arming-window.js';

const invalidReasons = { lost: 'Pérdida de seguimiento.', ambiguous: 'Gesto ambiguo.',
  conflict: 'Conflicto entre manos.', stalled: 'Cámara sin fotogramas nuevos.' };

function transportFailure(code, error) {
  const command = COMMANDS[code].replaceAll('_', ' ');
  if (error.kind === 'timeout') return 'Timeout HTTP al enviar ' + command + '.';
  if (error.kind === 'network') return 'Error de comunicación al enviar ' + command + '.';
  if (error.kind === 'format') return 'Respuesta incompatible al enviar ' + command + '.';
  if (error.status) return 'Error HTTP ' + error.status + ' al enviar ' + command + '.';
  return 'Error al enviar ' + command + '.';
}

export class CommandController {
  constructor({ adapter, onChange = () => {}, onNotice = () => {}, config = CONFIG, clock = () => performance.now() }) {
    Object.assign(this, { adapter, onChange, onNotice, config, clock });
    this.state = 'DESARMADO';
    this.generation = 0;
    this.candidate = null;
    this.stable = null;
    this.remote = false;
    this.pause = null;
    this.disarmReason = '';
    this.resetGestures();
  }

  resetGestures() {
    this.candidate = this.stable = this.issueKey = this.invalidSince = this.invalidKind = null;
    this.blocked = this.neutralSince = null;
    this.auxiliaryReady = true;
    this.fists = false;
    this.stallSince = null;
    this.recoverableAmbiguity = false;
  }

  start() {
    if (this.remote || this.pause) return false;
    this.resetGestures();
    this.state = 'LOCAL';
    this.emit();
    return true;
  }

  arm({ fistsAlreadyObserved = false } = {}) {
    if (this.state === 'DESARMADO' || this.remote || this.pause || this.flight || this.stopPending ||
        !this.adapter.eligible()) return false;
    this.enterRemote(fistsAlreadyObserved);
    return true;
  }

  enterRemote(fistsAlreadyObserved) {
    this.resetGestures();
    this.disarmReason = '';
    // Los puños que confirmaron el armado son la postura neutral en curso.
    if (fistsAlreadyObserved) {
      this.fists = true;
      this.stable = 0;
    }
    this.remote = true;
    this.state = 'ARMADO';
    this.emit();
  }

  emit() {
    const now = this.clock();
    const pause = this.pause && {
      awaitingStop: !this.pause.evidence, remainingMs: Math.max(0,this.pause.until-now),
      elapsedMs: this.pause.evidence?.elapsed(now) ?? 0,
    };
    this.onChange({ state: this.state, remote: this.remote, pause, candidate: this.candidate?.code ?? null,
      stable: this.stable, busy: !!(this.flight || this.stopPending), disarmReason: this.disarmReason });
  }

  gestureStatus() {
    return {
      candidate: this.candidate?.code ?? null,
      stable: this.stable,
      elapsedMs: this.candidate?.elapsedMs ?? 0,
    };
  }

  fail(reason) {
    if (this.pause) { this.endPause(reason); return true; }
    if (!this.remote) return false;
    this.halt(reason, 'ERROR');
    return true;
  }

  disable(reason = 'Envío deshabilitado manualmente.') {
    if (this.pause) this.endPause(reason,'LOCAL');
    else if (this.remote) this.halt(reason, 'LOCAL');
  }

  close(reason = 'Cámara cerrada.', error = false) {
    const state = error ? 'ERROR' : 'DESARMADO';
    if (this.pause) this.endPause(reason,state);
    else if (this.remote) this.halt(reason, state);
    else {
      this.state = state;
      this.resetGestures();
      this.emit();
    }
  }

  stop(reason = 'DETENER manual.') {
    if (this.pause) {
      this.endPause('DETENER manual durante la pausa.','LOCAL');
      this.requestStop(reason,true);
      return;
    }
    if (this.state === 'DESARMADO') {
      this.onNotice({ phase: 'local', code: 0, message: 'DETENER local. Cámara inactiva.' });
      return;
    }
    this.latchTransition();
    if (this.remote && this.lastStopAt !== undefined &&
        performance.now() - this.lastStopAt < this.config.stopDebounceMs) {
      this.emit();
      return;
    }
    this.requestStop(reason);
  }

  latchTransition() {
    this.blocked = this.candidate?.key ?? this.issueKey ?? this.blocked;
    this.candidate = null;
    this.stable = 0;
  }

  halt(reason, state) {
    this.latchTransition();
    this.disarmReason = reason;
    this.remote = false;
    this.state = state;
    this.requestStop(reason, true);
    this.emit();
  }

  beginPause() {
    this.resetGestures();
    this.stable = 0;
    this.remote = false;
    this.state = 'PAUSADO';
    this.pause = { until:this.clock()+this.config.ambiguityPauseMs, generation:this.generation+1,
      httpAccepted:false, evidence:null, missingSince:null };
    this.pauseTimer = setTimeout(() => this.tickPause(),this.config.ambiguityPauseMs);
    this.requestStop('Control en pausa por gesto ambiguo.',true);
  }

  clearPause() {
    clearTimeout(this.pauseTimer);
    this.pause = null;
  }

  endPause(reason,state='ERROR') {
    this.clearPause();
    this.resetGestures();
    this.stable = 0;
    this.disarmReason = reason;
    this.state = state;
    this.emit();
  }

  checkPause(now) {
    if (!this.pause) return false;
    let reason = '';
    if (now >= this.pause.until) reason = 'Venció la pausa. Habilita el envío manualmente.';
    else if (!this.adapter.eligible()) reason = this.adapter.blockReason?.() || 'Se perdió una condición de habilitación.';
    else if (this.pause.missingSince !== null && now - this.pause.missingSince >= this.config.lossMs) {
      reason = invalidReasons.stalled;
    }
    if (reason) { this.endPause(reason); return false; }
    return true;
  }

  tickPause() {
    if (this.checkPause(this.clock())) this.emit();
  }

  observePauseStop(generation, status, final) {
    const now = this.clock();
    if (this.pause?.generation !== generation || !this.checkPause(now)) return;
    if (status === 'ambiguous' || (final && status !== 'compatible')) {
      this.endPause('DETENER carece de confirmación WSS suficiente.');
    } else if (final && this.pause.httpAccepted && !this.flight && !this.stopPending && !this.pause.evidence) {
      this.pause.evidence = new FistEvidence(now);
      this.emit();
    }
  }

  updatePaused(gesture, tracked, frame, stalled, now) {
    const at = this.clock();
    if (!this.checkPause(at)) return;
    if (stalled) {
      this.pause.missingSince ??= gesture.since ?? now;
      this.pause.evidence?.noteMissingFrame();
      this.tickPause();
      return;
    }
    if (!tracked || gesture.kind === 'lost' || gesture.kind === 'conflict') {
      this.endPause(invalidReasons[gesture.kind === 'conflict' ? 'conflict' : 'lost']);
      return;
    }
    if (at - frame.sampledAt >= this.config.lossMs) { this.endPause(invalidReasons.stalled); return; }
    this.pause.missingSince = null;
    const evidence = this.pause.evidence;
    evidence?.record(gesture.kind,frame);
    if (evidence && evidence.elapsed(at) >= this.config.resumeFistsMs && !this.flight && !this.stopPending) {
      this.clearPause();
      this.enterRemote(true);
      this.onNotice({phase:'resumed',code:0,message:'Control reanudado mediante ambos puños.'});
    } else this.emit();
  }

  stopForInvalid(now, tracked=false) {
    if (this.invalidSince === null) return false;
    const delay = this.invalidKind === 'lost' ? this.config.lossMs : this.config.ambiguityMs;
    if (now - this.invalidSince < delay) return false;
    const kind = this.stallSince !== null && !['lost','conflict'].includes(this.invalidKind)
      ? 'stalled' : this.invalidKind;
    const reason = invalidReasons[kind];
    if (this.remote && kind === 'ambiguous' && this.recoverableAmbiguity && tracked && !this.flight &&
        !this.stopPending && this.adapter.canStop()) {
      this.beginPause();
      return true;
    }
    this.candidate = null;
    const shouldStopLocally = this.stable !== 0 && (this.stable !== null || this.invalidKind === 'conflict');
    if (!this.fail(reason) && shouldStopLocally) this.stop(reason);
    return true;
  }

  update(gesture, now, { frame, stalled=false } = {}) {
    if (this.state === 'DESARMADO') return;
    const tracked = !!(gesture.bySide?.Left && gesture.bySide?.Right) && !!frame;
    if (this.pause) { this.updatePaused(gesture,tracked,frame,stalled,now); return; }
    const age = tracked ? this.clock() - frame.sampledAt : Infinity;
    const fresh = tracked && frame.completedAt >= frame.sampledAt &&
      age >= 0 && age <= this.config.armingFrameAgeMs;
    if (this.remote && !this.adapter.eligible()) {
      this.fail(this.adapter.blockReason?.() || 'Se perdió una condición de habilitación.');
      return;
    }
    if (this.remote && this.stallSince !== null && now - this.stallSince >= this.config.lossMs) {
      this.fail(invalidReasons.stalled);
      return;
    }
    if (stalled) this.stallSince ??= gesture.since ?? now;
    else {
      if (this.stallSince !== null && now - this.stallSince > this.config.armingFrameAgeMs) this.candidate = null;
      this.stallSince = null;
    }
    if (gesture.kind === 'stop') {
      if (this.remote && this.stopForInvalid(now,fresh)) return;
      this.invalidSince = this.invalidKind = null;
      if (!this.fists) {
        this.fists = true;
        this.stop('Ambos puños.');
      }
      this.observeNeutral(now);
      return;
    }
    const key = gesture.kind + '/' + gesture.code;
    const compatible = gesture.evidence === 'compatible';
    if (compatible || ['lost', 'ambiguous', 'conflict'].includes(gesture.kind)) {
      const awaitingFrame = stalled && now - this.stallSince <= this.config.armingFrameAgeMs;
      if (this.candidate && (awaitingFrame || (compatible && this.candidate.key === key))) {
        this.candidate.lastStrictAt = null;
      }
      else this.candidate = null;
      this.neutralSince = null;
      if (this.invalidSince === null) this.invalidSince = Math.min(now, gesture.since ?? now);
      const kind = stalled ? 'stalled' : gesture.kind === 'conflict' ? 'conflict' :
        (gesture.kind === 'lost' || (gesture.bySide && !tracked)) ? 'lost' : 'ambiguous';
      if (kind === 'lost' || (kind === 'conflict' && this.invalidKind !== 'lost') ||
          this.invalidKind === null || this.invalidKind === 'stalled') {
        this.invalidKind = kind;
      }
      if (!stalled) this.recoverableAmbiguity = this.invalidKind === 'ambiguous' && tracked;
      this.stopForInvalid(now,fresh);
      this.emit();
      return;
    }

    // Una lectura nueva no puede recuperar evidencia después del plazo de seguridad.
    const remoteBeforeRecovery = this.remote;
    if (this.stopForInvalid(now,fresh) && remoteBeforeRecovery) return;
    this.fists = false;
    this.invalidSince = this.invalidKind = null;
    if (gesture.leftNeutral) this.observeNeutral(now);
    else this.neutralSince = null;
    if (this.blocked && this.blocked !== key) this.blocked = null;
    if (this.candidate?.key !== key) {
      this.candidate = { key, code: gesture.code, elapsedMs: 0, lastStrictAt: now };
      this.emit();
    } else {
      if (this.candidate.lastStrictAt !== null) this.candidate.elapsedMs += now - this.candidate.lastStrictAt;
      this.candidate.lastStrictAt = now;
    }
    if (this.candidate.elapsedMs < this.config.stableMs || this.blocked === key ||
        this.issueKey === key || (gesture.kind === 'auxiliary' && !this.auxiliaryReady)) return;
    this.stable = gesture.code;
    this.issueKey = key;
    if (gesture.kind === 'auxiliary') this.auxiliaryReady = false;
    if (this.remote) this.requestOperation(gesture);
    else this.onNotice({ phase: 'local', code: gesture.code, message: 'Reconocido en modo local.' });
    this.emit();
  }

  observeNeutral(now) {
    this.neutralSince ??= now;
    if (now - this.neutralSince < this.config.stableMs) return;
    this.auxiliaryReady = true;
    if (this.fists) {
      this.issueKey = this.blocked = null;
    } else if (this.issueKey?.startsWith('auxiliary')) this.issueKey = null;
  }

  requestOperation(gesture) {
    const code = gesture.code;
    if (code === 64 || !this.adapter.resolve(code)) {
      this.onNotice({ phase: 'unavailable', code,
        message: COMMANDS[code] + ' reconocido. Comando no disponible en esta modalidad de prueba.' });
      if (this.motionPossible || this.flight) this.stop('Se retiró la intención de desplazamiento.');
      return;
    }
    if (gesture.kind === 'auxiliary' && this.motionPossible) {
      this.stop('Desplazamiento previo. Repite la función después de una transición neutral.');
      return;
    }
    if (this.flight || this.stopPending) {
      this.onNotice({ phase: 'ignored', code, message: 'Petición en curso. Repite con una nueva transición.' });
      return;
    }
    if (gesture.kind === 'direction') this.motionPossible = true;
    this.dispatch(code);
  }

  requestStop(reason, remote = this.remote) {
    if (this.stopPending || this.flight?.code === 0) return;
    if (!remote) {
      this.onNotice({ phase: 'local', code: 0, message: reason + ' DETENER local.' });
      this.emit();
      return;
    }
    this.generation++;
    this.stopPending = { reason };
    this.onNotice({ phase: 'stopRequested', code: 0, message: reason + ' DETENER solicitado.' });
    this.emit();
    this.flushStop();
  }

  flushStop() {
    if (this.flight || !this.stopPending) return;
    this.stopPending = null;
    if (!this.adapter.canStop() || !this.adapter.resolve(0)) {
      this.onNotice({ phase: 'stopUnavailable', code: 0, message: 'DETENER no pudo enviarse. Canal REST seguro sin verificar.' });
      this.motionPossible = false;
      if (this.pause) this.endPause('DETENER no pudo enviarse. Canal REST seguro sin verificar.');
      this.emit();
      return;
    }
    this.dispatch(0);
  }

  dispatch(code) {
    this.lastStopAt = code === 0 ? performance.now() : undefined;
    const flight = { code, generation: this.generation };
    this.flight = flight;
    if (this.remote) this.state = 'ENVIANDO';
    this.onNotice({ phase: 'sending', code, message: 'Enviando ' + COMMANDS[code] + '.' });
    this.emit();
    this.completing = this.complete(flight);
  }

  async settled() {
    while (this.flight && this.completing) await this.completing;
  }

  async complete(flight) {
    const { code, generation } = flight;
    try {
      const response = await this.adapter.send(code, () => this.generation === generation,generation);
      if (generation !== this.generation) return;
      if (code === 0) {
        this.motionPossible = false;
        if (this.pause?.generation === generation) this.pause.httpAccepted = true;
      }
      this.onNotice({ phase: 'accepted', code, response,
        message: code === 0 ? 'DETENER aceptado por HTTP. Recepción WSS por confirmar.' : 'Aceptado por HTTP.' });
    } catch (error) {
      if (generation !== this.generation) return;
      this.onNotice({ phase: code === 0 ? 'stopUnconfirmed' : 'error', code,
        message: code === 0 ? 'DETENER sin confirmación HTTP. ' + error.message : error.message });
      if (code !== 0 || this.pause) this.fail(transportFailure(code, error));
      else if (this.remote) {
        this.disarmReason = transportFailure(code, error);
        this.remote = false;
        this.state = 'ERROR';
      }
    } finally {
      this.flight = null;
      if (this.remote) this.state = 'ARMADO';
      this.flushStop();
      this.emit();
    }
  }
}
