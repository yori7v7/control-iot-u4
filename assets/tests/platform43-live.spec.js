import { expect, test } from '@playwright/test';

test('invitado conecta Chrome, FastAPI y MySQL aislado con despacho inhibido', async ({ page, request }) => {
  test.skip(process.env.IOT43_LIVE !== '1', 'Requiere python -m scripts.local43 y una unidad de exhibición de prueba.');
  const base = 'http://127.0.0.1:8043';
  const [api, contract, db, catalog] = await Promise.all([
    request.get(base), request.get(base + '/openapi.json'), request.get(base + '/health/database'),
    request.get(base + '/plataforma/catalogo'),
  ]);
  expect((await api.json()).environment).toBe('development');
  expect((await contract.json()).info.version).toBe('4.3.0');
  expect((await db.json()).database).toBe('available');
  expect((await catalog.json()).unidades.some(unit => unit.disponible)).toBe(true);
  await page.goto('/control-iot-u4/#cuenta');
  await page.getByRole('button', { name: 'Solicitar demostración' }).first().click();
  await expect(page.getByRole('heading', { name: 'Control del gemelo' })).toBeVisible();
  await expect(page.locator('#ws-indicator strong')).toHaveText('No requerido');
  await page.getByLabel('Modo del gemelo', { exact: true }).selectOption('real');
  await expect(page.locator('[data-real-device]')).toContainText('Despacho inhibido');
  await expect(page.locator('#ws-indicator strong')).toHaveText('En línea');
  await page.getByRole('button', { name: 'Armar registro lógico' }).click();
  await expect(page.locator('[data-arm-status]')).toHaveText('REAL armado · lógico');
  await page.locator('#joystick').focus();
  await page.keyboard.down('ArrowUp');
  await expect(page.locator('[data-real-status]')).toContainText('Pose estimada');
  await page.keyboard.up('ArrowUp');
  await expect(page.locator('[data-real-status]')).toContainText('DETENER registrado y observado');
  await page.getByRole('link', { name: 'Monitoreo', exact: true }).first().click();
  await expect(page.locator('[data-real-events]')).toContainText('Avanzar');
  await expect(page.locator('[data-real-stored]')).toContainText('compradores');
  await expect(page.locator('[data-arm-status]')).toHaveText('REAL desarmado');
  await page.getByRole('link', { name: 'Cuenta', exact: true }).click();
  await page.getByRole('button', { name: 'Consultar registros de la unidad' }).click();
  await expect(page.locator('#ws-indicator strong')).toHaveText('En línea');
  await expect(page.locator('#api-indicator strong')).toHaveText('Disponible');
  await expect(page.locator('#rds-indicator strong')).toHaveText('Disponible');
  await expect(page.locator('#platform-time')).toContainText('Exhibición');
  await expect(page.locator('#stop')).toBeHidden();
  await page.getByRole('link', { name: 'Cuenta', exact: true }).click();
  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(page.getByRole('heading', { name: 'Acceso a la plataforma' })).toBeVisible();
});
