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

function fixture(t, { dispatch = inhibited, commands = [0, 1, 2, 5, 16, 32, 64, 128],
  physicalBuyer = false, controlMode } = {}) {
  let state;
  let callbacks;
  let valid = true;
  let elapsed = 0;
  const writes = [];
  const poses = [];
  let stops = 0;
  const leases = [];
  const permit = 'a'.repeat(43);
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
    maintainPhysicalControl: async token => {
      leases.push(token || 'adquirir');
      return { permiso_control: permit };
    },
    releasePhysicalControl: async token => { leases.push('liberar ' + token); },
    sendCommand: (id, physical) => new Promise((resolve, reject) => { writes.push({ id, physical, resolve, reject }); }),
    startDemo: async id => { writes.push({ demo: id }); },
  };
  const sync = createTwinSync({
    vehicleId: vehicle, api, sessionValid: () => valid, physicalBuyer, controlMode,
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
    sync, api, writes, poses, leases, permit, state: () => state, stops: () => stops,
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

test('el modo elegido no cambia de registro lógico a control físico ni al revés', async t => {
  const physicalStatus = { ...inhibited, estado: 'disponible_con_ack',
    protocolo_dispositivo: 'iot43-e1', dispositivo_listo: true };
  const logical = fixture(t, { dispatch: physicalStatus, physicalBuyer: true, controlMode: 'logical' });
  const physical = fixture(t, { physicalBuyer: true, controlMode: 'physical' });
  await logical.open();
  await physical.open();
  assert.equal(logical.sync.arm(), false);
  assert.equal(physical.sync.arm(), false);
  assert.deepEqual(logical.leases, []);
  assert.deepEqual(physical.leases, []);
});

test('el turno físico sobrevive una consulta previa al armado y un 503 transitorio', async t => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const dispatch = { ...inhibited, estado: 'disponible_con_ack',
    protocolo_dispositivo: 'iot43-e1', dispositivo_listo: true, revision_comandos: '1' };
  const f = fixture(t, { dispatch, physicalBuyer: true });
  await f.open();
  let respond;
  f.api.getDispatch = () => new Promise(resolve => { respond = resolve; });
  t.mock.timers.tick(4000);
  assert.equal(await f.sync.arm(), true);
  respond({ ...dispatch, estado: 'sin_dispositivo' });
  await settle();
  assert.equal(f.sync.armed(), true);
  f.api.getDispatch = async () => { throw Object.assign(new Error('Reintentar'), { status: 503 }); };
  t.mock.timers.tick(4000);
  await settle();
  assert.equal(f.sync.armed(), true);
  assert.equal(f.sync.neutral(), true);
  assert.deepEqual(f.leases, ['adquirir']);
  f.api.getDispatch = async () => { throw Object.assign(new Error('Revocado'), { status: 403 }); };
  t.mock.timers.tick(4000);
  await settle();
  assert.equal(f.sync.armed(), false);
  assert.deepEqual(f.leases, ['adquirir', 'liberar ' + f.permit]);
});

test('DEMO original lógica usa un pulso registrado y el mismo evento WSS en dos ventanas', async t => {
  const dispatch = { ...inhibited, demo_original_logica: true };
  const control = fixture(t, { dispatch });
  const monitor = fixture(t, { dispatch });
  await control.open(-10000);
  await monitor.open(-10000);
  assert.equal(control.sync.arm(), true);
  assert.equal(control.sync.send(64, 10000, 'voice'), true);
  assert.equal(control.sync.send(64), false);
  await settle();
  const pulse = control.movement(64, -6200, { duracion_ms: 300 });
  assert.deepEqual(control.writes[0].physical, { duracion_ms: 300, modalidad: 'voz' });
  control.respond(0, pulse);
  await settle();
  assert.equal(control.poses.length, 0);
  for (const tab of [control, monitor]) {
    tab.event(pulse);
    tab.event(pulse);
    assert.deepEqual(tab.poses.map(([code, options]) => [code, options.demoAgeMs]), [[64, 6200]]);
    tab.event(tab.movement(0));
    assert.equal(tab.poses.at(-1)[0], 0);
  }
});

test('Q6 físico exige catálogo, turno y ACK del pulso antes de animar', async t => {
  const dispatch = { ...inhibited, estado: 'disponible_con_ack', protocolo_dispositivo: 'iot43-e1',
    dispositivo_listo: true, demo_original: true };
  const control = fixture(t, { dispatch, physicalBuyer: true });
  const monitor = fixture(t, { dispatch, controlMode: 'physical' });
  await control.open();
  await monitor.open();
  assert.equal(await control.sync.arm(), true);
  assert.equal(control.sync.send(64, undefined, 'gestures'), true);
  assert.equal(control.sync.send(64), false);
  await settle();
  const pulse = control.movement(64, -6500, { fisico: true, duracion_ms: 300 });
  const ack = { id_vehiculo: vehicle, tipo_evento: 'ack_dispositivo', id_evento: 'ack-q6',
    id_movimiento: pulse.id_evento, codigo: 64, duracion_ms: 300, timestamp: date(-6300) };
  assert.equal(control.writes[0].physical.permiso_control, control.permit);
  for (const tab of [control, monitor]) {
    tab.event(pulse);
    assert.equal(tab.poses.length, 0);
    tab.event({ ...ack, id_evento: 'wrong-pulse', duracion_ms: 350 });
    assert.equal(tab.poses.length, 0);
    tab.event(pulse);
    tab.event({ ...ack, tipo_evento: 'despachado', id_evento: 'sent-q6' });
    tab.event(ack);
    tab.event(ack);
    assert.deepEqual(tab.poses.map(([code, options]) => [code, options.demoAgeMs]), [[64, 6300]]);
  }
  control.respond(0, pulse);
  await settle();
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
  assert.equal(f.sync.send(5, 10000, 'voice'), true);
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

test('MONITOREO usa el plazo autorizado de 5 s o la duración de voz y descarta movimiento caducado', async t => {
  const controller = fixture(t);
  const observer = fixture(t);
  await controller.open();
  await observer.open(-20000);
  controller.sync.arm();
  assert.equal(controller.sync.send(5, 10000, 'gestures'), false);
  assert.equal(controller.sync.send(1, 5000, 'sensors'), true);
  await settle();
  assert.deepEqual(controller.writes[0].physical, { duracion_ms: 5000, modalidad: 'sensores' });
  const forward = controller.movement(1, -35, { duracion_ms: 5000 });
  controller.respond(0, forward);
  await settle();
  controller.clock(35);
  for (const tab of [controller, observer]) {
    tab.event(forward);
    tab.event(forward);
    assert.deepEqual(tab.poses.map(([code, options]) => [code, options.durationMs]), [[1, 4965]]);
    tab.event(tab.movement(0, -20));
  }
  observer.event(observer.movement(2, -25, { duracion_ms: 5000 }));
  assert.equal(observer.poses.length, 2);
  observer.event(observer.movement(5, -10, { duracion_ms: 10000 }));
  observer.event(observer.movement(2, -5, { duracion_ms: 3000 }));
  assert.deepEqual(observer.poses.slice(2).map(([code, options]) => [code, options.durationMs]), [[5, 9990], [2, 2995]]);
  observer.event(observer.movement(1));
  assert.match(observer.state().phase, /no informó su duración/);
  const delayed = fixture(t);
  await delayed.open(-31000);
  delayed.event(delayed.movement(1, -6000, { duracion_ms: 5000 }));
  assert.equal(delayed.poses.length, 0);
  assert.equal(delayed.stops(), 1);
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
  f.event(f.movement(2, 150, { duracion_ms: 3000 }));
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
  f.event(f.movement(2, 2, { duracion_ms: 5000 }));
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

test('laptop y observador requieren ACK físico y STOP físico se adelanta al POST en vuelo', async t => {
  const dispatch = { ...inhibited, estado: 'disponible_con_ack', protocolo_dispositivo: 'iot43-e1', dispositivo_listo: true };
  const control = fixture(t, { dispatch, physicalBuyer: true });
  const monitor = fixture(t, { dispatch });
  await control.open();
  await monitor.open();
  assert.equal(monitor.sync.arm(), false);
  assert.equal(await control.sync.arm(), true);
  assert.equal(control.sync.send(64, 300, 'manual'), false);
  assert.deepEqual(control.writes, []);
  assert.equal(control.sync.send(5, 10000, 'voice'), true);
  await settle();
  assert.deepEqual(control.writes[0].physical, { permiso_control: control.permit, duracion_ms: 10000, modalidad: 'voz' });
  const logical = control.movement(5, 0, { fisico: true, id_evento: 'b'.repeat(32) });
  const status = (kind, code, match, offset) => ({
    id_evento: kind + offset, id_vehiculo: vehicle, id_movimiento: match, codigo: code,
    duracion_ms: code === 0 ? 0 : 10000, tipo_evento: kind, timestamp: date(offset),
  });
  for (const tab of [control, monitor]) {
    tab.event(logical);
    tab.event(status('despachado', 5, logical.id_evento, 1));
    tab.event(status('ack_dispositivo', 5, 'c'.repeat(32), 2));
    assert.equal(tab.poses.length, 0);
    tab.event(status('ack_dispositivo', 5, logical.id_evento, 3));
    assert.equal(tab.poses.length, 1);
    assert.match(tab.state().phase, /ACK recibido/);
  }
  control.sync.stop();
  assert.deepEqual(control.writes.map(item => item.id), [commandId(5), commandId(0)]);
  control.respond(0, logical);
  const stopped = control.movement(0, 4, { fisico: true, id_evento: 'd'.repeat(32) });
  control.event(stopped);
  control.event(status('ack_dispositivo', 0, stopped.id_evento, 5));
  control.respond(1, stopped);
  await settle();
  assert.match(control.state().phase, /Salida reportada en cero/);
  control.socket('disconnected');
  assert.deepEqual(control.leases, ['adquirir', 'liberar ' + control.permit]);
  assert.equal(monitor.sync.armed(), false);
});

test('una orden propia sustituida no oculta el ACK de la misma dirección y STOP descarta un ACK tardío', async t => {
  const dispatch = { ...inhibited, estado: 'disponible_con_ack',
    protocolo_dispositivo: 'iot43-e1', dispositivo_listo: true };
  const owner = fixture(t, { dispatch, physicalBuyer: true });
  const monitor = fixture(t, { dispatch });
  await owner.open();
  await monitor.open();
  await owner.sync.arm();
  assert.equal(owner.sync.send(5), false);
  owner.sync.send(5, 5000);
  await settle();
  owner.sync.send(2, 5000);
  owner.sync.send(5, 5000);
  owner.respond(0, owner.movement(5));
  await settle();
  const move = owner.movement(5, 10, { fisico: true, duracion_ms: 4980 });
  const ack = { id_vehiculo: vehicle, tipo_evento: 'ack_dispositivo', id_evento: 'ack',
    id_movimiento: move.id_evento, codigo: 5, duracion_ms: 4980, timestamp: date(11) };
  for (const tab of [owner, monitor]) {
    tab.event(move);
    tab.event(ack);
    tab.event(ack);
    assert.deepEqual(tab.poses.map(([code, options]) => [code, options.durationMs]), [[5, 4980]]);
    tab.event(tab.movement(2, 12, { fisico: true, duracion_ms: 4980 }));
    tab.event(tab.movement(0, 13, { fisico: true, duracion_ms: 0 }));
    tab.event({ ...ack, id_evento: 'stop-signed', id_movimiento: '0-13', codigo: 0, duracion_ms: 0, timestamp: date(15) });
    tab.event({ ...ack, id_evento: 'late', id_movimiento: '2-12', codigo: 2, timestamp: date(14) });
    assert.deepEqual(tab.poses.map(([code]) => code), [5, 0]);
  }
  owner.respond(1, move);
  await settle();
});

test('CONTROL y MONITOREO animan el ACK aun si la respuesta REST de CONTROL falla después', async t => {
  const dispatch = { ...inhibited, estado: 'disponible_con_ack',
    protocolo_dispositivo: 'iot43-e1', dispositivo_listo: true };
  const owner = fixture(t, { dispatch, physicalBuyer: true });
  const monitor = fixture(t, { dispatch });
  await owner.open();
  await monitor.open();
  await owner.sync.arm();
  owner.sync.send(5, 5000);
  await settle();
  const move = owner.movement(5, 5, { fisico: true });
  const ack = { id_vehiculo: vehicle, tipo_evento: 'ack_dispositivo', id_evento: 'ack-owner',
    id_movimiento: move.id_evento, codigo: 5, duracion_ms: 4950, timestamp: date(7) };
  for (const tab of [owner, monitor]) {
    tab.event(move);
    tab.event(ack);
  }
  const stops = owner.stops();
  owner.writes[0].reject(Object.assign(new Error('timeout'), { kind: 'timeout' }));
  await settle();
  assert.deepEqual(owner.poses, monitor.poses);
  assert.deepEqual(owner.poses[0].slice(0, 2), [5, { durationMs: 4950 }]);
  assert.equal(owner.sync.armed(), true);
  assert.equal(owner.stops(), stops);
  assert.equal(monitor.writes.length, 0);
});

for (const delayStopResponse of [false, true]) {
  test(delayStopResponse ? 'un REST atrasado de STOP no corta la dirección siguiente'
    : 'STOP conserva el turno si el ACK llega después del timeout REST', async t => {
    const dispatch = { ...inhibited, estado: 'disponible_con_ack',
      protocolo_dispositivo: 'iot43-e1', dispositivo_listo: true };
    const owner = fixture(t, { dispatch, physicalBuyer: true });
    const monitor = fixture(t, { dispatch });
    await owner.open();
    await monitor.open();
    await owner.sync.arm();
    const evidence = (type, record, time, duration) => ({
      tipo_evento: type, id_vehiculo: vehicle, id_movimiento: record.id_evento,
      id_evento: record.id_evento + '-' + type, codigo: record.codigo,
      timestamp: date(time), duracion_ms: duration,
    });
    const move = owner.movement(1, 2, { fisico: true });
    const stopped = owner.movement(0, 11, { fisico: true });
    const turn = owner.movement(5, 22, { fisico: true });
    const forwardAck = evidence('ack_dispositivo', move, 4, 5000);
    const stopAck = evidence('ack_dispositivo', stopped, 14, 0);
    const turnAck = evidence('ack_dispositivo', turn, 24, 4200);
    owner.sync.send(1, 5000, 'gestures');
    await settle();
    owner.event(move);
    owner.event(forwardAck);
    // The monitor misses the registered order and receives the ACK before dispatch.
    monitor.event(forwardAck);
    monitor.event(evidence('despachado', move, 3, 5000));
    owner.respond(0, move);
    await settle();
    owner.sync.stop();
    owner.sync.stop();
    assert.equal(owner.sync.stopping(), true);
    assert.equal(owner.sync.send(5, 5000, 'gestures'), false);
    assert.equal(owner.writes.length, 2);
    if (!delayStopResponse) {
      owner.writes[1].reject(Object.assign(new Error('timeout'), { kind: 'timeout' }));
      await settle();
      assert.equal(owner.sync.armed(), true);
      assert.equal(owner.sync.stopping(), true);
    }
    monitor.event(stopped);
    owner.event(stopAck);
    owner.event(evidence('despachado', stopped, 12, 0));
    monitor.event(stopAck);
    assert.equal(owner.sync.stopping(), true);
    owner.event(stopped);
    assert.equal(owner.sync.stopping(), false);
    owner.sync.send(5, 5000, 'gestures');
    await settle();
    assert.equal(owner.writes.length, 3);
    owner.event(turn);
    owner.event(turnAck);
    monitor.event(turnAck);
    monitor.event(turn);
    if (delayStopResponse) {
      owner.writes[1].reject(Object.assign(new Error('timeout'), { kind: 'timeout' }));
      await settle();
      assert.equal(owner.sync.armed(), true);
    }
    for (const item of [owner, monitor]) {
      item.event({ ...stopAck, id_evento: 'stop-duplicado' });
      item.event({ ...forwardAck, id_evento: 'ack-obsoleto' });
      assert.deepEqual(item.poses.map(([code, options]) => [code, options.durationMs]), [[1, 5000], [0, 0], [5, 4200]]);
    }
    assert.equal(monitor.writes.length, 0);
    assert.deepEqual(owner.leases, ['adquirir']);
    owner.respond(2, turn);
    await settle();
  });
}
