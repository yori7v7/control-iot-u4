import { expect, test } from '@playwright/test';

const path = '/control-iot-u4/gemelo-local.html';
const captures = process.env.TWIN_CAPTURE === '1' ? 'test-results/twin-phase-a' : null;
const hideOverlays = { style: '.view-title, .toolbar, .demo-stop, .horn-indicator { visibility: hidden }' };
const views = {
  Frontal: 'frontal', Trasera: 'trasera', Izquierda: 'izquierda', Derecha: 'derecha',
  Superior: 'superior', Inferior: 'inferior',
};

test.use({ deviceScaleFactor: 0.5 });

const afterPaint = page => page.evaluate(() => new Promise(resolve => {
  requestAnimationFrame(() => requestAnimationFrame(resolve));
}));

test('el visor renderiza la órbita, el zoom y seis vistas sin transporte externo', async ({ page, baseURL }) => {
  const external = [];
  const errors = [];
  const sockets = [];
  page.on('request', request => {
    if (!request.url().startsWith(baseURL) || !['GET', 'HEAD'].includes(request.method())) external.push(request.url());
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('websocket', socket => sockets.push(socket.url()));
  await page.goto(path);
  const stage = page.locator('#stage');
  const canvas = stage.locator('canvas');
  await expect(page.getByRole('button', { name: 'Frontal' })).toBeEnabled();
  await expect(page.locator('#viewer-status')).toBeHidden();
  await afterPaint(page);
  const initial = await canvas.screenshot(hideOverlays);
  if (captures) await stage.screenshot({ path: `${captures}/isometrica.png` });

  await canvas.focus();
  await canvas.press('ArrowLeft');
  await canvas.blur();
  await afterPaint(page);
  expect((await canvas.screenshot(hideOverlays)).equals(initial)).toBeFalsy();
  await page.getByRole('button', { name: 'Restablecer' }).click();
  await afterPaint(page);
  expect((await canvas.screenshot(hideOverlays)).equals(initial)).toBeTruthy();
  const unique = new Set();
  for (const [label, file] of Object.entries(views)) {
    const button = page.getByRole('button', { name: label, exact: true });
    await button.click();
    await expect(button).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('#view-title')).toHaveText(label);
    await afterPaint(page);
    const shot = await canvas.screenshot(hideOverlays);
    if (captures) await stage.screenshot({ path: `${captures}/${file}.png` });
    unique.add(shot.toString('base64'));
  }
  expect(unique.size).toBe(6);
  await page.getByRole('button', { name: 'Acercar' }).click();
  await afterPaint(page);
  const zoomed = await canvas.screenshot(hideOverlays);
  expect(unique.has(zoomed.toString('base64'))).toBeFalsy();
  await page.getByRole('button', { name: 'Restablecer' }).click();
  await expect(page.getByRole('button', { name: 'Isométrica' })).toHaveAttribute('aria-pressed', 'true');
  await expect(stage).toHaveAttribute('data-view', 'orbit');
  await afterPaint(page);
  expect((await canvas.screenshot(hideOverlays)).equals(zoomed)).toBeFalsy();
  const fullscreen = page.getByRole('button', { name: 'Pantalla completa', exact: true });
  if (await fullscreen.isVisible()) {
    await fullscreen.click();
    await expect(page.locator('#stage:fullscreen #demo-stop')).toBeVisible();
    await page.getByRole('button', { name: 'Salir de pantalla completa', exact: true }).click();
    await expect(page.locator('#stage:fullscreen')).toHaveCount(0);
  }
  expect(errors).toEqual([]);
  expect(external).toEqual([]);
  expect(sockets).toEqual([]);
});

test('el visor se adapta a una pantalla de 390 px', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(path);
  await expect(page.getByRole('button', { name: 'Superior' })).toBeEnabled();
  await afterPaint(page);
  const canvas = page.locator('#stage canvas');
  const size = await canvas.boundingBox();
  expect(size.width).toBeGreaterThan(320);
  expect(size.x + size.width).toBeLessThanOrEqual(390);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  if (captures) await page.screenshot({ path: `${captures}/movil.png`, fullPage: true });
});

test('el DEMO local muestra movimiento, auxiliares, duración y STOP sin transporte', async ({ page, baseURL }) => {
  const traffic = [];
  const errors = [];
  page.on('request', request => {
    if (new URL(request.url()).origin !== baseURL || !['GET', 'HEAD'].includes(request.method()) ||
        ['fetch', 'xhr'].includes(request.resourceType())) traffic.push(request.url());
  });
  page.on('websocket', socket => traffic.push(socket.url()));
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(path);
  const status = page.locator('#demo-status');
  const last = page.locator('#demo-last');
  const stop = page.getByRole('button', { name: 'DETENER', exact: true });
  const center = page.getByRole('button', { name: 'Centrar réplica' });
  const duration = page.getByLabel('Duración de dirección');
  await expect(stop).toBeEnabled();
  await expect(page.locator('[data-command]')).toHaveCount(12);
  await duration.fill('3000');
  await page.getByRole('button', { name: 'Avanzar', exact: true }).click();
  await expect(status).toHaveText('Avanzar');
  await expect(last).toHaveText('Avanzar');
  await expect(page.locator('#demo-speed')).toHaveText(/3[.,]5 cm\/s/);
  await expect(center).toBeDisabled();
  await page.getByRole('button', { name: 'Restablecer' }).click();
  await expect(last).toHaveText('Avanzar');
  await expect(status).toHaveText('Avanzar');
  await page.getByRole('button', { name: 'Detener simulación', exact: true }).click();
  await expect(status).toHaveText('Detenido');
  await expect(last).toHaveText('Detener');
  await expect(page.locator('#demo-remaining')).toHaveText('0.0 s');
  await center.click();
  await expect(last).toHaveText('Detener');

  const lights = page.getByRole('button', { name: 'Luces' });
  await lights.click();
  await expect(lights).toHaveAttribute('aria-pressed', 'true');
  await lights.click();
  await expect(lights).toHaveAttribute('aria-pressed', 'false');
  const velocity = page.getByRole('button', { name: 'Velocidad' });
  await velocity.click();
  await expect(velocity).toHaveAttribute('aria-pressed', 'true');
  await expect(velocity).toHaveText(/Rápida/);
  await page.getByRole('button', { name: 'Claxon', exact: true }).click();
  await expect(last).toHaveText('Claxon');
  await expect(page.locator('#demo-horn')).toBeVisible();
  await expect(page.locator('#demo-horn')).toBeHidden();

  await duration.fill('300');
  await page.getByRole('button', { name: 'Retroceder a la izquierda' }).click();
  await expect(status).toHaveText('Orden vencida');
  const demo = page.getByRole('button', { name: 'DEMO original' });
  await demo.click();
  await expect(status).toHaveText('Demostración estimada');
  await expect(page.locator('#demo-fps')).toHaveText(/^\d+$/);
  await stop.click();
  await expect(status).toHaveText('Detenido');
  await demo.click();
  await page.keyboard.press('Escape');
  await expect(status).toHaveText('Detenido');
  await demo.click();
  await expect(status).toHaveText('Demostración estimada');
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await expect(status).toHaveText('Interrumpido');
  expect(traffic).toEqual([]);
  expect(errors).toEqual([]);
});
