import assert from 'node:assert/strict';
import { test } from 'node:test';
import { maintainLease } from '../js/services/physical-heartbeat.js';

test('renueva con el mismo permiso tras un fallo de red y cesa al perder el operador', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  let owner = true;
  const attempts = [];
  const failures = [];
  t.after(maintainLease({
    async maintainPhysicalControl(permit) {
      attempts.push(permit);
      if (attempts.length === 1) throw Object.assign(new Error('red'), { kind: 'network' });
      return { permiso_control: permit };
    },
  }, 'permiso-vigente', Date.now(), reason => failures.push(reason), { ownerAlive: () => owner }));
  t.mock.timers.tick(650);
  await Promise.resolve();
  t.mock.timers.tick(140);
  await Promise.resolve();
  assert.deepEqual(attempts, ['permiso-vigente', 'permiso-vigente']);
  owner = false;
  t.mock.timers.tick(650);
  assert.deepEqual(failures, ['La página dejó de responder.']);
  t.mock.timers.tick(3500);
  assert.equal(attempts.length, 2);
});

test('una revocación no inicia otro turno ni reintenta el permiso revocado', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  let calls = 0;
  const reasons = [];
  t.after(maintainLease({
    async maintainPhysicalControl() {
      calls++;
      throw Object.assign(new Error('revocado'), { kind: 'http', status: 409 });
    },
  }, 'revocado', Date.now(), reason => reasons.push(reason)));
  t.mock.timers.tick(650);
  await Promise.resolve();
  t.mock.timers.tick(3500);
  assert.equal(calls, 1);
  assert.deepEqual(reasons, ['El servidor revocó el turno físico.']);
});
