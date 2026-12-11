import { expect, test } from '@playwright/test';
import { FIST, INDEX, hand } from './twin-gesture-fixture.js';
import { observeHorn, readHorn } from './twin-horn-fixture.js';
import { useSensorFrameLoop } from './twin-sensor-fixture.js';

const path = '/control-iot-u4/';
const modality = page => page.getByLabel('Modalidad', { exact: true });
const state = page => page.locator('[data-twin-state]');
const stop = page => page.locator('#stop');
test.use({
  // Keep the desktop layout while reducing the GPU load of CI's software renderer.
  deviceScaleFactor: 0.5,
  launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--enable-unsafe-swiftshader'] },
});

async function open(page) {
  await page.goto(path);
  await expect(page.locator('.twin-canvas canvas')).toBeVisible();
  await expect(stop(page)).toBeEnabled();
}

function clickAndRead(button) {
  return button.evaluate(node => {
    node.click();
    const view = node.closest('.twin-console');
    return [view?.querySelector('[data-twin-state]').textContent, view?.querySelector('[data-twin-time]').textContent];
  });
}

test('CONTROL y MONITOREO comparten el canvas y mantienen el DEMO manual aislado', async ({ page, baseURL }) => {
  const traffic = [];
  page.on('request', request => {
    if (new URL(request.url()).origin !== baseURL || ['fetch', 'xhr'].includes(request.resourceType()) || request.method() !== 'GET') traffic.push(request.url());
  });
  page.on('websocket', socket => traffic.push(socket.url()));
  await open(page);
  await expect(page.getByText('Solo en pantalla', { exact: true })).toBeVisible();
  await expect(page.locator('#api-indicator strong')).toHaveText('No requerido');
  await expect(page.locator('[data-command="AVANZAR"]')).toBeInViewport();
  await page.locator('#joystick').focus();
  await page.keyboard.down('ArrowUp');
  await expect(state(page)).toHaveText('Avanzar');
  await page.keyboard.up('ArrowUp');
  await expect(state(page)).toHaveText('Detenido');
  expect((await clickAndRead(page.locator('[data-command="DEMO_ORIGINAL"]')))[0]).toBe('DEMO original estimada');
  await clickAndRead(page.locator('[data-command="DEMO_ORIGINAL"]'));
  await page.getByRole('button', { name: 'Restablecer vista' }).click();
  await expect(state(page)).toHaveText('DEMO original estimada');
  await expect(page.locator('.twin-events strong', { hasText: 'Demostración original' })).toHaveCount(1);
  expect((await clickAndRead(page.getByRole('button', { name: 'Simular recorrido' })))[0]).toBe('Recorrido de práctica');
  await stop(page).click();
  expect((await clickAndRead(page.locator('[data-command="AVANZAR_IZQUIERDA"]')))[0]).toBe('Avanzar a la izquierda');
  const canvas = await page.locator('.twin-canvas canvas').elementHandle();
  await page.getByRole('link', { name: 'Monitoreo', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Monitoreo del gemelo' })).toBeVisible();
  expect(await canvas.evaluate(node => node === document.querySelector('#twin-monitor-host canvas'))).toBeTruthy();
  await expect(state(page)).toHaveText('Detenido');
  await expect(page.locator('.twin-local-history .twin-events')).toContainText('Avanzar a la izquierda');
  await expect(modality(page)).toBeHidden();
  await page.getByRole('link', { name: 'Control', exact: true }).first().click();
  await expect(page.locator('#twin-control-host .twin-canvas canvas')).toBeVisible();
  expect(await canvas.evaluate(node => node === document.querySelector('#twin-control-host .twin-canvas canvas'))).toBeTruthy();
  expect(traffic).toEqual([]);
});

test('los visores independientes abren CONTROL con su modalidad y sin armar el turno', async ({ page }) => {
  const practices = [
    ['practica-5-1-cv-iot', 'gestures'],
    ['practica-5-2-sensores-iot', 'sensors'],
    ['practica-5-3-ia-iot', 'voice'],
  ];
  for (const [practice, mode] of practices) {
    await page.route(`**/${practice}/`, route => route.fulfill({
      contentType: 'text/html',
      body: `<script type="importmap">{"imports":{"three":"${path}vendor/three/three.module.js","three/addons/":"${path}vendor/three/addons/"}}</script>
        <script type="module" src="${path}assets/js/twin/twin-embed.js"></script>
        <section data-shared-twin><header><h2>Gemelo</h2></header><div data-twin-canvas></div><p data-twin-state></p>
        <button data-twin-reset type="button">Centrar</button></section>`,
    }));
    await page.goto(`/${practice}/`);
    await page.getByRole('button', { name: 'Abrir control físico' }).click();
    const dialog = page.getByRole('dialog', { name: 'Control físico supervisado' });
    const control = dialog.frameLocator('iframe');
    await expect(control.getByLabel('Modalidad', { exact: true })).toHaveValue(mode);
    await expect(control.getByLabel('Modo del gemelo')).toHaveValue('physical');
    await expect(control.getByRole('button', { name: 'Habilitar control físico' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Cerrar control físico' }).click();
    await expect(dialog).toBeHidden();
  }
});

test('joystick vence con la tecla mantenida y el claxon manual emite un solo pulso audiovisual', async ({ page }) => {
  await observeHorn(page);
  await open(page);
  await page.getByRole('button', { name: 'Restablecer vista' }).click();
  const horn = page.locator('[data-command="CLAXON"]');
  expect(await horn.evaluate(button => {
    button.click();
    const visible = !document.querySelector('.twin-claxon').hidden;
    button.click();
    return visible;
  })).toBe(true);
  await expect.poll(() => readHorn(page)).toMatchObject([{ visual: true, ended: true }]);
  const pulses = await readHorn(page);
  expect(pulses).toHaveLength(1);
  expect(pulses[0].stops[0] - pulses[0].time).toBeCloseTo(0.3);
  await expect(page.locator('.twin-claxon')).toBeHidden();
  await expect(page.locator('.twin-events strong', { hasText: 'Claxon' })).toHaveCount(1);
  await horn.evaluate(button => {
    button.click();
    document.querySelector('#stop').click();
  });
  const [, cancelled] = await readHorn(page);
  expect(cancelled.stops).toHaveLength(2);
  expect(cancelled.stops[1]).toBeLessThan(cancelled.stops[0]);
  await expect(page.locator('.twin-claxon')).toBeHidden();

  await page.locator('#joystick').focus();
  await page.keyboard.down('ArrowUp');
  await expect(state(page)).toHaveText('Avanzar');
  await expect(state(page)).toHaveText('Orden vencida', { timeout: 7500 });
  await expect(page.locator('[data-twin-last]')).toHaveText('Detener');
  await page.keyboard.down('ArrowUp');
  await expect(state(page)).toHaveText('Orden vencida');
  await page.keyboard.down('ArrowRight');
  await expect(state(page)).toHaveText('Avanzar a la derecha');
  await page.keyboard.up('ArrowUp');
  await page.keyboard.up('ArrowRight');
  await expect(state(page)).toHaveText('Detenido');
});

test('voz graba audio multipart, exige confirmación y descarta resultados después de STOP o cambio', async ({ page }) => {
  await page.addInitScript(() => {
    window.voiceChunks = 0;
    const { start } = MediaRecorder.prototype;
    MediaRecorder.prototype.start = function (...args) {
      this.addEventListener('dataavailable', ({ data }) => {
        if (data.size > 0) window.voiceChunks++;
      });
      return start.apply(this, args);
    };
  });
  const reply = { valido: true, transcripcion: 'Avanza a la izquierda durante diez segundos', codigo: 5, duracion_ms: 10000 };
  let calls = 0;
  let release;
  await page.route('**/voice/lab/health', route => route.fulfill({ json: {
    status: 'ok', providers: { groq: { configurado: true } },
  } }));
  await page.route('**/voice/lab/interpret', async route => {
    const request = route.request();
    expect(request.method()).toBe('POST');
    expect(request.headers()['content-type']).toMatch(/^multipart\/form-data;/);
    const body = request.postDataBuffer().toString('latin1');
    expect(body).toContain('name="audio"; filename="voz.');
    expect(body).toMatch(/name="proveedor"\r\n\r\ngroq/);
    expect(body).toMatch(/name="modo"\r\n\r\nextendido/);
    if (++calls > 1) await new Promise(resolve => { release = resolve; });
    await route.fulfill({ json: reply }).catch(() => {});
  });
  await open(page);
  await modality(page).selectOption('voice');
  const record = page.getByRole('button', { name: 'Grabar audio', exact: true });
  const finish = page.getByRole('button', { name: 'Interpretar audio', exact: true });
  const confirm = page.getByRole('button', { name: 'Confirmar orden', exact: true });
  async function recordSample() {
    const chunks = () => page.evaluate(() => window.voiceChunks);
    const before = await chunks();
    await record.click();
    await expect(page.locator('[data-voice-countdown]')).toHaveText(/(?:0\.[1-9]|[1-9]\d*\.\d) s de audio/);
    await expect.poll(chunks).toBeGreaterThan(before);
    await finish.click();
  }
  await recordSample();
  await expect(confirm).toBeEnabled();
  await expect(state(page)).toHaveText('Detenido');
  expect(await clickAndRead(confirm)).toEqual(['Avanzar a la izquierda', '10.0 s']);
  await expect(confirm).toBeDisabled();
  await recordSample();
  await expect.poll(() => calls).toBe(2);
  await stop(page).click();
  release();
  await expect(state(page)).toHaveText('Detenido');
  await expect(confirm).toBeDisabled();
  await recordSample();
  await expect.poll(() => calls).toBe(3);
  await modality(page).selectOption('manual');
  release();
  await expect(state(page)).toHaveText('Detenido');
});

test('voz caída deja los mandos DEMO disponibles y marca la prueba textual', async ({ page }) => {
  await page.route('**/voice/lab/health', route => route.fulfill({ status: 503, json: {} }));
  await open(page);
  await modality(page).selectOption('voice');
  await expect(page.locator('[data-voice-health]')).toContainText('no disponible');
  await expect(page.locator('[data-record]')).toBeDisabled();
  await page.locator('[data-transcript]').fill('Retrocede durante tres segundos hacia la derecha');
  await page.locator('[data-propose]').click();
  await expect(page.locator('[data-voice-status]')).toContainText('Prueba textual limitada');
  await expect(page.locator('[data-confirm]')).toBeEnabled();
  await modality(page).selectOption('manual');
  await page.locator('[data-command="AVANZAR"]').click();
  await expect(state(page)).toHaveText('Avanzar');
});

test('el giroscopio calibra por muestras, requiere habilitación y se detiene al liberar', async ({ page }) => {
  await useSensorFrameLoop(page);
  await page.addInitScript(() => {
    Object.defineProperty(screen.orientation, 'type', { value: 'portrait-primary' });
    window.addEventListener('deviceorientation', event => {
      if (event.isTrusted) event.stopImmediatePropagation();
    }, true);
  });
  await open(page);
  await modality(page).selectOption('sensors');
  await page.getByRole('button', { name: 'Activar sensores' }).click();
  await page.evaluate(() => {
    window.sensorPose = [0, 0];
    window.sensorSamples = 0;
    window.setInterval(() => {
      const [beta, gamma] = window.sensorPose;
      const sample = new DeviceOrientationEvent('deviceorientation', { alpha: 0, beta, gamma });
      Object.defineProperty(sample, 'timeStamp', { value: performance.now() - 1 });
      window.dispatchEvent(sample);
      window.sensorSamples++;
    }, 40);
  });
  const orient = (beta, gamma, samples = 0) => page.evaluate(async ({ pose, samples }) => {
    window.sensorPose = pose;
    const target = window.sensorSamples + samples;
    while (window.sensorSamples < target) await new Promise(resolve => setTimeout(resolve, 20));
  }, { pose: [beta, gamma], samples });
  await page.getByRole('button', { name: 'Calibrar neutral' }).click();
  const hold = page.getByRole('button', { name: 'Mantén pulsado para mover' });
  const status = page.locator('[data-twin-panel="sensors"] [role=status]');
  await expect(hold).toBeEnabled();
  await hold.focus();
  await page.keyboard.down('Space');
  await expect(hold).toHaveAttribute('aria-pressed', 'true');
  await orient(-30, 20);
  await expect(state(page)).toHaveText('Avanzar a la derecha');
  await page.keyboard.up('Space');
  await expect(state(page)).toHaveText('Detenido');
  await page.setViewportSize({ width: 390, height: 844 });
  await orient(0, 0, 10);
  await expect(status).toHaveText('Calibrado. Mantén pulsada la habilitación.');
  await hold.scrollIntoViewIfNeeded();
  const touch = await page.context().newCDPSession(page);
  const box = await hold.boundingBox();
  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
  });
  await expect(hold).toHaveAttribute('aria-pressed', 'true');
  await orient(20, 0);
  await expect(state(page)).toHaveText('Retroceder');
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(state(page)).toHaveText('Detenido');
  await touch.detach();
  await modality(page).selectOption('manual');
  await orient(-30, 20, 10);
  await expect(state(page)).toHaveText('Detenido');
});

test.describe('cámara y gestos', () => {
  test('las cuatro etapas conservan las manos anatómicas y sólo habilitan sus órdenes', async ({ page }) => {
    test.setTimeout(45000);
    await observeHorn(page);
    await page.addInitScript(() => {
      const { clearRect, fillText } = CanvasRenderingContext2D.prototype;
      CanvasRenderingContext2D.prototype.clearRect = function (...args) {
        if (this.canvas.closest('.twin-hand-view')) window.handLabels = [];
        return clearRect.apply(this, args);
      };
      CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
        if (this.canvas.closest('.twin-hand-view')) window.handLabels.push(text);
        return fillText.call(this, text, ...args);
      };
    });
    await page.route('**/vendor/mediapipe/vision_bundle.mjs', route => route.fulfill({
      contentType: 'text/javascript',
      body: `export const FilesetResolver = { forVisionTasks: async () => ({}) };
        export const HandLandmarker = { createFromOptions: async () => ({
          detectForVideo() {
            const hands = window.hands || [];
            window.handFrames = (window.handFrames || 0) + 1;
            return { landmarks: hands.map(hand => hand.landmarks), worldLandmarks: hands.map(hand => hand.world),
              handedness: hands.map(hand => [{ categoryName: hand.label, score: hand.score }]) };
          }, close() { window.detectorClosed = true; }
        }) };`,
    }));
    await open(page);
    await modality(page).selectOption('gestures');
    await page.getByRole('button', { name: 'Activar cámara' }).click();
    await expect(page.getByRole('button', { name: 'Cerrar cámara' })).toBeVisible();
    const video = page.locator('[data-twin-panel="gestures"] video');
    const aspect = await video.evaluate(node => node.videoWidth / node.videoHeight);
    const right = hand('Right', FIST, { aspect });
    const left = hand('Left', FIST, { aspect });
    const up = hand('Right', INDEX, { aspect });
    const across = hand('Right', INDEX, { aspect, direction: 90 });
    const wrongUp = hand('Left', INDEX, { aspect });
    const wrongAcross = hand('Left', INDEX, { aspect, direction: 90 });
    const leftLights = hand('Left', 'EEFFF', { aspect });
    const rightLights = hand('Right', 'EEFFF', { aspect });
    const leftHorn = hand('Left', 'FFEEE', { aspect });
    const status = page.locator('[data-twin-panel="gestures"] [role=status]');
    const last = page.locator('[data-twin-last]');
    const feed = hands => page.evaluate(value => { window.hands = value; }, hands);
    const seen = () => page.evaluate(() => window.handLabels);
    const expectLabels = labels => expect.poll(seen).toEqual(labels);
    async function hold(hands) {
      const initial = await page.evaluate(() => window.handFrames);
      await feed(hands);
      await expect.poll(() => page.evaluate(() => window.handFrames)).toBeGreaterThan(initial + 13);
    }
    async function calibrate(challenge = false) {
      await page.getByRole('button', { name: 'Calibrar manos' }).click();
      const wrong = [left, right, wrongUp, wrongAcross];
      for (const [index, shape] of [right, left, up, across].entries()) {
        if (challenge) {
          await hold([wrong[index]]);
          await expectLabels([index === 1 ? 'Derecha' : 'Izquierda']);
          await expect(status).toContainText(`Paso ${index + 1}/4`);
          await expect(status).toContainText('Mano incorrecta');
          await expect(state(page)).toHaveText('Detenido');
        }
        await feed([shape]);
        await expectLabels([index === 1 ? 'Izquierda' : 'Derecha']);
        if (index < 3) await expect(status).toContainText(`Paso ${index + 2}/4`);
      }
      await expect(status).toContainText('Calibración lista');
    }
    await feed([left, right]);
    await expectLabels(['Izquierda', 'Derecha']);
    await calibrate(true);
    await calibrate();
    await hold([right, wrongAcross]);
    await expect(last).toHaveText('Detener');
    await feed([across, left]);
    await expectLabels(['Derecha', 'Izquierda']);
    await expect(page.locator('[data-hand-count]')).toHaveText('42 / 42 landmarks');
    await expect(last).toHaveText('Derecha');
    await expect(page.locator('[data-twin-time]')).toHaveText(/^[45]\.\d s$/);
    await page.getByLabel('Ver como espejo').uncheck();
    await expect(page.locator('.twin-hand-view')).not.toHaveClass(/mirrored/);
    await feed([left, across]);
    await expectLabels(['Izquierda', 'Derecha']);
    await hold([{ ...left, label: 'Right' }, { ...across, label: 'Left' }]);
    await expectLabels(['Lateralidad dudosa', 'Lateralidad dudosa']);
    await expect(status).toContainText('Lateralidad dudosa');
    await expect(state(page)).toHaveText('Detenido');
    await feed([right, left]);
    await expectLabels(['Derecha', 'Izquierda']);
    await hold([left, rightLights]);
    await expect(last).toHaveText('Detener');
    await feed([right, leftLights]);
    await expect(last).toHaveText('Luces');
    await feed([left]);
    await expectLabels(['Izquierda']);
    await expect(page.locator('[data-hand-count]')).toHaveText('21 / 42 landmarks');
    await expect(last).toHaveText('Detener');
    await feed([right, left]);
    await expectLabels(['Derecha', 'Izquierda']);
    await hold([right, left]);
    await hold([leftHorn, right]);
    await expect(last).toHaveText('Claxon');
    await expect.poll(() => readHorn(page)).toMatchObject([{ visual: true, ended: true }]);
    const pulses = await readHorn(page);
    expect(pulses).toHaveLength(1);
    expect(pulses[0].stops[0] - pulses[0].time).toBeCloseTo(0.3);
    await page.getByRole('button', { name: 'Cerrar cámara' }).click();
    await expect(video).toBeHidden();
    await page.getByRole('button', { name: 'Activar cámara' }).click();
    await expect(video).toBeVisible();
    await feed([right, left]);
    await expectLabels(['Derecha', 'Izquierda']);
    await expect(status).toContainText('Calibra antes de dar órdenes');
    await calibrate();
    await feed([left, across]);
    await expect(last).toHaveText('Derecha');
    await expect(state(page)).toHaveText('Orden vencida', { timeout: 7500 });
    await expect(last).toHaveText('Detener');
    await hold([left, across]);
    await expect(state(page)).toHaveText('Orden vencida');
    await feed([up, left]);
    await expect(last).toHaveText('Avanzar');
    await feed([left]);
    await expect(state(page)).toHaveText('Detenido', { timeout: 1200 });
    await modality(page).selectOption('manual');
    expect(await video.evaluate(node => node.srcObject === null)).toBeTruthy();
    expect(await page.evaluate(() => window.detectorClosed)).toBeTruthy();
  });
});
