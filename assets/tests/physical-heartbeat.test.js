import assert from 'node:assert/strict';
import { test } from 'node:test';
import { leaseDeadline, maintainLease, renewWithFallback } from '../js/services/physical-heartbeat.js';

test('la vigencia descuenta toda la latencia de red y conserva el tiempo procesado por el servidor', () => {
  assert.equal(leaseDeadline({ vigencia_ms: 1900, procesamiento_ms: 1600 }, 0, 1700), 3500);
  assert.equal(leaseDeadline({ vigencia_ms: 400, procesamiento_ms: 1600 }, 0, 2900), 2000);
});

test('si se pierde la prueba WSS consulta el mismo turno por HTTP dentro del margen disponible', async () => {
  const calls = [];
  const backup = {
    async maintainPhysicalControl(permit, { timeoutMs }) {
      calls.push({ permit, timeoutMs });
      return { permiso_control: permit };
    },
  };
  const networkError = { kind: 'timeout' };
  const api = renewWithFallback(backup, async () => { throw networkError; });
  const options = { timeoutMs: 1500, signal: new AbortController().signal };
  assert.deepEqual(await api.maintainPhysicalControl('vigente', options), { permiso_control: 'vigente' });
  assert.equal(calls[0].permit, 'vigente');
  assert.ok(calls[0].timeoutMs <= options.timeoutMs);
  await assert.rejects(renewWithFallback(backup, async () => {
    throw Object.assign(new Error(), { status: 409 });
  }).maintainPhysicalControl('revocado', options));
  assert.equal(calls.length, 1);
});

test('una renovación de 1600 ms conserva el permiso confirmado por el servidor', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const attempts = [];
  const failures = [];
  t.after(maintainLease({
    async maintainPhysicalControl(permit, { timeoutMs }) {
      attempts.push(permit);
      if (timeoutMs < 1600) throw Object.assign(new Error('timeout'), { kind: 'timeout' });
      await new Promise(resolve => setTimeout(resolve, 1600));
      return { permiso_control: permit };
    },
  }, 'permiso-vigente', Date.now(), reason => failures.push(reason)));
  for (let i = 0; i < 3; i += 1) {
    t.mock.timers.tick(i ? 1 : 650);
    t.mock.timers.tick(1600);
    await Promise.resolve();
    await Promise.resolve();
  }
  assert.deepEqual(attempts, Array(3).fill('permiso-vigente'));
  assert.deepEqual(failures, []);
});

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

test('comprueba la página tras una respuesta válida cuando se atrasó el pulso del worker', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const grant = Date.now();
  const failures = [];
  const deadlines = [];
  let lastPulse = grant;
  let probes = 0;
  t.after(maintainLease({
    async maintainPhysicalControl(permit) {
      await new Promise(resolve => setTimeout(resolve, 1450));
      return { permiso_control: permit, vigencia_ms: 3350 };
    },
  }, 'vigente', grant, reason => failures.push(reason), {
    ownerAlive: () => Date.now() - lastPulse < 1800,
    confirmOwner: async budget => {
      assert.equal(budget, 1400);
      probes++;
      lastPulse = Date.now();
      return true;
    },
    onProof: deadline => deadlines.push(deadline),
  }));
  t.mock.timers.tick(650);
  t.mock.timers.tick(1450);
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(probes, 1);
  assert.deepEqual(failures, []);
  assert.deepEqual(deadlines, [grant + 4000]);
});

test('una respuesta válida no prolonga el turno si la página no contesta antes del vencimiento previo', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
  const grant = Date.now();
  const failures = [];
  const deadlines = [];
  t.after(maintainLease({
    async maintainPhysicalControl(permit) {
      await new Promise(resolve => setTimeout(resolve, 1450));
      return { permiso_control: permit, vigencia_ms: 3350 };
    },
  }, 'vigente', grant, reason => failures.push(reason), {
    ownerAlive: () => Date.now() - grant < 1800,
    confirmOwner: ms => new Promise(resolve => setTimeout(() => resolve(false), ms)),
    onProof: deadline => deadlines.push(deadline),
  }));
  t.mock.timers.tick(650);
  t.mock.timers.tick(1450);
  await Promise.resolve();
  await Promise.resolve();
  t.mock.timers.tick(1400);
  await Promise.resolve();
  assert.deepEqual(failures, ['La página dejó de responder antes de confirmar la renovación.']);
  assert.deepEqual(deadlines, []);
});
