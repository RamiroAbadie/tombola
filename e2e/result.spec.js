// Result screen: manual checks, disqualification, public link, sharing and history.
import { verifyProof } from '../src/engine.js';
import { test, expect, startDemo, drawViaApi, api, skipShow, downloadBuffer, pngSize } from './fixtures.js';

const winnerCard = (page, username) => page.locator('.winner-card', { has: page.locator('.name', { hasText: new RegExp(`^@${username.replace(/\./g, '\\.')}$`) }) });

test.describe('resultado', () => {
  test('verificación manual: las marcas se guardan en el dispositivo', async ({ page }) => {
    await startDemo(page);
    const d = await drawViaApi(page, 'demo_1', { rules: { winners: 2, manualChecks: ['Seguir a @tu_marca.demo', 'Dar me gusta'] } });
    await page.goto(`/app/draw/${d.id}`);
    await expect(page.getByText('Revisá manualmente las condiciones de cada ganador.')).toBeVisible();
    const card = winnerCard(page, d.winners[0]);
    await card.getByLabel('Seguir a @tu_marca.demo').check();
    await page.reload();
    await expect(winnerCard(page, d.winners[0]).getByLabel('Seguir a @tu_marca.demo')).toBeChecked();
    await expect(winnerCard(page, d.winners[0]).getByLabel('Dar me gusta')).not.toBeChecked();
    await expect(winnerCard(page, d.winners[1]).getByLabel('Seguir a @tu_marca.demo')).not.toBeChecked();
  });

  test('descalificar a un ganador: pasa el primer suplente, queda el historial y la verificación sigue íntegra', async ({ page }) => {
    await startDemo(page);
    const d = await drawViaApi(page, 'demo_1', { rules: { winners: 2, alternates: 2, manualChecks: ['Seguir a la cuenta'] } });
    await page.goto(`/app/draw/${d.id}`);
    const [w1, w2] = d.winners;
    const [a1, a2] = d.alternates;

    await winnerCard(page, w1).getByRole('button', { name: 'Descalificar' }).click();
    const sheet = page.getByRole('dialog', { name: `¿Descalificar a @${w1}?` });
    await expect(sheet).toContainText(`Su lugar lo ocupa el primer suplente: @${a1}.`);
    const reason = sheet.getByLabel('Motivo (queda registrado)');
    await expect(reason).toHaveValue('No cumple: Seguir a la cuenta', { message: 'propone el motivo según las casillas sin marcar' });
    await sheet.getByRole('button', { name: 'Cancelar' }).click();
    await expect(page.locator('.winner-card .name')).toHaveText([`@${w1}`, `@${w2}`]);

    await winnerCard(page, w1).getByRole('button', { name: 'Descalificar' }).click();
    await reason.fill('No sigue la cuenta <b>');
    await sheet.getByRole('button', { name: 'Descalificar' }).click();
    await expect(page.locator('.toast').last()).toHaveText(`Nuevo ganador: @${a1} 🎉`);
    await expect(page.locator('.winner-card .name')).toHaveText([`@${a1}`, `@${w2}`]);
    await expect(page.locator('.alts .chip')).toHaveText([`1. @${a2}`]);
    await expect(page.locator('.history li')).toHaveCount(1);
    await expect(page.locator('.history li')).toContainText(`@${w1} (ganador) descalificado: No sigue la cuenta <b>. Lo reemplaza @${a1}.`);

    const proof = (await api(page, 'GET', `/api/draws/${d.id}/proof.json`)).data;
    expect(verifyProof(proof)).toEqual([]);
    expect(proof.events).toHaveLength(1);
    expect(proof.winners, 'el resultado original no se modifica').toEqual(d.winners);
  });

  test('sin suplentes el lugar queda vacante', async ({ page }) => {
    await startDemo(page);
    const d = await drawViaApi(page, 'demo_6', { rules: { winners: 1, alternates: 0 } });
    await page.goto(`/app/draw/${d.id}`);
    await winnerCard(page, d.winners[0]).getByRole('button', { name: 'Descalificar' }).click();
    const sheet = page.getByRole('dialog', { name: `¿Descalificar a @${d.winners[0]}?` });
    await expect(sheet).toContainText('No quedan suplentes: el lugar quedará vacante.');
    await sheet.getByRole('button', { name: 'Descalificar' }).click();
    await expect(page.locator('.toast').last()).toHaveText('Ganador descalificado');
    await expect(page.locator('.winner-card.vacant')).toHaveText('1Vacante · sin suplentes');
  });

  test('enlace público: se activa, copia la URL, no expone participantes y se puede desactivar', async ({ page, context, server }) => {
    await startDemo(page);
    const d = await drawViaApi(page, 'demo_1', { rules: { title: 'Sorteo del kit' } });
    const proof = (await api(page, 'GET', `/api/draws/${d.id}/proof.json`)).data;
    const loser = proof.entries.map((e) => e[0]).find((u) => !d.winners.includes(u) && !d.alternates.includes(u));
    await page.goto(`/app/draw/${d.id}`);

    const toggle = page.getByRole('checkbox', { name: 'Enlace público' });
    await expect(toggle).not.toBeChecked();
    await page.locator('label.switch', { has: toggle }).click();
    const url = `${server.base}/r/${d.id}`;
    await expect(page.locator('.share-box input')).toHaveValue(url);
    await expect(page.locator('.toast').last()).toHaveText('Copiado ✔');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(url);

    const pub = await context.newPage();
    const res = await pub.goto(url);
    expect(res.status()).toBe(200);
    await expect(pub.getByRole('heading', { level: 1 })).toHaveText('Sorteo del kit');
    await expect(pub.locator('.eyebrow')).toHaveText('Demostración · datos ficticios');
    await expect(pub.locator('.winner-row')).toHaveText([`1@${d.winners[0]}`]);
    expect(await pub.content()).not.toContain(`@${loser}`);
    await expect(pub.getByRole('link', { name: 'Ver publicación original ↗' })).toHaveCount(0);

    await page.locator('label.switch', { has: toggle }).click();
    await expect(page.locator('.share-box')).toHaveCount(0);
    expect((await pub.reload()).status()).toBe(404);
    await expect(pub.getByRole('heading', { level: 1 })).toHaveText('Resultado no disponible');
  });

  test('copiar ganadores pone los @ en el portapapeles', async ({ page }) => {
    await startDemo(page);
    const d = await drawViaApi(page, 'demo_1', { rules: { winners: 3 } });
    await page.goto(`/app/draw/${d.id}`);
    await page.getByRole('button', { name: '📋 Copiar ganadores' }).click();
    await expect(page.locator('.toast').last()).toHaveText('Copiado ✔');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(d.winners.map((w) => `@${w}`).join(' '));
  });

  test('imágenes para compartir: PNG de 1080×1080 (post) y 1080×1920 (historia)', async ({ page }) => {
    await startDemo(page);
    const d = await drawViaApi(page, 'demo_1', { rules: { winners: 2, title: 'Un título bastante largo para ver cómo se corta en la imagen', prize: 'Premio' } });
    await page.goto(`/app/draw/${d.id}`);
    for (const [name, file, size] of [['🖼️ Imagen para post', 'post', [1080, 1080]], ['📱 Imagen para historia', 'historia', [1080, 1920]]]) {
      const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name }).click()]);
      expect(dl.suggestedFilename()).toBe(`tombola-${d.id}-${file}.png`);
      const buf = await downloadBuffer(dl);
      expect(buf.subarray(1, 4).toString()).toBe('PNG');
      expect(pngSize(buf)).toEqual({ width: size[0], height: size[1] });
      expect(buf.length).toBeGreaterThan(20_000);
    }
  });

  test('100 ganadores: la página, la imagen y el certificado se generan', async ({ page }) => {
    await startDemo(page);
    const d = await drawViaApi(page, 'demo_2', { rules: { winners: 100, alternates: 50 } });
    await page.goto(`/app/draw/${d.id}`);
    await expect(page.locator('.winner-card')).toHaveCount(100);
    await expect(page.locator('.alts .chip')).toHaveCount(50);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '📱 Imagen para historia' }).click()]);
    expect(pngSize(await downloadBuffer(dl))).toEqual({ width: 1080, height: 1920 });
    const pdf = await page.request.get(`/api/draws/${d.id}/certificate.pdf`);
    expect(pdf.status()).toBe(200);
  });

  test('repetir la animación', async ({ page }) => {
    await startDemo(page);
    const d = await drawViaApi(page, 'demo_1');
    await page.goto(`/app/draw/${d.id}`);
    await page.getByRole('button', { name: '▶️ Repetir animación' }).click();
    const show = await skipShow(page);
    await expect(show.locator('.show-list .w')).toHaveText([`🏆 @${d.winners[0]}`]);
    await show.getByRole('button', { name: 'Ver resultados' }).click();
    await expect(show).toBeHidden();
  });

  test('"Hacer otro sorteo" vuelve a la publicación', async ({ page }) => {
    await startDemo(page);
    const d = await drawViaApi(page, 'demo_3');
    await page.goto(`/app/draw/${d.id}`);
    await page.getByRole('link', { name: '🎲 Hacer otro sorteo' }).click();
    await expect(page).toHaveURL(/\/app\/post\/demo_3$/);
  });

  test('un sorteo de otra cuenta no se puede ver', async ({ page, browser, server }) => {
    await startDemo(page);
    const d = await drawViaApi(page, 'demo_1');
    const other = await browser.newContext({ baseURL: server.base });
    const p2 = await other.newPage();
    await startDemo(p2);
    await p2.goto(`/app/draw/${d.id}`);
    await expect(p2.getByRole('heading', { level: 1 })).toHaveText('Ups');
    await expect(p2.getByText('No encontramos ese sorteo.')).toBeVisible();
    await p2.getByRole('button', { name: 'Volver al inicio' }).click();
    await expect(p2).toHaveURL(/\/app$/);
    await other.close();
  });
});

test.describe('mis sorteos', () => {
  test('lista los sorteos, el más reciente primero, con su modo y ganadores', async ({ page }) => {
    await startDemo(page);
    const t = await drawViaApi(page, 'demo_6', { mode: 'test', rules: { title: 'Ensayo' } });
    const f = await drawViaApi(page, 'demo_1', { mode: 'final', rules: { title: 'El definitivo' } });
    await page.goto('/app');
    await page.getByRole('link', { name: '🗂️ Mis sorteos' }).first().click();
    await expect(page).toHaveURL(/\/app\/draws$/);
    const items = page.locator('.draw-item');
    await expect(items).toHaveCount(2);
    await expect(items.nth(0)).toContainText('El definitivo');
    await expect(items.nth(0).locator('.chip-final')).toHaveText('Definitivo');
    await expect(items.nth(0)).toContainText(`🏆 @${f.winners[0]}`);
    await expect(items.nth(1)).toContainText('Ensayo');
    await expect(items.nth(1).locator('.chip-test')).toHaveText('Prueba');
    await expect(items.nth(0).locator('.chip-local')).toHaveCount(0);
    await items.nth(1).getByRole('link').click();
    await expect(page).toHaveURL(new RegExp(`/app/draw/${t.id}$`));
  });

  test('sin sorteos invita a hacer el primero', async ({ page }) => {
    await startDemo(page);
    await page.goto('/app/draws');
    await expect(page.getByText('Todavía no hiciste sorteos.')).toBeVisible();
    await page.getByRole('link', { name: 'Hacer mi primer sorteo' }).click();
    await expect(page).toHaveURL(/\/app$/);
  });
});
