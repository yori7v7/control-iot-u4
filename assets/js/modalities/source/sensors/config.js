export const CONFIG = Object.freeze({
  tiltEnter: 10, tiltExit: 7, sectorHysteresis: 6,
  wheelTransition: 50, wheelEnter: 70, wheelExit: 55, wheelMaxSwing: 30, wheelMaxVerticalNormal: 0.7,
  stabilityMs: 250, neutralJitter: 3, filterWeight: 0.4,
  visualTimeMs: 95, visualGain: 0.5, visualTiltLimit: 22, visualTurnLimit: 20,
  sampleMaxAgeMs: 500, sampleMaxGapMs: 500, updateMs: 50,
  sensorInitialTimeoutMs: 2200, sensorPermissionTimeoutMs: 12000,
  shakeMinMs: 100, shakeMaxMs: 300, shakeCooldownMs: 800,
  shakeMaxAcceleration: 45, shakeMaxSkewMs: 120, shakeMaxGapMs: 100,
  shakeGravity: 9.80665, shakeGravityTolerance: 1.5,
  pulseMs: 500, logLimit: 40,
});

export const STOP = 0;
export const DEMO = 64;
export const SHAKE_COMMANDS = Object.freeze({ down: 128 });
export const SHAKE_SYNC = Object.freeze({ waitMs: 36, immediateAgeMs: 24, interpolationSpanMs: 60,
  historyMs: 276, historyLimit: 48, queueLimit: 16 });
export const SHAKE_PROFILES = Object.freeze({
  standard: Object.freeze({ label: 'Estándar', impulse: 5, brake: 3, maxTilt: 12, maxLateral: 3.5,
    quiet: 1.5, restMs: 150, support: 1, supportMs: 0 }),
  high: Object.freeze({ label: 'Alta', impulse: 2.5, brake: 1.5, maxTilt: 20, maxLateral: 5,
    quiet: 1.5, restMs: 150, support: 0.75, supportMs: 16, settleLimit: 1 }),
  'very-high': Object.freeze({ label: 'Muy alta', impulse: 1.5, brake: 0.8, maxTilt: 10, maxLateral: 2.5,
    quiet: 0.55, restMs: 250, support: 0.75, supportMs: 16, settleLimit: 0.55 }),
});
export const TURN_COMMANDS = Object.freeze({ left: 16, right: 128 });
// Sectores de 45° en sentido horario desde delante.
export const TILT_COMMANDS = Object.freeze([1, 9, 8, 10, 2, 6, 4, 5]);

export const COMMANDS = Object.freeze(Object.fromEntries([
  [0, 'DETENER', 'Detener', 'stop'], [1, 'AVANZAR', 'Avanzar', 'direction', '↑'],
  [2, 'RETROCEDER', 'Retroceder', 'direction', '↓'],
  [4, 'IZQUIERDA', 'Izquierda', 'direction', '←'],
  [5, 'AVANZAR_IZQUIERDA', 'Avanzar a la izquierda', 'direction', '↖', [1, 4]],
  [6, 'RETROCEDER_IZQUIERDA', 'Retroceder a la izquierda', 'direction', '↙', [2, 4]],
  [8, 'DERECHA', 'Derecha', 'direction', '→'],
  [9, 'AVANZAR_DERECHA', 'Avanzar a la derecha', 'direction', '↗', [1, 8]],
  [10, 'RETROCEDER_DERECHA', 'Retroceder a la derecha', 'direction', '↘', [2, 8]],
  [16, 'LUCES', 'Luces', 'discrete'], [32, 'VELOCIDAD', 'Velocidad', 'discrete'],
  [DEMO, 'DEMO_ORIGINAL', 'Demo original', 'discrete'], [128, 'CLAXON', 'Claxon', 'discrete'],
].map(([code, name, label, kind, arrow, requires = []]) =>
  [code, Object.freeze({ code, name, label, kind, arrow, requires: Object.freeze(requires) })])));

export const LOCAL_CODES = Object.freeze(Object.values(COMMANDS).map(command => command.code));
