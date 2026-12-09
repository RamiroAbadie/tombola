// The main journey with the demo account: pick a post, import, configure, draw, result.
import { verifyProof } from '../src/engine.js';
import { test, expect, startDemo, openPost, expectStat, api, previewViaApi, skipShow, closeShow, downloadBuffer } from './fixtures.js';

test.describe('publicaciones', () => {
  test('muestra las 6 publicaciones de la demo con aviso de demo y búsqueda', async ({ page }) => {
    await startDemo(page);
    await expect(page.getByText('Estás en modo demostración')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('¿Qué publicación sorteamos?');
    await expect(page.locator('#account')).toContainText('@tu_marca.demo');
    await expect(page.locator('#account .chip-demo')).toHaveText('DEMO');
    await expect(page.locator('.post').first()).toContainText('💬 187');

    const search = page.getByRole('searchbox', { name: 'Buscar publicaciones' });
    await search.fill('auriculares');
    await expect(page.locator('.post')).toHaveCount(1);
    await expect(page.locator('.post')).toContainText('SORTEO de auriculares');
    await search.fill('Reel');
    await expect(page.locator('.post')).toHaveCount(2);
    await search.fill('zzz no existe');
    await expect(page.locator('.post')).toHaveCount(0);
    await expect(page.getByText('No hay publicaciones que coincidan.')).toBeVisible();
    await search.fill('');
    await expect(page.locator('.post')).toHaveCount(6);
  });

  test('pegar el enlace de una publicación la abre; uno ajeno o inválido avisa', async ({ page }) => {
    await startDemo(page);
    const link = page.getByRole('textbox', { name: 'Enlace de la publicación' });
    const use = page.getByRole('button', { name: 'Usar', exact: true });

    await use.click();
    await expect(link).toBeFocused();
    await expect(page).toHaveURL(/\/app$/);

    await link.fill('https://www.instagram.com/p/NOPE/');
    await use.click();
    await expect(page.locator('.toast.err')).toHaveText('Ese enlace no corresponde a una publicación de la cuenta conectada.');

    await link.fill('https://example.com/algo');
    await use.click();
    await expect(page.locator('.toast.err').last()).toContainText('Pegá un enlace de Instagram válido');

    await link.fill('https://www.instagram.com/p/DEMO3/?igsh=abc');
    await link.press('Enter');
    await expect(page).toHaveURL(/\/app\/post\/demo_3$/);
    await expect(page.locator('.post-head .cap')).toContainText('Gift card de $50.000');
  });

  test('navegación con atrás y adelante del navegador', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero', { wait: false });
    await page.goBack();
    await expect(page.locator('.post')).toHaveCount(6);
    await page.goForward();
    await expect(page).toHaveURL(/\/app\/post\/demo_1$/);
    await page.getByRole('link', { name: '← Publicaciones' }).click();
    await expect(page).toHaveURL(/\/app$/);
  });
});

test.describe('importación y vista previa', () => {
  test('importa todos los comentarios y los números coinciden con el cálculo del servidor', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    await expect(page.locator('.import-row strong')).toHaveText('✓ 187 comentarios importados');
    await expect(page.locator('.progress')).toHaveClass(/done/);

    const imp = (await api(page, 'POST', '/api/imports', { mediaId: 'demo_1' })).data;
    const expected = await previewViaApi(page, imp.id, {});
    expect(expected.stats.comments).toBe(187);
    await expectStat(page, 'Participantes válidos', expected.stats.participants);
    await expectStat(page, 'Excluidos', expected.stats.excludedParticipants);
    await expectStat(page, 'Comentarios', expected.stats.comments);
    await expectStat(page, 'Usuarios únicos', expected.stats.uniqueUsers);
    await expectStat(page, 'Oportunidades', expected.stats.totalEntries);
    await expect(page.locator('.actionbar .info')).toHaveText(`${expected.stats.participants} participantes · ${expected.stats.totalEntries} oportunidades`);
    await expect(page.getByRole('button', { name: '🎲 Sortear' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Prueba', exact: true })).toBeEnabled();
  });

  test.describe('publicación grande con un error temporal de Instagram', () => {
    test.use({ demoOptions: { latencyMs: 40, flaky: true, retryBaseMs: 30 } });

    test('muestra el progreso, no deja sortear antes de terminar y completa los 2.481 comentarios', async ({ page }) => {
      await startDemo(page);
      await openPost(page, 'entradas para el festival', { wait: false });
      await expect(page.locator('.import-row strong')).toHaveText(/^Importando comentarios… [\d.]+ de ~2\.481$/);
      await expect(page.getByRole('button', { name: '🎲 Sortear' })).toBeDisabled();
      await expect(page.locator('.actionbar .info')).toHaveText('Esperando la importación…');
      await expect(page.getByRole('button', { name: '↻ Actualizar' })).toBeDisabled();
      await expect(page.locator('.import-row strong')).toHaveText('✓ 2.481 comentarios importados', { timeout: 30_000 });
      await expect(page.getByRole('button', { name: '🎲 Sortear' })).toBeEnabled();
      const imp = (await api(page, 'POST', '/api/imports', { mediaId: 'demo_2' })).data;
      expect(imp.retries, 'el error simulado se reintentó solo').toBe(1);
    });
  });

  test('Actualizar vuelve a importar y conserva la configuración', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'Probando una receta');
    await page.locator('.rule').filter({ hasText: /^Ganadores/ }).getByRole('button', { name: 'Más' }).click();
    await page.getByRole('button', { name: '↻ Actualizar' }).click();
    await expect(page.locator('.import-row strong')).toHaveText('✓ 10 comentarios importados');
    await expect(page.locator('.rule').filter({ hasText: /^Ganadores/ }).locator('output')).toHaveText('2');
  });
});

test.describe('sorteo', () => {
  test('definitivo de punta a punta: confirmación, animación, resultado y archivos verificables', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    const imp = (await api(page, 'POST', '/api/imports', { mediaId: 'demo_1' })).data;
    const preview = await previewViaApi(page, imp.id, {});

    // Cancelar no sortea.
    await page.getByRole('button', { name: '🎲 Sortear' }).click();
    const sheet = page.getByRole('dialog', { name: '¿Listo para sortear?' });
    await expect(sheet.locator('.summary-list')).toContainText(`Participantes${preview.stats.participants}`);
    await expect(sheet.locator('.summary-list')).toContainText('Ganadores1');
    await expect(sheet.locator('.summary-list')).toContainText('Suplentes2');
    await expect(sheet.getByText('Modo demo: el resultado se marca como ficticio.')).toBeVisible();
    await sheet.getByRole('button', { name: 'Cancelar' }).click();
    await expect(sheet).toBeHidden();
    expect((await api(page, 'GET', '/api/draws')).data.draws).toHaveLength(0);

    // Confirmar sortea una sola vez.
    await page.getByRole('button', { name: '🎲 Sortear' }).click();
    await page.getByRole('button', { name: '🎲 ¡Sortear!' }).click();
    const show = page.getByRole('dialog', { name: 'Sorteo en curso' });
    await expect(show.locator('.show-badge')).toHaveText('DEMO · DATOS FICTICIOS');
    await expect(show.locator('.show-final')).toBeVisible({ timeout: 15_000 });
    const { draws } = (await api(page, 'GET', '/api/draws')).data;
    expect(draws).toHaveLength(1);
    const d = (await api(page, 'GET', `/api/draws/${draws[0].id}`)).data;
    await expect(show.locator('.show-list .w')).toHaveText([`🏆 @${d.winners[0]}`]);
    await expect(show.locator('.show-list .a')).toHaveText(d.alternates.map((a, i) => `${i + 1}. @${a}`));
    await closeShow(page);

    // Página del resultado.
    await expect(page).toHaveURL(new RegExp(`/app/draw/${d.id}$`));
    await expect(page.locator('.badges')).toContainText('DEMO');
    await expect(page.locator('.badges')).toContainText('Sorteo definitivo');
    await expect(page.locator('.badges')).toContainText(`ID ${d.id}`);
    await expect(page.locator('.winner-card .name')).toHaveText([`@${d.winners[0]}`]);
    await expect(page.locator('.alts .chip')).toHaveText(d.alternates.map((a, i) => `${i + 1}. @${a}`));
    await expect(page.locator('.facts')).toContainText(`Participantes válidos${preview.stats.participants}`);
    await expect(page.locator('.facts')).toContainText('Sorteos definitivos de esta publicación1');

    // Archivo de verificación: recalcular el resultado de forma independiente.
    const [proofDl] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: '🧾 Archivo de verificación' }).click()]);
    expect(proofDl.suggestedFilename()).toBe(`tombola-verificacion-${d.id}.json`);
    const proof = JSON.parse((await downloadBuffer(proofDl)).toString('utf8'));
    expect(verifyProof(proof)).toEqual([]);
    expect(proof.winners).toEqual(d.winners);
    expect(proof.entries).toHaveLength(preview.stats.participants);

    const [pdfDl] = await Promise.all([page.waitForEvent('download'), page.getByRole('link', { name: '📄 Certificado (PDF)' }).click()]);
    expect(pdfDl.suggestedFilename()).toBe(`tombola-certificado-${d.id}.pdf`);
    const pdf = await downloadBuffer(pdfDl);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.toString('latin1')).toContain(`@${d.winners[0]}`);
  });

  test('de prueba: sin confirmación, marcado como prueba y sin enlace público', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    await page.getByRole('button', { name: 'Prueba', exact: true }).click();
    const show = page.getByRole('dialog', { name: 'Sorteo en curso' });
    await expect(show.locator('.show-badge').first()).toBeVisible();
    await skipShow(page);
    await closeShow(page);
    await expect(page.getByText('🧪 Sorteo de prueba: sirve para ensayar.')).toBeVisible();
    await expect(page.locator('.badges .chip-test')).toHaveText('Prueba');
    await expect(page.getByRole('checkbox', { name: 'Enlace público' })).toHaveCount(0);
  });

  test('Omitir lleva al final y Cerrar vuelve al resultado sin ?show en la URL', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    await page.getByRole('button', { name: 'Prueba', exact: true }).click();
    const show = await skipShow(page);
    await expect(show.getByRole('button', { name: 'Cerrar ✕' })).toBeVisible();
    await show.getByRole('button', { name: 'Cerrar ✕' }).click();
    await expect(show).toBeHidden();
    await expect(page).toHaveURL(/\/app\/draw\/[\w-]+$/);
    await page.reload();
    await expect(page.getByRole('dialog', { name: 'Sorteo en curso' })).toHaveCount(0);
  });

  test('tocar dos veces "Prueba" o "Sortear" no crea sorteos duplicados', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    await page.getByRole('button', { name: 'Prueba', exact: true }).dblclick();
    await skipShow(page);
    expect((await api(page, 'GET', '/api/draws')).data.draws).toHaveLength(1);

    await page.goBack();
    await expect(page.getByRole('heading', { name: 'Configurá y sorteá' })).toBeVisible();
    await expect(page.locator('.import-row strong')).toHaveText(/importados$/);
    await page.getByRole('button', { name: '🎲 Sortear' }).click();
    const confirm = page.getByRole('button', { name: '🎲 ¡Sortear!' });
    await confirm.dblclick();
    await skipShow(page);
    expect((await api(page, 'GET', '/api/draws')).data.draws).toHaveLength(2);
  });

  test('si la lista cambió desde la vista previa, avisa y recalcula en lugar de sortear', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    await page.route('**/api/draws', async (route) => {
      const body = route.request().postDataJSON();
      await route.continue({ postData: JSON.stringify({ ...body, expectedEntriesHash: 'f'.repeat(64) }) });
    }, { times: 1 });
    await page.getByRole('button', { name: '🎲 Sortear' }).click();
    await page.getByRole('button', { name: '🎲 ¡Sortear!' }).click();
    await expect(page.locator('.toast.err')).toHaveText('La lista de participantes cambió desde la vista previa. Revisala y volvé a confirmar.');
    await expect(page).toHaveURL(/\/app\/post\/demo_1$/);
    await expect(page.getByRole('button', { name: '🎲 Sortear' })).toBeEnabled();
    expect((await api(page, 'GET', '/api/draws')).data.draws).toHaveLength(0);
  });

  test('sin conexión al sortear: avisa y se puede reintentar con la misma clave (sin duplicar)', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    let seenKey;
    await page.route('**/api/draws', async (route) => { seenKey = route.request().postDataJSON().idempotencyKey; await route.abort('internetdisconnected'); }, { times: 1 });
    await page.getByRole('button', { name: 'Prueba', exact: true }).click();
    await expect(page.locator('.toast.err')).toHaveText('Sin conexión. Revisá tu internet y probá de nuevo.');
    let retryKey;
    await page.route('**/api/draws', async (route) => { retryKey = route.request().postDataJSON().idempotencyKey; await route.continue(); }, { times: 1 });
    await page.getByRole('button', { name: 'Prueba', exact: true }).click();
    await skipShow(page);
    expect(retryKey).toBe(seenKey);
  });

  test.describe('animación completa (sin movimiento reducido)', () => {
    test.use({ reducedMotion: 'no-preference' });

    test('cuenta regresiva, giro y revelación del ganador que eligió el servidor', async ({ page }) => {
      await startDemo(page);
      await openPost(page, 'Probando una receta');
      await page.getByRole('button', { name: 'Prueba', exact: true }).click();
      const show = page.getByRole('dialog', { name: 'Sorteo en curso' });
      await expect(show.locator('.countdown')).toHaveText('3');
      await expect(show.locator('.countdown')).toHaveText('2');
      await expect(show.locator('.countdown')).toHaveText('1');
      await expect(show.locator('.slot.spinning')).toBeVisible();
      await expect(show.locator('canvas')).toBeAttached();
      const slot = show.locator('.slot.revealed');
      await expect(slot).toBeVisible({ timeout: 10_000 });
      const { draws } = (await api(page, 'GET', '/api/draws')).data;
      await expect(slot).toHaveText(`@${draws[0].winners[0]}`);
      await expect(show.locator('.show-final')).toBeVisible({ timeout: 15_000 });
    });
  });
});

test.describe('sesión', () => {
  test('salir de la demo vuelve al inicio y cierra la sesión', async ({ page }) => {
    await startDemo(page);
    await page.locator('.acct-btn').click();
    await expect(page.getByRole('menuitem', { name: '🗑️ Desconectar y borrar mis datos' })).toHaveCount(0);
    await page.getByRole('menuitem', { name: '↩︎ Salir de la demo' }).click();
    await expect(page).toHaveURL(/\/$/);
    expect((await api(page, 'GET', '/api/me')).data.account).toBeNull();
    await page.goto('/app');
    await expect(page).toHaveURL(/\/$/);
  });

  test('el menú de cuenta se cierra al tocar afuera', async ({ page }) => {
    await startDemo(page);
    await page.locator('.acct-btn').click();
    await expect(page.getByRole('menu')).toBeVisible();
    await page.getByRole('heading', { level: 1 }).click();
    await expect(page.getByRole('menu')).toBeHidden();
  });

  test('si la sesión termina mientras se usa la app, vuelve al inicio', async ({ page, server }) => {
    await startDemo(page);
    server.db.prepare('DELETE FROM sessions').run();
    await page.locator('.post', { hasText: 'kit matero' }).click();
    await expect(page).toHaveURL(/\/$/);
  });
});
