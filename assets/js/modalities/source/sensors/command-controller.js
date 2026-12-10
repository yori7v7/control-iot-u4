import { COMMANDS, CONFIG, LOCAL_CODES, STOP, TURN_COMMANDS } from './config.js';

export function arbitrate({ orientation, manual, shake }) {
  if (manual === STOP || shake === STOP) return { kind: 'stop', code: STOP };
  if (!orientation || orientation.kind === 'invalid') return { kind: 'invalid', code: null };
  if (orientation.kind === 'conflict') return { kind: 'conflict', code: STOP };
  if (orientation.code === null) return { kind: orientation.kind, code: null };
  const codes = [orientation.code === STOP ? null : orientation.code, manual, shake]
    .filter(code => code != null);
  if (codes.length > 1) return { kind: 'conflict', code: STOP };
  if (!codes.length) return { kind: 'neutral', code: STOP };
  return { kind: orientation.kind === 'turn' && manual == null && shake == null ? 'turn' : 'candidate', code: codes[0] };
}

export class CommandController {
  constructor({ adapter, config = CONFIG, available = LOCAL_CODES, onState = () => {} }) {
    this.adapter = adapter;
    this.config = config;
    this.onState = onState;
    this.available = new Set(available);
    this.state = 'DESARMADO';
    this.held = false;
    this.active = null;
    this.turnPulseUntil = null;
    this.lastCode = null;
    this.discreteLatched = false;
    this.pending = null;
  }

  setState(state) {
    if (state === this.state) return;
    this.state = state;
    this.onState(state);
  }

  start(intent, now) {
    if (this.held || intent?.kind !== 'neutral' || !Number.isFinite(now) || !this.available.has(STOP)) return false;
    this.held = true;
    this.pending = null;
    this.discreteLatched = false;
    this.lastUpdate = now;
    this.setState('ARMADO');
    return true;
  }

  emit(code, now, reason) {
    if (this.lastCode === code || !this.available.has(code)) return;
    this.lastCode = code;
    this.adapter.send(COMMANDS[code], { now, reason });
  }

  stop(now, reason, { force = false, error = false } = {}) {
    const active = this.active !== null;
    this.held = false;
    this.active = null;
    this.turnPulseUntil = null;
    this.pending = null;
    this.discreteLatched = false;
    this.setState(error ? 'ERROR' : 'DESARMADO');
    if (active || force) this.emit(STOP, now, reason);
  }

  update(intent, now) {
    if (!this.held || !Number.isFinite(now)) return;
    if (now < this.lastUpdate || now - this.lastUpdate > this.config.sampleMaxGapMs) {
      this.stop(now, 'Entrada atrasada.', { error: true });
      return;
    }
    this.lastUpdate = now;
    if (intent.kind === 'conflict' || intent.kind === 'stop') {
      this.stop(now, intent.kind === 'conflict' ? 'Conflicto entre entradas.' : 'Parada prioritaria.',
        { force: true });
      return;
    }
    if (this.turnPulseUntil !== null) {
      if (intent.kind === 'invalid') {
        this.stop(now, 'Entrada no disponible.', { error: true });
        return;
      }
      if (now < this.turnPulseUntil) return;
      this.turnPulseUntil = null;
      this.emit(STOP, now, 'Fin del pulso de claxon.');
      this.active = null;
      this.setState('ARMADO');
    }
    if (intent.kind === 'neutral' || intent.kind === 'suspended') {
      if (this.active !== null) this.emit(STOP, now, intent.kind === 'neutral' ? 'Posición neutral.'
        : intent.reason ?? 'Orientación suspendida por sacudida.');
      this.active = null;
      this.pending = null;
      if (intent.kind === 'neutral') this.discreteLatched = false;
      this.setState('ARMADO');
      return;
    }
    const command = COMMANDS[intent.code];
    if (!['candidate', 'shake', 'turn'].includes(intent.kind) || !command || command.kind === 'stop' ||
      !this.available.has(command.code) || command.requires.some(code => !this.available.has(code))) {
      this.stop(now, 'Entrada o capacidad no disponible.', { error: true });
      return;
    }
    if (this.discreteLatched || this.active === command.code) {
      this.pending = null;
      return;
    }
    if (intent.kind === 'turn' && this.active !== null && COMMANDS[this.active].kind === 'direction') {
      this.emit(STOP, now, 'Fin del desplazamiento antes del giro.');
      this.active = null;
      this.pending = null;
      this.setState('ARMADO');
    } else if (command.kind === 'discrete' && this.active !== null) {
      this.stop(now, 'Vuelve a neutral antes de activar una función.', { force: true });
      return;
    }
    if (intent.kind !== 'shake') {
      if (this.pending?.code !== command.code) this.pending = { code: command.code, since: now };
      if (now - this.pending.since < this.config.stabilityMs) return;
    }
    this.pending = null;
    this.active = command.code;
    this.discreteLatched = command.kind === 'discrete';
    this.setState('LOCAL');
    const turnHorn = intent.kind === 'turn' && command.code === TURN_COMMANDS.right;
    if (turnHorn) this.turnPulseUntil = now + this.config.pulseMs;
    const reason = turnHorn ? 'Giro de volante a la derecha.'
      : intent.kind === 'shake' ? 'Sacudida descendente reconocida.' : 'Transición local.';
    this.emit(command.code, now, reason);
  }
}

export function localAdapter(onCommand) {
  return Object.freeze({ send: (command, metadata) => onCommand(command, metadata) });
}
