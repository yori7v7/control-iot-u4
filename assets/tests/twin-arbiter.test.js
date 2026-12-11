import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTwinArbiter } from '../js/twin/twin-arbiter.js';
import { createForkliftModel } from '../js/twin/twin-model.js';
import { createTwinMotion, TWIN_MOTION_LIMITS } from '../js/twin/twin-motion.js';

function setup() {
  let now = 0;
  const model = createForkliftModel();
  const motion = createTwinMotion(model, { clock: () => now,
    maxDurationMs: TWIN_MOTION_LIMITS.extendedDurationMs, travelRadiusMeters: .7 });
  const commands = [];
  const arbiter = createTwinArbiter({ motion, onChange() {}, onCommand(code) { commands.push(code); } });
  return { arbiter, motion, model, commands, tick(ms) {
    for (let elapsed = 0; elapsed < ms; elapsed += 20) arbiter.tick(now += Math.min(20, ms - elapsed));
  } };
}

test('un cambio de modalidad para el motor, cancela el ámbito previo y descarta avisos anteriores', () => {
  const { arbiter, motion, tick } = setup();
  let manual;
  let voice;
  let reset = 0;
  arbiter.select('manual', source => { manual = source; });
  assert.equal(manual.send(5), true);
  tick(200);
  const stale = manual.ticket();
  arbiter.select('voice', source => { voice = source; return { reset: () => { reset += 1; } }; });
  assert.ok(manual.signal.aborted);
  assert.equal(motion.snapshot().pending, false);
  assert.equal(manual.send(5, { ticket: stale }), false);
  assert.equal(manual.send(0), false);
  const ticket = voice.ticket();
  arbiter.stop();
  assert.equal(reset, 1);
  assert.equal(voice.send(2, { ticket }), false);
  assert.equal(voice.send(2, { ticket: voice.ticket(), durationMs: 10000 }), true);
});

for (const mode of ['manual', 'gestures', 'sensors']) {
  test(`${mode}: la dirección sostenida dura cinco segundos y necesita neutral o un nuevo sentido`, () => {
    const { arbiter, motion, model, commands, tick } = setup();
    let source;
    arbiter.select(mode, value => { source = value; });
    assert.equal(source.holdDirection(4), true);
    assert.equal(motion.snapshot().remainingMs, 5000);
    tick(4999);
    assert.equal(source.holdDirection(4), false);
    assert.equal(motion.snapshot().remainingMs, 1);
    tick(1);
    assert.equal(motion.snapshot().state, 'vencido');
    assert.equal(motion.snapshot().code, 0);
    assert.equal(motion.snapshot().pending, false);
    const heading = model.rotation.y;
    tick(800);
    source.send(0, { rearm: false });
    assert.equal(source.holdDirection(4), false);
    assert.equal(model.rotation.y, heading);
    assert.deepEqual(commands, [4, 0]);

    assert.equal(source.holdDirection(8), true);
    tick(350);
    assert.equal(source.holdDirection(4), true);
    assert.equal(motion.snapshot().code, 4);
    assert.equal(motion.snapshot().remainingMs, 5000);
    source.send(0, { rearm: false });
    assert.equal(motion.snapshot().code, 0);
    assert.equal(source.holdDirection(4), false);
    source.send(0);
    assert.equal(source.holdDirection(4), true);
    arbiter.release();
    assert.equal(motion.snapshot().code, 0);
    assert.equal(source.holdDirection(8), false);
  });
}

test('un pulso manual y los auxiliares conservan su duración y no renuevan una orden sostenida', () => {
  const { arbiter, motion, commands, tick } = setup();
  let manual;
  arbiter.select('manual', source => { manual = source; });
  manual.send(1);
  assert.equal(motion.snapshot().remainingMs, 1000);
  manual.holdDirection(8);
  tick(100);
  assert.equal(manual.holdDirection(128), false);
  assert.equal(manual.send(128), true);
  assert.equal(motion.snapshot().hornRemainingMs, 300);
  tick(150);
  assert.equal(manual.send(128), false);
  assert.equal(commands.filter(code => code === 128).length, 1);
  assert.equal(motion.snapshot().hornRemainingMs, 150);
  manual.send(16);
  manual.send(32);
  tick(150);
  assert.equal(motion.snapshot().horn, false);
  assert.equal(motion.snapshot().remainingMs, 4600);
  assert.equal(motion.snapshot().lights, true);
  assert.equal(motion.snapshot().fast, true);
});

test('un recorrido programado usa el mismo reloj y se distingue del código 64', () => {
  const { arbiter, motion, model, tick } = setup();
  let source;
  arbiter.select('manual', value => { source = value; });
  assert.equal(source.send(64), true);
  assert.equal(motion.snapshot().state, 'demostracion');
  assert.equal(arbiter.play([[1, 500], [0, 250], [2, 500]]), true);
  assert.equal(motion.snapshot().state, 'programa');
  assert.equal(source.send(64), false);
  tick(1250);
  assert.equal(motion.snapshot().state, 'finalizado');
  assert.ok(Math.abs(model.position.z) < 1e-10);
  assert.equal(source.send(64), true);
  arbiter.setBlocked(true);
  assert.equal(motion.snapshot().pending, false);
  assert.equal(source.send(1), false);
});

test('las cuatro modalidades registran una sola activación local de DEMO original por ejecución', () => {
  for (const mode of ['manual', 'gestures', 'sensors', 'voice']) {
    const { arbiter, motion, commands, tick } = setup();
    let source;
    arbiter.select(mode, value => { source = value; });
    assert.equal(source.send(64), true);
    tick(1400);
    assert.equal(source.send(64), false);
    assert.equal(motion.snapshot().remainingMs, 13600);
    assert.deepEqual(commands, [64]);
    source.send(0);
    assert.equal(motion.snapshot().pending, false);
    assert.equal(source.send(64), true);
    tick(15000);
    assert.equal(motion.snapshot().state, 'finalizado');
    assert.deepEqual(commands, [64, 0, 64]);
  }
});

test('el límite local extendido permite los diez segundos sin vencer antes por espacio', () => {
  const { arbiter, motion, model, tick } = setup();
  let source;
  arbiter.select('voice', value => { source = value; });
  source.send(32);
  source.send(1, { durationMs: 10000 });
  tick(9980);
  assert.equal(motion.snapshot().state, 'movimiento');
  tick(20);
  assert.equal(motion.snapshot().state, 'vencido');
  assert.ok(Math.abs(model.position.z - .65) < 1e-10);
});
