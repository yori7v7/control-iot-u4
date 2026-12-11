import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createForkliftModel } from '../js/twin/twin-model.js';
import { createTwinMotion, TWIN_COMMANDS, TWIN_MOTION_LIMITS } from '../js/twin/twin-motion.js';

function setup() {
  let time = 0;
  const model = createForkliftModel();
  const motor = createTwinMotion(model, { clock: () => time });
  return {
    model,
    motor,
    tick(ms) {
      time += ms;
      return motor.advance();
    },
    animate(ms, step = 20) {
      for (let elapsed = 0; elapsed < ms;) {
        const delta = Math.min(step, ms - elapsed);
        elapsed += delta;
        time += delta;
        motor.advance();
      }
      return motor.snapshot();
    },
  };
}

function near(actual, expected, tolerance = 1e-12) {
  assert.ok(Math.abs(actual - expected) <= tolerance, `Esperado ${expected}, obtenido ${actual}`);
}

test('una orden con ACK conserva el plazo tras un fotograma tardío sin recuperar distancia', () => {
  const { motor, model, tick } = setup();
  motor.dispatch(1, { durationMs: 5000, confirmed: true });
  assert.equal(tick(1000).remainingMs, 4000);
  near(model.position.z, 0);
  tick(50);
  assert.ok(model.position.z > 0);
  assert.equal(tick(3950).state, 'vencido');
  motor.dispatch(1, { durationMs: 5000, confirmed: true });
  motor.dispatch(0);
  assert.equal(tick(1000).state, 'detenido');
});

test('la pose confirmada cruza el límite visual local y conserva el vencimiento y STOP', () => {
  const { motor, model, animate } = setup();
  for (let index = 0; index < 2; index += 1) {
    motor.dispatch(1, { durationMs: 5000, confirmed: true });
    assert.equal(animate(5000).state, 'vencido');
  }
  assert.ok(model.position.z > TWIN_MOTION_LIMITS.travelRadiusMeters);
  motor.dispatch(2, { durationMs: 5000, confirmed: true });
  assert.equal(animate(1500).remainingMs, 3500);
  assert.equal(motor.dispatch(0).state, 'detenido');
});

const directionCases = [
  [1, 0, 1, 0], [2, 0, -1, 0], [4, 0, 0, 1], [8, 0, 0, -1],
  [5, 1, 1, 1], [9, -1, 1, -1], [6, 1, -1, -1], [10, -1, -1, 1],
];

test('conserva los trece códigos y rechaza códigos, IDs o plazos fuera del contrato local', () => {
  const { motor } = setup();
  assert.deepEqual(TWIN_COMMANDS, {
    0: 'DETENER', 1: 'AVANZAR', 2: 'RETROCEDER', 4: 'IZQUIERDA', 8: 'DERECHA',
    5: 'AVANZAR_IZQUIERDA', 9: 'AVANZAR_DERECHA', 6: 'RETROCEDER_IZQUIERDA', 10: 'RETROCEDER_DERECHA',
    16: 'LUCES', 32: 'VELOCIDAD', 64: 'DEMO_ORIGINAL', 128: 'CLAXON',
  });
  for (const code of [3, -1, 256, '1', NaN, null]) assert.throws(() => motor.dispatch(code), RangeError);
  for (const durationMs of [99, 5001, 100.5, '1000', null, Infinity, NaN]) {
    assert.throws(() => motor.dispatch(1, { durationMs }), RangeError);
  }
  assert.equal(motor.snapshot().lastCode, null);
  assert.doesNotThrow(() => motor.dispatch(1, { durationMs: 100 }));
  assert.doesNotThrow(() => motor.dispatch(2, { durationMs: 5000 }));
});

test('las ocho direcciones respetan el marco del operador y conservan altura y conjunto de carga', () => {
  for (const [code, x, z, yaw] of directionCases) {
    const { motor, model, animate } = setup();
    const fork = model.getObjectByName('forks');
    const forkPosition = fork.position.clone();
    const forkOrientation = fork.quaternion.clone();
    motor.dispatch(code, { durationMs: 500 });
    animate(500);
    assert.equal(Math.sign(model.position.x), x, `X del código ${code}`);
    assert.equal(Math.sign(model.position.z), z, `Z del código ${code}`);
    assert.equal(Math.sign(model.rotation.y), yaw, `Giro del código ${code}`);
    assert.equal(model.position.y, 0);
    assert.ok(fork.position.equals(forkPosition));
    assert.ok(fork.quaternion.equals(forkOrientation));
  }
});

test('la rodadura usa el radio de cada rueda y el recorrido de cada lado', () => {
  const { motor, model, animate } = setup();
  motor.dispatch(1, { durationMs: 500 });
  animate(500, 25);
  near(model.position.z, 0.0175);
  for (const [axle, radius] of [['front', 0.0094], ['rear', 0.0077]]) {
    for (const side of ['left', 'right']) {
      near(model.getObjectByName(`${axle}-${side}-wheel-roll`).rotation.x, 0.0175 / radius);
    }
  }
  assert.equal(motor.resetPose(), true);
  motor.dispatch(4);
  animate(400);
  const left = model.getObjectByName('front-left-wheel-roll');
  const right = model.getObjectByName('front-right-wheel-roll');
  near(left.rotation.x, -0.95 * 0.4 * 0.0135 / 0.0094);
  near(left.rotation.x, -right.rotation.x);
});

test('integra arcos por tiempo y llega a la misma pose a distintas cadencias', () => {
  const a = setup();
  const b = setup();
  for (const { motor, animate, step } of [{ ...a, step: 16 }, { ...b, step: 41 }]) {
    motor.dispatch(5, { durationMs: 1700 });
    animate(1700, step);
  }
  near(a.model.position.x, b.model.position.x);
  near(a.model.position.z, b.model.position.z);
  near(a.model.rotation.y, b.model.rotation.y);
  near(a.model.position.x, 0.085 * (1 - Math.cos(0.035 * 1.7 / 0.085)));
});

test('respeta el plazo absoluto, acota el delta e interrumpe sin recuperar pausas largas', () => {
  const { motor, model, tick } = setup();
  motor.dispatch(1, { durationMs: 110 });
  tick(40);
  tick(40);
  assert.equal(tick(40).state, 'vencido');
  near(model.position.z, 0.035 * 0.11);
  motor.dispatch(1);
  tick(150);
  near(model.position.z, 0.035 * (0.11 + 0.05));
  assert.equal(tick(251).state, 'interrumpido');
  const pose = model.position.clone();
  motor.advance(0);
  motor.advance(NaN);
  tick(1000);
  assert.ok(model.position.equals(pose));
  assert.equal(motor.snapshot().remainingMs, 0);
});

test('STOP gana a un movimiento o DEMO y al claxon, y una orden direccional reemplaza al recorrido', () => {
  const { motor, model, animate, tick } = setup();
  motor.dispatch(64);
  animate(500);
  motor.dispatch(128);
  assert.equal(motor.snapshot().horn, true);
  assert.equal(motor.resetPose(), false);
  const pose = model.position.clone();
  const stopped = motor.dispatch(0, { durationMs: NaN });
  assert.equal(stopped.pending, false);
  assert.equal(stopped.horn, false);
  assert.equal(stopped.lastCode, 0);
  tick(5000);
  assert.ok(model.position.equals(pose));
  motor.dispatch(64);
  animate(400);
  assert.equal(motor.dispatch(2, { durationMs: 600 }).state, 'movimiento');
  assert.equal(animate(600).state, 'vencido');
  assert.equal(motor.snapshot().code, 0);
});

test('luces y velocidad alternan, y claxon pulsa una sola vez sin extender un movimiento', () => {
  const { motor, model, tick, animate } = setup();
  motor.dispatch(1, { durationMs: 1000 });
  animate(500);
  assert.equal(motor.dispatch(16).lights, true);
  assert.equal(motor.dispatch(32).speedMetersPerSecond, 0.065);
  assert.equal(motor.dispatch(128).horn, true);
  tick(150);
  assert.equal(motor.dispatch(128).horn, true);
  assert.equal(tick(150).horn, false);
  assert.equal(motor.snapshot().remainingMs, 200);
  assert.equal(motor.dispatch(16).lights, false);
  assert.equal(motor.dispatch(32).fast, false);
  assert.equal(animate(200).state, 'vencido');
  near(model.position.z, 0.035 * 0.7 + 0.065 * 0.1);
});

test('DEMO original anima solo el carro en tres ciclos, incluso con fotogramas espaciados', () => {
  const { motor, model, tick } = setup();
  const carriage = model.getObjectByName('fork-carriage');
  const fixed = model.getObjectByName('mast-fixed-rails').position.clone();
  const rest = carriage.position.y;
  const pose = model.position.clone();
  assert.equal(motor.dispatch(64, { durationMs: 300 }).remainingMs, 15000);
  for (let cycle = 0; cycle < 3; cycle++) {
    tick(1250);
    near(carriage.position.y, rest + .005);
    assert.equal(motor.dispatch(64).remainingMs, 15000 - cycle * 5000 - 1250);
    tick(1250);
    near(carriage.position.y, rest + .010);
    tick(1250);
    near(carriage.position.y, rest + .005);
    tick(1250);
    near(carriage.position.y, rest);
  }
  assert.equal(motor.snapshot().state, 'finalizado');
  assert.ok(model.position.equals(pose));
  assert.ok(model.getObjectByName('mast-fixed-rails').position.equals(fixed));
});

test('un ACK tardío entra en su fase y DETENER o CLAXON firmado cancela sin continuar', () => {
  const { motor, model, tick } = setup();
  const carriage = model.getObjectByName('fork-carriage');
  const rest = carriage.position.y;
  assert.equal(motor.dispatch(64, { confirmed: true, demoAgeMs: 7500 }).remainingMs, 7500);
  near(carriage.position.y, rest + .010);
  assert.equal(motor.dispatch(0).state, 'detenido');
  near(carriage.position.y, rest);
  tick(2500);
  assert.equal(motor.dispatch(64, { confirmed: true, demoAgeMs: 15001 }).pending, false);
  motor.dispatch(64, { confirmed: true, demoAgeMs: 2500 });
  assert.equal(motor.dispatch(128, { confirmed: true }).state, 'interrumpido');
  near(carriage.position.y, rest);
});

test('el área y los ángulos se mantienen acotados y centrar sólo resetea la pose', () => {
  const { motor, model, animate } = setup();
  motor.dispatch(16);
  motor.dispatch(32);
  motor.dispatch(1, { durationMs: 5000 });
  assert.equal(animate(5000).state, 'limite');
  assert.ok(model.position.length() <= TWIN_MOTION_LIMITS.travelRadiusMeters);
  assert.equal(motor.resetPose(), true);
  assert.deepEqual(model.position.toArray(), [0, 0, 0]);
  assert.equal(motor.snapshot().lastCode, 1);
  assert.equal(motor.snapshot().lights, true);
  assert.equal(motor.snapshot().fast, true);
  for (let index = 0; index < 18; index += 1) {
    motor.dispatch(4, { durationMs: 5000 });
    animate(5000);
    assert.ok(Math.abs(model.rotation.y) <= Math.PI);
    assert.ok(Math.abs(model.getObjectByName('front-left-wheel-roll').rotation.x) <= Math.PI);
    near(model.position.length(), 0);
  }
});
