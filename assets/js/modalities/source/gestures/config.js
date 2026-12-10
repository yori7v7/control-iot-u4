export const API_BASE = 'https://100-30-4-62.nip.io';
export const PAGES_ORIGIN = 'https://yori7v7.github.io';
export const TEST_VEHICLE = 1;

export const CONFIG = Object.freeze({
  stableMs: 250,
  armingMs: 5000,
  armingConfirmMs: 2000,
  armingFrameAgeMs: 100,
  ambiguityPauseMs: 10000,
  resumeFistsMs: 1000,
  lossMs: 200,
  ambiguityMs: 200,
  stopDebounceMs: 350,
  hysteresis: 5,
  pinch: 0.22,
  pinchImage: 0.25,
  openTipGap: 0.30,
  openImageGap: 0.26,
  projection: 0.24,
  projectionFraction: 0.42,
  extensionAngle: 137,
  flexionAngle: 115,
  extensionRatio: 0.86,
  flexionRatio: 0.78,
  thumb: Object.freeze({ extensionAngle: 125, extensionRatio: 0.80, outwardReach: 0.14,
    acrossReach: 0.10, nearFingers: 0.50, tuckedReach: 0.20, nearBase: 0.70,
    besideReach: 0.34, besideBase: 0.76, besideIndex: 0.60, besideSpan: 0.70 }),
  lSpread: Object.freeze([38, 142]),
  lightsHoldMs: 90,
  lightsSpreadHold: Object.freeze([34, 146]),
  vSpread: Object.freeze([11, 85]),
  openSpread: 24,
  debounceCalibrationMs: 350,
  handednessScore: 0.65,
  diagnosticDelayMs: 3000,
  diagnosticWindowMs: 2000,
  maxFps: 30,
  dispatchPollMs: 3000,
  dispatchFreshMs: 8000,
  requestMs: 5000,
  healthRequestMs: 25000,
  authRequestMs: 25000,
  healthPollMs: 12000,
  socketAttempts: 5,
  logLimit: 50,
});

export const DIRECTIONS = Object.freeze([
  [1, 'AVANZAR', '↑'], [9, 'AVANZAR_DERECHA', '↗'],
  [8, 'DERECHA', '→'], [10, 'RETROCEDER_DERECHA', '↘'],
  [2, 'RETROCEDER', '↓'], [6, 'RETROCEDER_IZQUIERDA', '↙'],
  [4, 'IZQUIERDA', '←'], [5, 'AVANZAR_IZQUIERDA', '↖'],
].map(Object.freeze));

export const COMMANDS = Object.freeze(Object.fromEntries([
  ...DIRECTIONS.map(([code, name]) => [code, name]),
  [0, 'DETENER'], [16, 'LUCES'], [32, 'VELOCIDAD'], [64, 'DEMO_ORIGINAL'], [128, 'CLAXON'],
]));
