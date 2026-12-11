import { expect, test } from '@playwright/test';
import { FIST, INDEX, hand } from './twin-gesture-fixture.js';

test.use({ launchOptions: {
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--enable-unsafe-swiftshader'],
} });

const base = 'http://127.0.0.1:8043';
const path = '/plataforma/vehiculos/4';
const dispatch = { estado: 'inhibido', demo_original: false, demo_original_pendiente: false };
const catalog = [{ id_comando: 42, codigo: 1, nombre: 'AVANZAR' },
  { id_comando: 87, codigo: 0, nombre: 'DETENER' }]
  .map(row => ({ ...row, id_vehiculo: 4, activo: true, descripcion: null }));

test('beta opera en REAL lógico, muestra registros y conserva el canvas al pasar a MONITOREO', async ({ page }) => {
  const posts = [];
  const sockets = [];
  let tickets = 0;
  let status = dispatch;
  let stored = [];
  const frame = (code, time = new Date().toISOString()) => ({
    id_evento: 'test-' + code + time, tipo_evento: 'movimiento', id_vehiculo: 4,
    id_comando: code === 1 ? 42 : 87, comando: code === 1 ? 'AVANZAR' : 'DETENER',
    codigo: code, timestamp: time, conectado: false, origen: 'API',
  });
  const initial = { tipo_evento: 'estado_actual', id_vehiculo: 4, comando: null, codigo: null,
    timestamp: null, estado: null };
  await page.route(base + '/**', async route => {
    const url = new URL(route.request().url());
    const pathname = url.pathname;
    const routes = {
      '/': { status: 'ok', service: 'FastAPI', environment: 'development' },
      '/health/database': { status: 'ok', database: 'available' },
      '/voice/health': { status: 'ok', providers: { groq: { configurado: true, conectividad: 'respuesta_observada' } } },
      '/plataforma/catalogo': { modelos: [], unidades: [] },
      '/plataforma/sesion': { rol: 'usuario', token: 'doble', nombre: 'Comprador',
        vence: new Date(Date.now() + 60000).toISOString() },
      '/plataforma/vehiculos': [{ id_vehiculo: 4, nombre: 'Montacargas de prueba' }],
      [path + '/despacho']: status, [path + '/comandos']: catalog,
      [path + '/estado']: null, [path + '/historial']: stored, [path + '/demos']: [],
    };
    if (pathname === path + '/ticket') {
      tickets += 1;
      return route.fulfill({ status: 201, json: { ticket: 't'.repeat(42) + tickets } });
    }
    if (pathname === path + '/movimientos') {
      expect(route.request().headers().authorization).toBe('Bearer doble');
      const body = route.request().postDataJSON();
      posts.push(body);
      const event = { ...frame(body.id_comando === 42 ? 1 : 0), duracion_ms: body.duracion_ms };
      if (event.codigo !== 0) stored = [{ id_historial: 998, id_vehiculo: 4, codigo: 1, comando: 'AVANZAR',
        fecha_hora: event.timestamp, origen: 'API' }];
      else sockets.at(-1)?.send(JSON.stringify(event));
      return route.fulfill({ json: { ...event, resultado: 'ok', fecha_actualizacion: event.timestamp } });
    }
    if (Object.hasOwn(routes, pathname)) {
      if (routes[pathname] === null) return route.fulfill({ contentType: 'application/json', body: 'null' });
      return route.fulfill({ json: routes[pathname] });
    }
    return route.abort();
  });
  // Playwright's WebSocket mock negotiates the first protocol requested by the client.
  await page.routeWebSocket('ws://127.0.0.1:8043/plataforma/ws/vehiculos/4', ws => {
    sockets.push(ws);
    ws.send(JSON.stringify(initial));
  });
  await page.goto('/control-iot-u4/#cuenta');
  await page.getByLabel('Correo', { exact: true }).fill('comprador@example.test');
  await page.getByLabel('Contraseña', { exact: true }).fill('fixture');
  await page.getByRole('button', { name: 'Iniciar sesión' }).click();
  const mode = page.getByLabel('Modo del gemelo', { exact: true });
  const state = page.locator('[data-twin-state]');
  const arm = page.getByRole('button', { name: 'Iniciar registro' });
  const canvas = await page.locator('.twin-canvas canvas').elementHandle();
  expect(await mode.inputValue()).toBe('demo');
  expect(tickets).toBe(0);
  await mode.selectOption('logical');
  await expect(arm).toBeEnabled();
  expect(posts).toEqual([]);
  await expect(page.locator('[data-real-device]')).toContainText('Despacho inhibido');
  await expect(page.locator('[data-real-groq]')).toHaveText('Respuesta observada');
  await arm.click();
  const forward = page.locator('[data-command="AVANZAR"]');
  await page.locator('#joystick').focus();
  await page.keyboard.down('ArrowUp');
  await expect(page.locator('[data-real-status]')).toContainText('Esperando evento WSS');
  await expect(state).toHaveText('Detenido');
  const event = { ...frame(1, stored[0].fecha_hora), duracion_ms: posts[0].duracion_ms };
  sockets[0].send(JSON.stringify(event));
  sockets[0].send(JSON.stringify(event));
  await expect(page.locator('[data-real-status]')).toContainText('Pose estimada');
  await expect(state).toHaveText('Avanzar');
  await page.locator('#stop').click();
  await page.keyboard.up('ArrowUp');
  await expect(state).toHaveText('Detenido');
  await expect.poll(() => posts).toHaveLength(2);
  expect(posts[0]).toMatchObject({ id_comando: 42, modalidad: 'manual' });
  expect(posts[0].duracion_ms).toBeGreaterThan(1000);
  expect(posts[0].duracion_ms).toBeLessThanOrEqual(5000);
  expect(posts[0]).not.toHaveProperty('permiso_control');
  expect(posts[1]).toEqual({ id_comando: 87 });
  await expect(page.locator('[data-twin-last]')).toHaveText('Detener');
  sockets[0].close();
  await expect(arm).toBeVisible();
  await expect.poll(() => tickets).toBe(2);
  await expect(arm).toBeEnabled();
  await expect(state).toHaveText('Detenido');
  await page.getByRole('link', { name: 'Monitoreo', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Monitoreo del gemelo' })).toBeVisible();
  expect(await canvas.evaluate(node => node === document.querySelector('#twin-monitor-host canvas'))).toBe(true);
  await expect(page.locator('[data-real-history]')).toContainText('Avanzar');
  await expect(page.locator('[data-real-events] li', { hasText: 'Avanzar' })).toHaveCount(1);
  await page.getByRole('link', { name: 'Control', exact: true }).first().click();
  await arm.click();
  status = { ...dispatch, estado: 'sin_dispositivo' };
  await forward.click();
  await expect(page.locator('[data-arm-status]')).toHaveText('Registro detenido');
  await expect(page.locator('[data-real-device]')).toHaveText('Sin dispositivo conectado');
  expect(posts).toHaveLength(2);
  await mode.selectOption('demo');
  await expect(page.locator('#ws-indicator strong')).toHaveText('No requerido');
  await expect(forward).toBeEnabled();
});

for (const socketTurns of [false, true]) {
test(`comprador y MONITOREO correlacionan ACK físico con renovación ${socketTurns ? 'WSS' : 'HTTP 4.3'}`, async ({ page, browser }) => {
  await page.setViewportSize({ width: 393, height: 780 });
  const monitor = await browser.newPage();
  const unit = '/plataforma/vehiculos/1';
  const permit = 'p'.repeat(43);
  const sockets = [];
  const posts = [];
  const registered = [];
  const renewedAt = [];
  let droppedRenewal = false;
  let fallbackRenewals = 0;
  let slowRenewals = false;
  let slowRenewalsCompleted = 0;
  let measuredProfile;
  const commandCatalog = [...catalog,
    { id_comando: 48, codigo: 8, nombre: 'DERECHA', activo: true, descripcion: null },
    { id_comando: 144, codigo: 64, nombre: 'DEMO_ORIGINAL', activo: true, descripcion: null }]
    .map(row => ({ ...row, id_vehiculo: 1 }));
  const timestamp = () => new Date().toISOString();
  const share = event => { for (const socket of [sockets[0], sockets.at(-1)]) socket.send(JSON.stringify(event)); };
  const sign = index => {
    const record = registered[index];
    share({ tipo_evento: 'ack_dispositivo', id_evento: record.id_evento + '-ack',
      id_movimiento: record.id_evento, id_vehiculo: 1, codigo: record.codigo,
      duracion_ms: posts[index].duracion_ms, timestamp: timestamp() });
  };
  const initial = { tipo_evento: 'estado_actual', id_vehiculo: 1, comando: null, codigo: null,
    timestamp: null, estado: null, turno_fisico_wss: socketTurns };
  async function open(tab, observing) {
    await tab.context().route(base + '/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === '/voice/lab/health') return route.fallback();
      const result = {
        '/': { status: 'ok', service: 'FastAPI', environment: 'development' },
        '/health/database': { status: 'ok', database: 'available' },
        '/voice/health': { status: 'ok', providers: { groq: { configurado: true, conectividad: 'respuesta_observada' } } },
        '/plataforma/catalogo': { modelos: [], unidades: [] },
        '/plataforma/sesion': { rol: 'usuario', token: observing ? 'observador-fixture' : 'control-fixture',
          nombre: 'Comprador', vence: new Date(Date.now() + 120000).toISOString() },
        '/plataforma/vehiculos': [{ id_vehiculo: 1, nombre: 'RC-IOT-001' }],
        [unit + '/despacho']: { ...dispatch, estado: 'disponible_con_ack', protocolo_dispositivo: 'iot43-e1',
          dispositivo_listo: true, demo_original: true },
        [unit + '/comandos']: commandCatalog, [unit + '/historial']: [],
        [unit + '/demos']: [
          { id_demo: 1, id_vehiculo: 1, nombre: 'DEMO RC - Prueba 4.3', activo: true, descripcion: null },
          { id_demo: 2, id_vehiculo: 1, nombre: 'Otro recorrido', activo: true, descripcion: null },
        ],
      };
      if (pathname === unit + '/estado') return route.fulfill({ contentType: 'application/json', body: 'null' });
      if (pathname === unit + '/ticket') return route.fulfill({ status: 201, json: { ticket: 'v'.repeat(43) } });
      if (pathname === unit + '/armado') {
        expect(observing).toBe(false);
        if (route.request().method() === 'DELETE') return route.fulfill({ status: 204 });
        if (route.request().postDataJSON().permiso_control) {
          renewedAt.push(Date.now());
          if (socketTurns) {
            fallbackRenewals++;
            if (measuredProfile) {
              await new Promise(resolve => setTimeout(resolve, measuredProfile.httpRtt));
              return route.abort('failed').catch(() => {});
            }
            if (slowRenewals && droppedRenewal) {
              await new Promise(resolve => setTimeout(resolve, 1120));
            }
          }
          if (slowRenewals && !socketTurns) {
            await new Promise(resolve => setTimeout(resolve, 1600));
            slowRenewalsCompleted++;
          }
        }
        return route.fulfill({ json: { permiso_control: permit } });
      }
      if (pathname === unit + '/movimientos') {
        expect(observing).toBe(false);
        const body = route.request().postDataJSON();
        posts.push(body);
        const { codigo, nombre } = commandCatalog.find(command => command.id_comando === body.id_comando);
        const event = { id_evento: posts.length.toString(16).padStart(32, '0'), id_comando: body.id_comando,
          tipo_evento: 'movimiento', id_vehiculo: 1, codigo, comando: nombre,
          fisico: true, timestamp: timestamp(), conectado: false, origen: 'API' };
        registered.push(event);
        share(event);
        return route.fulfill({ json: { ...event, resultado: 'ok', fecha_actualizacion: event.timestamp } });
      }
      if (Object.hasOwn(result, pathname)) return route.fulfill({ json: result[pathname] });
      return route.abort();
    });
    await tab.routeWebSocket('ws://127.0.0.1:8043/plataforma/ws/vehiculos/1', socket => {
      sockets.push(socket);
      socket.send(JSON.stringify(initial));
      socket.onMessage(async raw => {
        expect(observing).toBe(false);
        expect(socketTurns).toBe(true);
        const message = JSON.parse(raw);
        const acquiring = message.tipo === 'turno_adquirir';
        if (!acquiring) {
          expect(message.permiso_control).toBe(permit);
          renewedAt.push(Date.now());
        }
        const measured = !acquiring && measuredProfile?.replies[measuredProfile.requests++];
        const elapsed = acquiring ? 350 : measured?.[0] ?? (renewedAt.length % 2 ? 75 : 390);
        const response = { tipo_evento: 'turno_fisico', id_vehiculo: 1, intento: message.intento,
          resultado: 'ok', permiso_control: permit, vigencia_ms: acquiring ? 3150 : measured?.[1] ?? 3500,
          procesamiento_ms: measured ? 0 : elapsed };
        const lapse = !acquiring && slowRenewals && !droppedRenewal;
        if (slowRenewals) slowRenewalsCompleted++;
        if (lapse) {
          droppedRenewal = true;
          return;
        }
        await new Promise(resolve => setTimeout(resolve, elapsed));
        socket.send(JSON.stringify(response));
      });
    });
    await tab.goto('/control-iot-u4/#cuenta');
    await tab.getByLabel('Correo', { exact: true }).fill('comprador@example.test');
    await tab.getByLabel('Contraseña', { exact: true }).fill('fixture');
    await tab.getByRole('button', { name: 'Iniciar sesión' }).click();
    await tab.getByLabel('Modo del gemelo', { exact: true }).selectOption('logical');
    await expect(tab.locator('#ws-indicator strong')).toHaveText('En línea');
    if (observing) await tab.getByRole('link', { name: 'Monitoreo', exact: true }).first().click();
  }
  try {
    test.setTimeout(90000);
    await open(monitor, true);
    await open(page, false);
    await expect(page.getByRole('button', { name: 'Iniciar registro' })).toBeDisabled();
    const mode = page.getByLabel('Modo del gemelo', { exact: true });
    const arm = page.getByRole('button', { name: 'Habilitar control físico' });
    const stop = page.locator('#stop');
    await expect(mode).toBeInViewport();
    await mode.selectOption('physical');
    await expect(arm).toBeInViewport();
    await expect(stop).toBeInViewport();
    const modality = page.getByLabel('Modalidad', { exact: true });
    await page.route('**/vendor/mediapipe/vision_bundle.mjs', route => route.fulfill({
      contentType: 'text/javascript',
      body: `export const FilesetResolver = { forVisionTasks: async () => ({}) };
        export const HandLandmarker = { createFromOptions: async () => ({
          detectForVideo() {
            const hands = window.hands || [];
            return { landmarks: hands.map(h => h.landmarks), worldLandmarks: hands.map(h => h.world),
              handedness: hands.map(h => [{ categoryName: h.label, score: h.score }]) };
          }, close() {}
        }) };`,
    }));
    await modality.selectOption('gestures');
    await page.getByRole('button', { name: 'Activar cámara' }).click();
    const video = page.locator('[data-twin-panel="gestures"] video');
    await expect(video).toBeVisible();
    const aspect = await video.evaluate(node => node.videoWidth / node.videoHeight);
    const right = hand('Right', FIST, { aspect });
    const left = hand('Left', FIST, { aspect });
    const up = hand('Right', INDEX, { aspect });
    const across = hand('Right', INDEX, { aspect, direction: 90 });
    const gestureStatus = page.locator('[data-twin-panel="gestures"] [role="status"]');
    const feed = hands => page.evaluate(value => { window.hands = value; }, hands);
    await page.getByRole('button', { name: 'Calibrar manos' }).click();
    for (const [index, pose] of [right, left, up, across].entries()) {
      await feed([pose]);
      if (index < 3) await expect(gestureStatus).toContainText(`Paso ${index + 2}/4`);
    }
    await expect(gestureStatus).toContainText('Calibración lista. Habilita');
    expect(posts).toHaveLength(0);
    const heartbeat = page.waitForEvent('worker');
    if (socketTurns) {
      await page.evaluate(() => {
        const send = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function (message, ...args) {
          if (message.type === 'pulse' && window.delayTurnPulse) {
            if (message.probe === undefined) return;
            window.delayTurnPulse = false;
            window.turnProbeConfirmed = true;
          }
          return send.call(this, message, ...args);
        };
      });
    }
    await arm.click();
    await expect(page.locator('[data-arm-status]')).toHaveText('Control habilitado');
    await heartbeat;
    await expect.poll(() => renewedAt.length).toBeGreaterThan(0);
    const [from, to] = await page.evaluate(() => {
      const start = Date.now();
      while (Date.now() - start < 1350) { /* synchronous inference stall */ }
      return [start, Date.now()];
    });
    if (socketTurns) await expect.poll(() => fallbackRenewals).toBeGreaterThan(0);
    else await expect.poll(() => renewedAt.some(time => time >= from && time < to)).toBe(true);
    if (socketTurns) {
      for (const [httpRtt, replies] of [
        [854, [[159, 3143], [754, 2492], [1004, 2744]]],
        [1060, [[403, 3350], [757, 2704], [1003, 2962]]],
      ]) {
        const before = fallbackRenewals;
        const profile = measuredProfile = { httpRtt, replies, requests: 0 };
        await expect.poll(() => profile.requests).toBeGreaterThan(3);
        expect(fallbackRenewals).toBeGreaterThan(before);
        await expect(page.locator('[data-arm-status]')).toHaveText('Control habilitado');
        expect(posts).toHaveLength(0);
      }
      measuredProfile = undefined;
    }
    await feed([left, right]);
    await expect(gestureStatus).toContainText('DETENER');
    await feed([left, up]);
    await expect.poll(() => posts.map(item => item.id_comando)).toEqual([42]);
    sign(0);
    await feed([left, right]);
    await expect.poll(() => posts.map(item => item.id_comando)).toEqual([42, 87]);
    await feed([left, across]);
    await expect(gestureStatus).toContainText('pendiente de confirmación');
    expect(posts).toHaveLength(2);
    sign(1);
    await expect.poll(() => posts.map(item => item.id_comando)).toEqual([42, 87, 48]);
    await monitor.evaluate(() => {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    sign(2);
    await expect(page.locator('[data-twin-state]')).toHaveText('Derecha');
    await monitor.evaluate(() => {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await expect(monitor.locator('[data-twin-state]')).toHaveText('Derecha');
    await feed([left]);
    await expect.poll(() => posts.map(item => item.id_comando)).toEqual([42, 87, 48, 87]);
    sign(3);
    await expect(page.locator('[data-arm-status]')).toHaveText('Control habilitado');
    await expect(video).toBeVisible();
    if (socketTurns) await page.evaluate(() => { window.delayTurnPulse = true; });
    slowRenewals = true;
    let releaseHealth;
    await page.route('**/voice/lab/health', async route => {
      await new Promise(resolve => { releaseHealth = resolve; });
      await route.fulfill({ json: { status: 'ok', providers: { groq: { configurado: true } } } });
    });
    await modality.selectOption('voice');
    await expect(page.locator('[data-voice-health]')).toContainText('Comprobando');
    const due = renewedAt.length;
    await expect.poll(() => renewedAt.length).toBeGreaterThan(due);
    await expect(page.locator('[data-arm-status]')).toHaveText('Control habilitado');
    releaseHealth();
    await expect(page.locator('[data-record]')).toBeEnabled();
    await expect.poll(() => slowRenewalsCompleted).toBeGreaterThanOrEqual(2);
    if (socketTurns) {
      expect(droppedRenewal).toBe(true);
      await expect.poll(() => page.evaluate(() => window.turnProbeConfirmed)).toBe(true);
    }
    await expect(page.locator('[data-arm-status]')).toHaveText('Control habilitado');
    await page.evaluate(() => {
      const media = navigator.mediaDevices;
      const request = media.getUserMedia.bind(media);
      media.getUserMedia = constraints => new Promise(resolve => {
        window.finishMicPrompt = () => {
          delete document.hidden;
          document.dispatchEvent(new Event('visibilitychange'));
          resolve();
        };
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      }).then(() => request(constraints));
    });
    await page.locator('[data-record]').click();
    await expect(page.locator('[data-voice-status]')).toHaveText('Solicitando micrófono…');
    const micRenewal = renewedAt.length;
    await expect.poll(() => renewedAt.length).toBeGreaterThan(micRenewal);
    await expect(page.locator('[data-arm-status]')).toHaveText('Control habilitado');
    await page.evaluate(() => window.finishMicPrompt());
    await expect(page.locator('[data-finish-recording]')).toBeEnabled();
    await expect(page.locator('[data-arm-status]')).toHaveText('Control habilitado');
    await modality.selectOption('manual');
    await expect(page.getByText('RC-IOT-001 · Unidad 1')).toBeVisible();
    const route = page.getByLabel('Recorrido guardado', { exact: true });
    await expect(route).toContainText('DEMO RC - Prueba 4.3');
    await expect(route).toContainText('Otro recorrido');
    await expect(page.getByRole('button', { name: 'Ejecutar recorrido en el vehículo' })).toBeDisabled();
    await route.selectOption('1');
    await expect(page.getByRole('button', { name: 'Ejecutar recorrido en el vehículo' })).toBeEnabled();
    expect(posts).toHaveLength(4);
    await page.locator('#joystick').focus();
    await page.keyboard.down('ArrowUp');
    await expect.poll(() => posts.length).toBe(5);
    expect(posts[4]).toMatchObject({ id_comando: 42, permiso_control: permit, modalidad: 'manual' });
    expect(posts[4].duracion_ms).toBeLessThanOrEqual(5000);
    await expect(monitor.locator('[data-real-events]')).toContainText('Avanzar');
    await expect(monitor.locator('[data-twin-last]')).toHaveText('Detener');
    sign(4);
    await expect(page.locator('[data-twin-last]')).toHaveText('Avanzar');
    await expect(monitor.locator('[data-twin-last]')).toHaveText('Avanzar');
    await expect(monitor.locator('[data-arm-status]')).toHaveText('Solo observación');
    await expect.poll(async () => parseFloat((await page.locator('[data-twin-time]').innerText()).replace(',', '.')))
      .toBeLessThan(3.7);
    await expect(page.locator('[data-twin-state]')).toHaveText('Avanzar');
    await expect(monitor.locator('[data-twin-state]')).toHaveText('Avanzar');
    await page.getByRole('button', { name: 'Restablecer vista' }).click();
    await expect(page.locator('#joystick')).toBeFocused();
    await expect(page.locator('[data-arm-status]')).toHaveText('Control habilitado');
    expect(posts).toHaveLength(5);
    await page.keyboard.up('ArrowUp');
    await expect.poll(() => posts.length).toBe(6);
    expect(posts[5].id_comando).toBe(87);
    sign(5);
    const original = page.locator('[data-command="DEMO_ORIGINAL"]');
    await expect(original).toBeEnabled();
    await original.click();
    await expect.poll(() => posts.length).toBe(7);
    expect(posts[6]).toMatchObject({ id_comando: 144, duracion_ms: 300, permiso_control: permit });
    sign(6);
    sign(6);
    for (const view of [page, monitor]) {
      await expect(view.locator('[data-twin-state]')).toHaveText('DEMO original estimada');
      const remaining = await view.locator('[data-twin-time]').innerText();
      expect(parseFloat(remaining.replace(',', '.'))).toBeGreaterThan(10);
    }
    if (socketTurns) {
      const renewedBeforeOriginal = renewedAt.length;
      for (const view of [page, monitor]) {
        await expect(view.locator('[data-twin-state]')).toHaveText('DEMO finalizada', { timeout: 18000 });
      }
      expect(renewedAt.length - renewedBeforeOriginal).toBeGreaterThan(10);
      await expect(page.locator('[data-arm-status]')).toHaveText('Control habilitado');
      expect(posts).toHaveLength(7);
      await original.click();
      await expect.poll(() => posts.length).toBe(8);
      sign(7);
    }
    await stop.click();
    const stopCount = socketTurns ? 9 : 8;
    await expect.poll(() => posts.length).toBe(stopCount);
    sign(stopCount - 1);
    await expect(page.locator('[data-twin-state]')).toHaveText('Detenido');
    await expect(monitor.locator('[data-twin-state]')).toHaveText('Detenido');
    sockets.at(-1).close();
    await expect(page.locator('[data-arm-status]')).toHaveText('Control desarmado');
  } finally {
    await monitor.close();
  }
});
}
