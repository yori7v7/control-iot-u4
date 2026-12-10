import { CONFIG, SHAKE_SYNC } from './config.js';
import { validAngles } from './orientation-engine.js';

export function screenReference(platform) {
  const type = platform.screen?.orientation?.type;
  if (type) return type.startsWith('portrait') ? type : null;
  if (typeof platform.orientation === 'number') {
    const angle = Math.abs(platform.orientation) % 360;
    return angle === 0 ? 'portrait-primary' : angle === 180 ? 'portrait-secondary' : null;
  }
  return platform.matchMedia?.('(orientation: portrait)').matches ? 'portrait' : null;
}

export const portraitScreen = platform => screenReference(platform) !== null;

const finite = value => Number.isFinite(value) ? value : null;

function vector(source) {
  return { x: finite(source?.x), y: finite(source?.y), z: finite(source?.z) };
}

export function readMotion(event) {
  const linear = vector(event.acceleration);
  const withGravity = vector(event.accelerationIncludingGravity);
  const acceleration = Object.values(linear).every(Number.isFinite) ? linear
    : Object.values(withGravity).some(Number.isFinite) ? withGravity : linear;
  const angularRate = Object.fromEntries(['alpha', 'beta', 'gamma']
    .map(axis => [axis, finite(event.rotationRate?.[axis])]));
  const kind = acceleration === withGravity ? 'with-gravity'
    : Object.values(linear).some(Number.isFinite) ? 'linear' : 'unavailable';
  return { acceleration, angularRate, kind };
}

function requestPermission(api) {
  try {
    if (!api) return Promise.resolve('unavailable');
    return Promise.resolve(typeof api.requestPermission === 'function' ? api.requestPermission() : 'granted')
      .catch(() => 'error');
  } catch {
    return Promise.resolve('error');
  }
}

export class SensorManager {
  constructor({ platform = window, clock = () => platform.performance.now(),
    onOrientation, onLateOrientation, onMotion, canReorderMotion, onStatus, onFault, config = CONFIG }) {
    Object.assign(this, { platform, clock, onOrientation, onLateOrientation, onMotion, canReorderMotion, onStatus, onFault, config });
    this.generation = 0;
    this.state = 'off';
  }

  status(state, description) {
    this.state = state;
    this.onStatus(state, description);
  }

  activationIssue() {
    const platform = this.platform;
    if (!platform.isSecureContext) return 'Los sensores requieren un contexto seguro. Puedes usar el simulador.';
    if (!platform.DeviceOrientationEvent) return 'Este navegador no ofrece sensores de orientación. Puedes usar el simulador.';
    if (!portraitScreen(platform)) return 'Los sensores físicos requieren pantalla vertical. En horizontal puedes usar el simulador.';
    return null;
  }

  async activate() {
    if (this.state !== 'off') return;
    const issue = this.activationIssue();
    if (issue) {
      this.status('off', issue);
      return;
    }
    const platform = this.platform;
    const generation = ++this.generation;
    const listeners = new AbortController();
    this.listeners = listeners;
    this.permissionDeadline = this.clock() + this.config.sensorPermissionTimeoutMs;
    this.motionAccess = 'pending';
    this.motionWaiting = false;
    this.hasSample = false;
    this.reportedInvalid = false;
    this.resumeAfter = -Infinity;
    this.absolute = null;
    const cancelled = new Promise(resolve => listeners.signal.addEventListener('abort', resolve, { once: true }));
    // Invocar ambos métodos durante el mismo gesto del usuario, antes del primer await.
    const orientationAccess = requestPermission(platform.DeviceOrientationEvent);
    void requestPermission(platform.DeviceMotionEvent).then(access => {
      if (generation !== this.generation || this.motionAccess !== 'pending') return;
      this.motionAccess = access;
      if (this.state !== 'pending') this.enableMotion();
    });
    this.status('pending', 'Solicitando acceso a los sensores.');
    const orientation = await Promise.race([orientationAccess, cancelled]);
    if (generation !== this.generation) return;
    if (orientation !== 'granted') {
      this.deactivate('Permiso de orientación denegado o no disponible. Puedes usar el simulador.');
      return;
    }
    try {
      this.initialDeadline = this.clock() + this.config.sensorInitialTimeoutMs;
      this.lastMotion = -Infinity;
      platform.addEventListener('deviceorientation', this.receiveOrientation, { signal: listeners.signal });
      this.status('waiting', 'Esperando la primera lectura válida de orientación.');
      this.enableMotion();
      this.syncScreen(this.clock());
    } catch {
      this.deactivate('No se pudieron iniciar los sensores. Puedes volver a intentar o usar el simulador.');
    }
  }

  syncScreen(now, changed = false) {
    if (!this.listeners || this.state === 'pending') return false;
    if (!portraitScreen(this.platform)) {
      if (this.state !== 'paused') this.status('paused', 'Regresa a vertical para recuperar los sensores.');
      return false;
    }
    if (this.state === 'paused' || (changed && this.state !== 'resuming')) {
      this.resumeAfter = now;
      this.status('resuming', 'Esperando lecturas recientes en vertical.');
    }
    return true;
  }

  enableMotion() {
    if (this.motionAccess === 'pending') return;
    if (this.motionAccess === 'granted') {
      try {
        this.platform.addEventListener('devicemotion', this.receiveMotion, { signal: this.listeners.signal });
        this.motionWaiting = true;
        this.motionDeadline = this.clock() + this.config.sensorInitialTimeoutMs;
        return;
      } catch {
        this.motionAccess = 'error';
      }
    }
    this.onMotion(null, 'Aceleración sin permiso o no disponible.');
  }

  timestamp(event, now) {
    const stamp = event.timeStamp;
    if (!Number.isFinite(stamp)) return null;
    const at = stamp > 1e12 ? stamp - this.platform.performance.timeOrigin : stamp;
    return at >= 0 && at <= now && now - at <= this.config.sampleMaxAgeMs ? at : null;
  }

  receiveOrientation = event => {
    try {
      this.handleOrientation(event);
    } catch {
      this.deactivate('No se pudo leer la orientación. Puedes reactivar los sensores o usar el simulador.');
    }
  };

  handleOrientation(event) {
    const now = this.clock();
    if (!this.syncScreen(now)) return;
    const at = this.timestamp(event, now);
    const sample = { alpha: event.alpha, beta: event.beta, gamma: event.gamma, at };
    const absolute = typeof event.absolute === 'boolean' ? event.absolute : null;
    if (this.state === 'active' && at !== null && at >= this.resumeAfter && at < this.lastOrientation &&
      this.lastOrientation - at <= SHAKE_SYNC.waitMs && now - at <= this.config.shakeMaxSkewMs &&
      absolute === this.absolute && validAngles(sample) && this.onLateOrientation?.(sample, now)) return;
    if (at === null || at < this.resumeAfter || !validAngles(sample) || (this.hasSample && at <= this.lastOrientation)) {
      if (this.state === 'resuming') return;
      if (!this.reportedInvalid) {
        this.reportedInvalid = true;
        if (!this.hasSample) {
          this.status('waiting', 'El dispositivo aún no entrega orientación válida. Puedes cancelar o usar el simulador.');
        } else {
          this.status('invalid', 'Muestra de orientación inválida o atrasada.');
          this.onFault('Orientación inválida o atrasada.');
        }
      }
      return;
    }
    this.lastOrientation = at;
    this.hasSample = true;
    this.absolute = absolute;
    this.reportedInvalid = false;
    if (this.state !== 'active') this.status('active', 'Orientación recibida del dispositivo.');
    this.onOrientation(sample, now);
  }

  receiveMotion = event => {
    const now = this.clock();
    if (!this.syncScreen(now) || this.state === 'resuming') return;
    try {
      const at = this.timestamp(event, now);
      const reordered = at !== null && at < this.lastMotion && this.lastMotion - at <= SHAKE_SYNC.waitMs &&
        now - at <= this.config.shakeMaxSkewMs && this.canReorderMotion?.(at);
      if (at === null || at < this.resumeAfter || (at <= this.lastMotion && !reordered)) {
        this.onMotion(null, 'Muestra de aceleración atrasada.');
        return;
      }
      this.lastMotion = Math.max(this.lastMotion, at);
      this.motionWaiting = true;
      this.motionDeadline = this.lastMotion + this.config.sampleMaxAgeMs;
      this.onMotion(readMotion(event), undefined, at, now);
    } catch {
      this.platform.removeEventListener('devicemotion', this.receiveMotion);
      this.motionWaiting = false;
      this.onMotion(null, 'No se pudo leer la aceleración.');
    }
  };

  check(now = this.clock()) {
    if (!this.listeners) return;
    if (this.state === 'pending' && now >= this.permissionDeadline) {
      this.deactivate('El permiso de sensores no respondió. Puedes volver a intentar o usar el simulador.');
      return;
    }
    if (!this.syncScreen(now) || this.state === 'resuming') return;
    if (!this.hasSample && this.state === 'waiting' && now >= this.initialDeadline) {
      this.deactivate('No se recibieron muestras válidas de orientación. Puedes usar los controles del simulador.');
      return;
    }
    if (this.motionAccess === 'pending' && now >= this.permissionDeadline) {
      this.motionAccess = 'timeout';
      this.enableMotion();
    }
    if (this.hasSample && this.state !== 'stale' && now - this.lastOrientation > this.config.sampleMaxAgeMs) {
      this.status('stale', 'Sin muestras recientes de orientación.');
      this.onFault('Orientación sin muestras recientes.');
    }
    if (this.motionWaiting && now > this.motionDeadline) {
      this.motionWaiting = false;
      this.onMotion(null, 'Sin muestras recientes de aceleración.');
    }
  }

  deactivate(reason = 'Sensores desactivados.') {
    this.generation++;
    this.listeners?.abort();
    this.listeners = null;
    this.platform.removeEventListener('deviceorientation', this.receiveOrientation);
    this.platform.removeEventListener('devicemotion', this.receiveMotion);
    this.hasSample = false;
    this.status('off', reason);
    this.onMotion(null);
    this.onFault(reason);
  }
}
