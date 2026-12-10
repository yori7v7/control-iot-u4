import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTwinArbiter } from '../js/twin/twin-arbiter.js';
import { TWIN_COMMANDS } from '../js/twin/twin-motion.js';
import { createTwinSync } from '../js/twin/twin-sync.js';

const settle = () => new Promise(resolve => setImmediate(resolve));
const vehicle = 4;
const commandId = code => 100 + code;
const inhibited = { estado: 'inhibido', demo_original: false, demo_original_pendiente: false };
const epoch = Date.parse('2026-12-10T12:00:00Z');
const date = offset => new Date(epoch + offset).toISOString();

function fixture(t, { dispatch = inhibited, commands = [0, 1, 2, 5, 16, 32, 64, 128] } = {}) {
  let state;
  let callbacks;
  let valid = true;
  let elapsed = 0;
  const writes = [];
  const poses = [];
  let stops = 0;
  const api = {
    getDispatch: async () => dispatch,
    getVehicleState: async () => null,
    getVoiceHealth: async () => ({ providers: { groq: { configurado: true, conectividad: 'respuesta_observada' } } }),
    getCommands: async () => commands.map(code => ({
      id_vehiculo: vehicle, id_comando: commandId(code), nombre: TWIN_COMMANDS[code],
      codigo: code, activo: true, descripcion: null,
    })),
    getDemos: async () => [{ id_vehiculo: vehicle, id_demo: 42, nombre: 'Recorrido', activo: true }],
    getMovementHistory: async () => [{ id_historial: '57', id_vehiculo: vehicle, codigo: 1 }],
    sendCommand: id => new Promise((resolve, reject) => { writes.push({ id, resolve, reject }); }),
    startDemo: async id => { writes.push({ demo: id }); },
  };
  const sync = createTwinSync({
    vehicleId: vehicle, api, sessionValid: () => valid,
    connect: options => { callbacks = options; return { start() {}, stop() {} }; },
    onChange: value => { state = value; }, onPose: (...args) => poses.push(args), onStop: () => { stops += 1; },
    now: () => epoch, elapsed: () => elapsed,
  });
  t.after(sync.close);
  const movement = (code, offset = 0, extra = {}) => ({
    id_vehiculo: vehicle, tipo_evento: 'movimiento', id_comando: commandId(code), comando: TWIN_COMMANDS[code],
    id_evento: [code, offset].join('-'), codigo: code, timestamp: date(offset), conectado: false, origen: 'API', ...extra,
  });
  return {
    sync, api, writes, poses, state: () => state, stops: () => stops,
    session: value => { valid = value; }, clock: value => { elapsed = value; },
    event: callbacks.onEvent, socket: callbacks.onState, movement,
    async open(offset = -1000) {
      callbacks.onState('connected');
      callbacks.onEvent({ tipo_evento: 'estado_actual', id_vehiculo: vehicle, timestamp: date(offset), estado: null });
      await settle();
    },
    respond(index, event) {
      writes[index].resolve({ ...event, resultado: 'ok', fecha_actualizacion: event.timestamp });
    },
  };
}

test('requiere sesión, instantánea WSS, catálogo efectivo y armado para escribir', async t => {
  const f = fixture(t);
  f.socket('connected');
  assert.equal(f.sync.arm(), false);
  await f.open();
  assert.equal(f.sync.send(1), false);
  assert.equal(f.sync.arm(), true);
  assert.equal(f.sync.send(64), false);
  assert.equal(f.sync.send(10), false);
  f.session(false);
  assert.equal(f.sync.send(1), false);
  assert.equal(f.writes.length, 0);
  assert.equal(f.poses.length, 0);
});

test('HTTP registra sin mover y el evento compatible WSS admite ambos órdenes de llegada', async t => {
  const f = fixture(t);
  await f.open();
  f.sync.arm();
  assert.equal(f.sync.send(1, 5000), true);
  await settle();
  assert.equal(f.writes[0].id, commandId(1));
  const forward = f.movement(1);
  f.respond(0, forward);
  await settle();
  assert.equal(f.poses.length, 0);
  assert.match(f.state().phase, /aceptada y registrada/);
  f.clock(35);
  f.event(forward);
  f.event(forward);
  assert.equal(f.poses.length, 1);
  assert.deepEqual(f.poses[0].slice(0, 2), [1, { durationMs: 4965 }]);
  assert.equal(f.sync.send(5, 10000), true);
  await settle();
  const diagonal = f.movement(5, 30);
  f.event(diagonal);
  assert.equal(f.poses.length, 1);
  f.respond(1, diagonal);
  await settle();
  assert.equal(f.poses.length, 2);
  assert.deepEqual(f.poses[1].slice(0, 2), [5, { durationMs: 10000 }]);
  assert.match(f.state().phase, /Pose estimada/);
});

test('STOP invalida un envío pendiente, descarta callbacks tardíos y prevalece sobre la cola', async t => {
  const f = fixture(t);
  await f.open();
  f.sync.arm();
  f.sync.send(1, 5000);
  await settle();
  f.sync.send(2, 5000);
  f.sync.stop();
  assert.equal(f.stops(), 1);
  assert.equal(f.sync.send(5), false);
  f.event(f.movement(1));
  f.respond(0, f.movement(1));
  await settle();
  assert.deepEqual(f.writes.map(item => item.id), [commandId(1), commandId(0)]);
  f.event(f.movement(1, 1));
  assert.equal(f.poses.length, 0);
  const stop = f.movement(0, 2);
  f.event(stop);
  f.respond(1, stop);
  await settle();
  assert.match(f.state().phase, /DETENER registrado y observado/);
});

test('desconexión, instantáneas y eventos vencidos o de otro vehículo nunca reanudan', async t => {
  const f = fixture(t);
  await f.open();
  f.sync.arm();
  f.socket('disconnected');
  f.event(f.movement(1));
  assert.equal(f.sync.armed(), false);
  await f.open(100);
  f.event(f.movement(1, 0));
  f.event(f.movement(1, -31000));
  f.event(f.movement(1, 110, { id_vehiculo: vehicle + 1 }));
  f.event(f.movement(1, 111, { id_evento: undefined }));
  assert.equal(f.poses.length, 0);
  f.event(f.movement(2, 150));
  assert.deepEqual(f.poses.map(([code]) => code), [2]);
  assert.deepEqual(f.writes, []);
  assert.equal(f.sync.armed(), false);
});

test('consultar despacho justo antes de escribir detecta una inhibición revocada', async t => {
  const f = fixture(t);
  await f.open();
  f.sync.arm();
  f.api.getDispatch = async () => ({ ...inhibited, estado: 'sin_dispositivo' });
  f.sync.send(1);
  await settle();
  assert.equal(f.sync.armed(), false);
  assert.equal(f.sync.canArm(), false);
  assert.equal(f.writes.length, 0);
});

test('vencimiento lógico solicita STOP una vez y no reenvía lo aceptado', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const f = fixture(t);
  await f.open();
  f.sync.arm();
  f.sync.send(1, 100);
  await settle();
  f.respond(0, f.movement(1));
  await settle();
  t.mock.timers.tick(100);
  await settle();
  assert.deepEqual(f.writes.map(item => item.id), [commandId(1), commandId(0)]);
  f.respond(1, f.movement(0, 1));
  await settle();
  t.mock.timers.tick(1000);
  f.sync.stop({ force: true });
  f.sync.stop({ force: true });
  const stop = f.movement(0, 1);
  f.event(stop);
  assert.match(f.state().phase, /DETENER registrado y observado/);
  assert.equal(f.writes.length, 2);
  f.event(f.movement(2, 2));
  f.sync.stop({ force: true });
  await settle();
  assert.deepEqual(f.writes.map(item => item.id), [commandId(1), commandId(0), commandId(0)]);
});

test('la DEMO programada usa su contrato y sólo anima pasos WSS ordenados con su duración', async t => {
  const f = fixture(t);
  await f.open();
  f.sync.arm();
  assert.equal(f.sync.play(99), false);
  assert.equal(f.sync.play(42), true);
  await settle();
  assert.deepEqual(f.writes, [{ demo: 42 }]);
  assert.equal(f.poses.length, 0);
  const step = { ...f.movement(1, 2), tipo_evento: 'demo_movimiento', id_demo: 42, orden: 1, duracion_ms: 12000 };
  f.event(step);
  assert.equal(f.poses.length, 0);
  f.event({ ...step, tipo_evento: 'demo_inicio', timestamp: date(3), id_evento: 'inicio' });
  f.event({ ...step, timestamp: date(4), id_evento: 'paso' });
  f.event({ ...step, timestamp: date(5), id_evento: 'paso-duplicado' });
  assert.deepEqual(f.poses.map(([code, options]) => [code, options.durationMs]), [[1, 12000]]);
});

test('las cuatro entradas comparten el destino REAL, el plazo y los tickets del árbitro', () => {
  const sent = [];
  const real = { stop: () => {}, send: (code, duration) => { sent.push([code, duration]); return true; } };
  const motion = { snapshot: () => ({}), dispatch: code => {
    assert.equal(code, 0, 'sólo STOP local por seguridad');
    return {};
  } };
  const arbiter = createTwinArbiter({ motion, real: () => real, onChange: () => {} });
  let previous;
  for (const mode of ['manual', 'gestures', 'sensors', 'voice']) {
    let source;
    arbiter.select(mode, value => { source = value; });
    assert.ok(!previous || !previous.send(128));
    if (mode === 'voice') {
      const ticket = source.ticket();
      source.send(5, { ticket, durationMs: 10000 });
      arbiter.stop();
      assert.equal(source.send(5, { ticket, durationMs: 10000 }), false);
    } else {
      assert.equal(source.holdDirection(5), true);
      assert.equal(source.holdDirection(5), false);
    }
    previous = source;
  }
  assert.deepEqual(sent, [[5, 5000], [5, 5000], [5, 5000], [5, 10000]]);
});
