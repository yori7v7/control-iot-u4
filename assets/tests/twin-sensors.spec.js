import { expect, test } from '@playwright/test';
import { observeHorn, readHorn } from './twin-horn-fixture.js';

const panel = page => page.locator('[data-twin-panel="sensors"]');
const hold = page => panel(page).getByRole('button', { name: 'Mantén pulsado para mover' });
const last = page => page.locator('[data-twin-last]');
const state = page => page.locator('[data-twin-state]');
const status = page => panel(page).getByRole('status');
const neutral = [0, 90, 0];
const rightTilt = [270, 70, 90];
const rollIn = [270, 35, 90];
const clockwise = [270, 1, 90];
const counterclockwise = [90, 0, -90];

test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 0.5, hasTouch: true,
  launchOptions: { args: ['--enable-unsafe-swiftshader'] } });

async function openSensors(page, { calibrate = true } = {}) {
  await page.addInitScript(() => {
    window.sensorScreen = 'portrait-primary';
    window.sensorPose = [0, 90, 0];
    window.sensorSamples = 0;
    window.absolute = false;
    Object.defineProperty(screen.orientation, 'type', { get: () => window.sensorScreen });
    window.addEventListener('deviceorientation', event => {
      if (event.isTrusted) event.stopImmediatePropagation();
    }, true);
    setInterval(() => {
      const [alpha, beta, gamma] = window.sensorPose;
      const sample = new DeviceOrientationEvent('deviceorientation', { alpha, beta, gamma, absolute: window.absolute });
      Object.defineProperty(sample, 'timeStamp', { value: performance.now() - 1 });
      window.dispatchEvent(sample);
      window.sensorSamples++;
    }, 45);
  });
  await page.goto('/control-iot-u4/');
  await page.getByLabel('Modalidad', { exact: true }).selectOption('sensors');
  if (calibrate) {
    await panel(page).getByRole('button', { name: 'Activar sensores' }).tap();
    await panel(page).getByRole('button', { name: 'Calibrar neutral' }).tap();
    await expect(hold(page)).toBeEnabled();
  }
}

const orient = (page, pose) => page.evaluate(value => { window.sensorPose = value; }, pose);
const screenChange = (page, type) => page.evaluate(value => {
  window.sensorScreen = value;
  screen.orientation.dispatchEvent(new Event('change'));
}, type);

async function samples(page, count) {
  const before = await page.evaluate(() => window.sensorSamples);
  await expect.poll(() => page.evaluate(() => window.sensorSamples)).toBeGreaterThanOrEqual(before + count);
}

async function arm(page) {
  await hold(page).focus();
  await page.keyboard.down('Space');
  await expect(hold(page)).toHaveAttribute('aria-pressed', 'true');
}

const countOrders = (page, label) => page.locator('.twin-events strong', { hasText: label }).count();

test('el volante corta la dirección, emite un pulso por giro y recupera neutral sin recalibrar', async ({ page }) => {
  test.setTimeout(40000);
  // Exercise fresh sensor samples and the real motion clock without software WebGL competing for CPU.
  await page.route('**/assets/js/twin/twin-renderer.js', route => route.fulfill({
    contentType: 'text/javascript',
    body: `export function createTwinRenderer(host, model, { onFrame }) {
      let pending = null;
      function invalidate() {
        if (pending !== null) return;
        pending = requestAnimationFrame(now => {
          pending = null;
          if (onFrame(now)) invalidate();
        });
      }
      return { invalidate, dispose: () => cancelAnimationFrame(pending) };
    }`,
  }));
  await observeHorn(page);
  await openSensors(page);
  await arm(page);
  await orient(page, rightTilt);
  await expect(last(page)).toHaveText('Derecha');
  await orient(page, rollIn);
  await expect(state(page)).toHaveText('Detenido');
  await expect(hold(page)).toHaveAttribute('aria-pressed', 'true');
  await screenChange(page, 'portrait-primary');
  await page.setViewportSize({ width: 390, height: 710 });
  await page.evaluate(() => {
    window.visualViewport?.dispatchEvent(new Event('resize'));
    window.dispatchEvent(new Event('orientationchange'));
  });
  await orient(page, clockwise);
  await expect(last(page)).toHaveText('Claxon');
  await samples(page, 19);
  expect(await countOrders(page, 'Claxon')).toBe(1);
  const pulses = await readHorn(page);
  expect(pulses).toHaveLength(1);
  expect(pulses[0]).toMatchObject({ visual: true, ended: true });
  expect(pulses[0].stops[0] - pulses[0].time).toBeCloseTo(0.5);
  await expect(hold(page)).toHaveAttribute('aria-pressed', 'true');
  await orient(page, neutral);
  await samples(page, 8);
  await orient(page, counterclockwise);
  await expect(last(page)).toHaveText('Luces');
  await samples(page, 16);
  expect(await countOrders(page, 'Luces')).toBe(1);
  await orient(page, neutral);
  await expect(last(page)).toHaveText('Detener');
  await expect(status(page)).toHaveText('Habilitado. Inclina o gira el teléfono.');
  await orient(page, [0, 70, 0]);
  await expect(last(page)).toHaveText('Avanzar');
  await expect(state(page)).toHaveText('Orden vencida', { timeout: 7500 });
  await expect(last(page)).toHaveText('Detener');
  await samples(page, 8);
  await expect(state(page)).toHaveText('Orden vencida');
  await orient(page, [90, 70, -90]);
  await expect(last(page)).toHaveText('Izquierda');
  await page.keyboard.up('Space');
  await expect(state(page)).toHaveText('Detenido');
  await expect(hold(page)).toHaveAttribute('aria-pressed', 'false');
});

test('el cambio real de pantalla detiene y exige neutral al regresar al mismo marco', async ({ page }) => {
  await openSensors(page);
  await arm(page);
  await orient(page, rightTilt);
  await expect(last(page)).toHaveText('Derecha');
  await screenChange(page, 'landscape-primary');
  await expect(state(page)).toHaveText('Detenido');
  await expect(hold(page)).toBeDisabled();
  await expect(hold(page)).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.up('Space');
  await screenChange(page, 'portrait-primary');
  await expect(status(page)).toContainText('Vuelve a neutral');
  await expect(hold(page)).toBeDisabled();
  await orient(page, neutral);
  await expect(hold(page)).toBeEnabled();
  await arm(page);
  await orient(page, [0, 70, 0]);
  await expect(last(page)).toHaveText('Avanzar');
  await screenChange(page, 'portrait-secondary');
  await expect(state(page)).toHaveText('Detenido');
  await expect(hold(page)).toBeDisabled();
  await expect(status(page)).toContainText('Calibra');
  await page.keyboard.up('Space');
});

test('los cuatro auxiliares táctiles funcionan sin habilitar sensores y no reanudan una dirección', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(screen.orientation, 'lock', { value: undefined });
  });
  await openSensors(page, { calibrate: false });
  await panel(page).getByRole('button', { name: 'Fijar vertical' }).tap();
  await expect(panel(page).locator('[data-portrait-note]')).toContainText('Desactiva la rotación automática');
  for (const [button, label] of [['Luces', 'Luces'], ['Velocidad', 'Velocidad'], ['Claxon', 'Claxon'], ['DEMO original', 'Demostración original']]) {
    const control = panel(page).getByRole('button', { name: button, exact: true });
    await expect(control).toBeEnabled({ timeout: 2500 });
    await control.tap();
    await expect(last(page)).toHaveText(label);
    expect(await countOrders(page, label)).toBe(1);
  }
  await page.locator('#stop').tap();
  await expect(state(page)).toHaveText('Detenido');
  await panel(page).getByRole('button', { name: 'Activar sensores' }).tap();
  await panel(page).getByRole('button', { name: 'Calibrar neutral' }).tap();
  await expect(hold(page)).toBeEnabled();
  await arm(page);
  await orient(page, [0, 70, 0]);
  await expect(last(page)).toHaveText('Avanzar');
  await panel(page).getByRole('button', { name: 'Luces', exact: true }).tap();
  await expect(last(page)).toHaveText('Luces');
  await expect(hold(page)).toHaveAttribute('aria-pressed', 'false');
  await expect(state(page)).toHaveText('Detenido');
  await samples(page, 12);
  expect(await countOrders(page, 'Avanzar')).toBe(1);
  await page.keyboard.up('Space');
  await page.getByLabel('Modalidad', { exact: true }).selectOption('manual');
  await expect(state(page)).toHaveText('Detenido');
});

test('sólo la cancelación del contacto que habilitó el giroscopio detiene la dirección', async ({ page }) => {
  await openSensors(page);
  const button = hold(page);
  await button.scrollIntoViewIfNeeded();
  const touch = await page.context().newCDPSession(page);
  const box = await button.boundingBox();
  await button.evaluate(node => node.addEventListener('pointerdown', event => {
    window.sensorPointerId = event.pointerId;
  }, { once: true }));
  await touch.send('Input.dispatchTouchEvent', {
    type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
  });
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await orient(page, [0, 70, 0]);
  await expect(last(page)).toHaveText('Avanzar');
  await button.evaluate(node => node.dispatchEvent(new PointerEvent('pointercancel', {
    pointerId: window.sensorPointerId + 100,
  })));
  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await touch.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
  await expect(state(page)).toHaveText('Detenido');
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await touch.detach();
  await orient(page, neutral);
  await samples(page, 8);
  await arm(page);
  await orient(page, [0, 70, 0]);
  await expect(last(page)).toHaveText('Avanzar');
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(state(page)).toHaveText('Detenido');
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.up('Space');
});

test('fijar vertical desde un toque conserva el marco y libera el bloqueo al salir de Giroscopio', async ({ page }) => {
  await page.addInitScript(() => {
    let fullscreen = null;
    window.portraitLog = [];
    Object.defineProperty(document, 'fullscreenElement', { get: () => fullscreen });
    Object.defineProperty(document, 'fullscreenEnabled', { value: true });
    Object.defineProperty(Element.prototype, 'requestFullscreen', { value: async function () {
      fullscreen = this;
      window.portraitLog.push(['fullscreen', navigator.userActivation.isActive]);
      document.dispatchEvent(new Event('fullscreenchange'));
    }});
    Object.defineProperty(document, 'exitFullscreen', { value: async () => {
      fullscreen = null;
      window.portraitLog.push(['exit']);
      document.dispatchEvent(new Event('fullscreenchange'));
    }});
    Object.defineProperty(screen.orientation, 'lock', { value: async orientation => {
      window.portraitLog.push(['lock', orientation, Boolean(fullscreen)]);
    }});
    Object.defineProperty(screen.orientation, 'unlock', { value: () => { window.portraitLog.push(['unlock']); } });
  });
  await openSensors(page);
  await panel(page).getByRole('button', { name: 'Fijar vertical' }).tap();
  await expect(panel(page).locator('[data-portrait-note]')).toHaveText('Orientación bloqueada en vertical.');
  expect(await page.evaluate(() => window.portraitLog)).toEqual([['fullscreen', true], ['lock', 'portrait-primary', true]]);
  await arm(page);
  await orient(page, counterclockwise);
  await expect(last(page)).toHaveText('Luces');
  await page.getByLabel('Modalidad', { exact: true }).selectOption('manual');
  await expect(state(page)).toHaveText('Detenido');
  expect(await page.evaluate(() => window.portraitLog.slice(-2))).toEqual([['unlock'], ['exit']]);
  await page.keyboard.up('Space');
});
