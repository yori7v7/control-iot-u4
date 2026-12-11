export const TWIN_COMMANDS = Object.freeze({
  0: 'DETENER',
  1: 'AVANZAR',
  2: 'RETROCEDER',
  4: 'IZQUIERDA',
  8: 'DERECHA',
  5: 'AVANZAR_IZQUIERDA',
  9: 'AVANZAR_DERECHA',
  6: 'RETROCEDER_IZQUIERDA',
  10: 'RETROCEDER_DERECHA',
  16: 'LUCES',
  32: 'VELOCIDAD',
  64: 'DEMO_ORIGINAL',
  128: 'CLAXON',
});

export const TWIN_MOTION_LIMITS = Object.freeze({
  defaultDurationMs: 1000,
  minDurationMs: 100,
  maxDurationMs: 5000,
  extendedDurationMs: 10000,
  maxDeltaMs: 50,
  interruptGapMs: 250,
  travelRadiusMeters: 0.25,
  hornMs: 300,
});

// Direction and turn input in the driver's frame, independent of catalog IDs.
const directions = {
  1: [1, 0], 2: [-1, 0], 4: [0, 1], 8: [0, -1],
  5: [1, 1], 9: [1, -1], 6: [-1, 1], 10: [-1, -1],
};
export const isTwinDirection = code => Object.hasOwn(directions, code);
const neutral = [0, 0];
export const TWIN_ORIGINAL_PULSE_MS = 300;
export const TWIN_ORIGINAL_ESTIMATE_MS = 15000;
const liftCycleMs = TWIN_ORIGINAL_ESTIMATE_MS / 3;
const liftTravelMeters = 0.010;
const turnRadiusMeters = 0.085;
const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const limits = TWIN_MOTION_LIMITS;

function makeOrder(steps, now, kind = 'movimiento') {
  let until = now;
  const timeline = steps.map(([code, duration]) => ({ code, until: until += duration }));
  return { timeline, until, kind };
}

function velocities(code, fast) {
  const [drive, turn] = directions[code] ?? neutral;
  const linear = drive * (fast ? 0.065 : 0.035);
  const angular = turn * (drive === 0 ? (fast ? 1.30 : 0.95) : linear / turnRadiusMeters);
  return { linear, angular };
}

/**
 * Holds one bounded, local order and applies it to a neutral forklift Group.
 * A caller admits commands and drives advance() with one monotonic clock.
 */
export function createTwinMotion(model, {
  clock = () => performance.now(), maxDurationMs = TWIN_MOTION_LIMITS.maxDurationMs,
  travelRadiusMeters = TWIN_MOTION_LIMITS.travelRadiusMeters, maxHornMs = TWIN_MOTION_LIMITS.hornMs,
} = {}) {
  const origin = model.position.clone();
  const heading = model.rotation.y;
  const carriage = model.getObjectByName('fork-carriage');
  const restHeight = carriage.position.y;
  const wheels = ['front', 'rear'].flatMap(axle => ['left', 'right'].map(side => {
    const wheel = model.getObjectByName(`${axle}-${side}-wheel`);
    const roll = wheel.getObjectByName(`${wheel.name}-roll`);
    return { roll, x: wheel.position.x, radius: wheel.parent.position.y, initial: roll.rotation.x };
  }));

  let now = clock();
  let order = null;
  let idleState = 'detenido';
  let lastCode = null;
  let hornUntil = now;
  let lights = false;
  let fast = false;

  function snapshot() {
    const current = order?.timeline?.find(step => step.until > now);
    const code = current?.code ?? 0;
    const { linear, angular } = velocities(code, fast);
    const hornRemainingMs = Math.max(0, hornUntil - now);
    return {
      state: order?.kind ?? idleState,
      pending: Boolean(order || hornRemainingMs),
      code,
      lastCode,
      lights,
      fast,
      horn: hornRemainingMs > 0,
      hornRemainingMs,
      speedMetersPerSecond: Math.abs(linear),
      angularRadiansPerSecond: angular,
      remainingMs: Math.max(0, (order?.until ?? hornUntil) - now),
    };
  }

  function cancel(reason) {
    carriage.position.y = restHeight;
    order = null;
    hornUntil = now;
    idleState = reason;
  }

  function estimateLift() {
    if (now >= order.until) {
      carriage.position.y = restHeight;
      order = null;
      idleState = 'finalizado';
      return;
    }
    const phase = ((now - order.start) % liftCycleMs) / liftCycleMs;
    carriage.position.y = restHeight + liftTravelMeters * (1 - Math.cos(2 * Math.PI * phase)) / 2;
  }

  function applyStep(code, seconds, confirmed) {
    if (code === 0) return true;
    const { linear, angular } = velocities(code, fast);
    const halfTurn = angular * seconds / 2;
    const middle = model.rotation.y + halfTurn;
    const distance = linear * seconds * (halfTurn === 0 ? 1 : Math.sin(halfTurn) / halfTurn);
    const x = model.position.x + distance * Math.sin(middle);
    const z = model.position.z + distance * Math.cos(middle);
    if (!confirmed && Math.hypot(x - origin.x, z - origin.z) > travelRadiusMeters) return false;

    model.position.x = x;
    model.position.z = z;
    model.rotation.y = wrap(middle + halfTurn);
    for (const { roll, x: lateral, radius } of wheels) {
      const travel = (linear - angular * lateral) * seconds;
      roll.rotation.x = wrap(roll.rotation.x + travel / radius);
    }
    return true;
  }

  function advance(timestamp = clock()) {
    if (!Number.isFinite(timestamp) || timestamp <= now) return snapshot();
    const from = now;
    now = timestamp;
    if (order?.kind === 'demostracion') {
      estimateLift();
      return snapshot();
    }
    if (now - from > limits.interruptGapMs) {
      // A long gap never replays a pending command or advances its pose.
      if (order?.confirmed) {
        if (now >= order.until) cancel('vencido');
      } else if (order || hornUntil > from) cancel('interrumpido');
      return snapshot();
    }
    if (order) {
      const end = Math.min(now, from + limits.maxDeltaMs, order.until);
      let cursor = from;
      for (const step of order.timeline) {
        if (step.until <= cursor) continue;
        const until = Math.min(end, step.until);
        if (!applyStep(step.code, (until - cursor) / 1000, order.confirmed)) {
          cancel('limite');
          break;
        }
        cursor = until;
        if (cursor === end) break;
      }
      if (order && now >= order.until) {
        idleState = order.kind === 'movimiento' ? 'vencido' : 'finalizado';
        order = null;
      }
    }
    return snapshot();
  }

  function dispatch(code, options) {
    if (!Number.isInteger(code) || !Object.hasOwn(TWIN_COMMANDS, code)) throw new RangeError('Código desconocido');
    if (code === 0) {
      // STOP clears pending work immediately, even with an invalid duration.
      now = Math.max(now, clock());
      cancel('detenido');
      lastCode = 0;
      return snapshot();
    }
    const { durationMs = limits.defaultDurationMs, confirmed = false } = options ?? {};
    const directional = isTwinDirection(code);
    if (directional && (!Number.isInteger(durationMs) || durationMs < limits.minDurationMs ||
      durationMs > maxDurationMs)) throw new RangeError('Duración de movimiento fuera de rango');

    advance();
    if (code === 64 && order?.kind === 'demostracion') return snapshot();
    if (directional) {
      carriage.position.y = restHeight;
      order = { ...makeOrder([[code, durationMs]], now), confirmed };
    }
    if (code === 64) {
      const age = Math.max(0, Number(options?.demoAgeMs) || 0);
      if (age >= TWIN_ORIGINAL_ESTIMATE_MS) return snapshot();
      const start = now - age;
      order = { kind: 'demostracion', start, until: start + TWIN_ORIGINAL_ESTIMATE_MS };
      estimateLift();
    }
    if (code === 16) lights = !lights;
    if (code === 32) fast = !fast;
    if (code === 128 && confirmed && order?.kind === 'demostracion') cancel('interrumpido');
    if (code === 128 && hornUntil <= now) {
      const pulse = options?.durationMs;
      hornUntil = now + (Number.isInteger(pulse) && pulse > 0 ? Math.min(pulse, maxHornMs) : limits.hornMs);
    }
    lastCode = code;
    return snapshot();
  }

  function playProgram(steps) {
    if (!Array.isArray(steps) || !steps.length || steps.length > 48 || steps.some(step =>
      !Array.isArray(step) || step.length !== 2 || !Number.isInteger(step[0]) ||
      (step[0] !== 0 && !isTwinDirection(step[0])) || !Number.isInteger(step[1]) ||
      step[1] <= 0 || step[1] > maxDurationMs) || steps.reduce((sum, [, duration]) => sum + duration, 0) > 60000) {
      throw new RangeError('Secuencia local inválida');
    }
    advance();
    carriage.position.y = restHeight;
    order = makeOrder(steps, now, 'programa');
    return snapshot();
  }

  function interrupt() {
    if (order || hornUntil > now) cancel('interrumpido');
    return snapshot();
  }

  function resetPose({ auxiliaries = false } = {}) {
    if (order || hornUntil > now) return false;
    model.position.copy(origin);
    model.rotation.y = heading;
    for (const { roll, initial } of wheels) roll.rotation.x = initial;
    if (auxiliaries) {
      lights = false;
      fast = false;
    }
    return true;
  }

  return { dispatch, advance, snapshot, playProgram, interrupt, resetPose };
}
