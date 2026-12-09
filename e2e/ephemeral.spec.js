// Render free plan (EPHEMERAL_STORAGE=1): the server forgets everything when it sleeps,
// so results must be saved to the device and remain visible without the server.
import { verifyProof } from '../src/engine.js';
import { test, expect, startDemo, openPost, drawViaApi, downloadBuffer, skipShow, pngSize } from './fixtures.js';

test.use({ serverEnv: { EPHEMERAL_STORAGE: '1' } });

test.describe('almacenamiento efímero', () => {
  test('avisa que los datos son temporales y no ofrece enlace público', async ({ page }) => {
    await startDemo(page);
    await expect(page.getByRole('note').filter({ hasText: 'Los datos de esta instancia son temporales' })).toBeVisible();
    const d = await drawViaApi(page, 'demo_1');
    await page.goto(`/app/draw/${d.id}`);
    await expect(page.getByRole('heading', { name: '💾 Guardá el resultado' })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Enlace público (no disponible)' })).toBeDisabled();
    await expect(page.getByText('No disponible en esta instancia')).toBeVisible();
  });

  test('"Guardar resultado" al final de la animación: PDF y luego archivo de verificación', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    await page.getByRole('button', { name: 'Prueba', exact: true }).click();
    const show = await skipShow(page);
    const save = show.getByRole('button', { name: '💾 Guardar resultado' });
    const [pdf] = await Promise.all([page.waitForEvent('download'), save.click()]);
    expect((await downloadBuffer(pdf)).subarray(0, 5).toString()).toBe('%PDF-');
    const second = show.getByRole('button', { name: '🧾 Ahora el archivo de verificación (2 de 2)' });
    await expect(second).toBeVisible();
    const [json] = await Promise.all([page.waitForEvent('download'), second.click()]);
    expect(json.suggestedFilename()).toMatch(/^tombola-verificacion-[\w-]+\.json$/);
    expect(verifyProof(JSON.parse((await downloadBuffer(json)).toString('utf8')))).toEqual([]);
    await expect(show.getByRole('button', { name: '✔ Resultado guardado' })).toBeVisible();
    await expect(show.locator('.save-note')).toContainText('Están en tu carpeta de descargas');
  });

  test('el segundo archivo se baja aunque el servidor se haya apagado entre los dos toques', async ({ page, server }) => {
    await startDemo(page);
    const d = await drawViaApi(page, 'demo_1');
    await page.goto(`/app/draw/${d.id}`);
    const card = page.locator('.save-card');
    await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name: '💾 Guardar resultado' }).click()]);
    await server.restart();
    const [json] = await Promise.all([page.waitForEvent('download'), card.getByRole('button', { name: /Ahora el archivo de verificación/ }).click()]);
    expect(JSON.parse((await downloadBuffer(json)).toString('utf8')).id).toBe(d.id);
  });

  test('si falla la descarga, avisa y deja reintentar', async ({ page }) => {
    await startDemo(page);
    const d = await drawViaApi(page, 'demo_1');
    await page.goto(`/app/draw/${d.id}`);
    await page.route('**/certificate.pdf', (r) => r.abort('internetdisconnected'), { times: 1 });
    const btn = page.locator('.save-card').getByRole('button', { name: '💾 Guardar resultado' });
    await btn.click();
    await expect(page.locator('.toast.err')).toHaveText('Sin conexión. Revisá tu internet y probá de nuevo.');
    await expect(btn).toBeEnabled();
    await Promise.all([page.waitForEvent('download'), btn.click()]);
  });

  test('después de un reinicio, el resultado sigue visible desde el dispositivo (solo lectura)', async ({ page, server }) => {
    await startDemo(page);
    const d = await drawViaApi(page, 'demo_1', { rules: { winners: 2, title: 'Kit matero' } });
    await page.goto(`/app/draw/${d.id}`); // abrirlo guarda la copia local
    await expect(page.locator('.winner-card')).toHaveCount(2);
    await server.restart();

    await page.goto('/');
    const saved = page.getByRole('link', { name: '📱 Mis sorteos guardados (1)' });
    await expect(saved).toBeVisible();
    await saved.click();
    await expect(page).toHaveURL(/\/app\/draws$/);
    await expect(page.getByRole('note').filter({ hasText: 'el servidor se reinició y sus datos son temporales' })).toBeVisible();
    const item = page.locator('.draw-item');
    await expect(item).toHaveCount(1);
    await expect(item.locator('.chip-local')).toHaveText('📱 Solo en este dispositivo');
    await expect(item).toContainText('@tu_marca.demo');
    await item.getByRole('link').click();

    await expect(page.getByText('📱 Copia guardada en este dispositivo · solo lectura')).toBeVisible();
    await expect(page.locator('.winner-card .name')).toHaveText(d.winners.map((w) => `@${w}`));
    await expect(page.getByRole('button', { name: 'Descalificar' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: '📄 Certificado (PDF)' })).toBeDisabled();
    await expect(page.getByRole('button', { name: '▶️ Repetir animación' })).toHaveCount(0);
    const [img] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '🖼️ Imagen para post' }).click()]);
    expect(pngSize(await downloadBuffer(img))).toEqual({ width: 1080, height: 1080 });

    await page.getByRole('button', { name: '🗑️ Borrar del dispositivo' }).click();
    await page.getByRole('dialog', { name: '¿Borrar la copia de este dispositivo?' }).getByRole('button', { name: 'Sí, borrar' }).click();
    await expect(page).toHaveURL(/\/app\/draws$/);
    await expect(page.getByText('Todavía no hiciste sorteos.')).toBeVisible();
  });

  test('con una sesión nueva, "Mis sorteos" mezcla los del servidor con las copias locales', async ({ page, server }) => {
    await startDemo(page);
    const old = await drawViaApi(page, 'demo_1', { rules: { title: 'Viejo' } });
    await page.goto(`/app/draw/${old.id}`);
    await expect(page.locator('.winner-card')).toHaveCount(1);
    await server.restart();
    await startDemo(page);
    await drawViaApi(page, 'demo_6', { rules: { title: 'Nuevo' } });
    await page.goto('/app/draws');
    await expect(page.locator('.draw-item')).toHaveCount(2);
    await expect(page.locator('.draw-item', { hasText: 'Viejo' }).locator('.chip-local')).toBeVisible();
    await expect(page.locator('.draw-item', { hasText: 'Nuevo' }).locator('.chip-local')).toHaveCount(0);

    await page.getByRole('button', { name: 'Borrar todas las copias de este dispositivo' }).click();
    await page.getByRole('dialog', { name: '¿Borrar todas las copias?' }).getByRole('button', { name: 'Sí, borrar todo' }).click();
    await expect(page.locator('.toast').last()).toHaveText('Copias borradas');
    await expect(page.locator('.draw-item')).toHaveCount(1);
  });
});
