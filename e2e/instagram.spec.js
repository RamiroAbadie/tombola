// Connecting a real Instagram account (OAuth dialog intercepted, Graph API faked on the server).
import { test, expect, connectInstagram, openPost, ruleRow, expectStat, api, previewViaApi } from './fixtures.js';

test.describe('conectar Instagram', () => {
  test('OAuth completo: vuelve a la app con la cuenta, sus publicaciones y el menú de cuenta', async ({ page, instagram }) => {
    await connectInstagram(page);
    await expect(page.locator('#account')).toContainText('@marca_a');
    await expect(page.locator('#account .chip-demo')).toHaveCount(0);
    await expect(page.getByText('Estás en modo demostración')).toHaveCount(0);
    await expect(page.locator('.post')).toHaveCount(2);
    await expect(page.locator('.post').first()).toContainText('SORTEO de prueba');
    await expect(page.locator('.post').nth(1)).toContainText('🎞️ Reel');
    await page.locator('.acct-btn').click();
    await expect(page.getByRole('menuitem', { name: '↩︎ Cerrar sesión' })).toBeVisible();
    await expect(page.getByRole('menuitem', { name: '🗑️ Desconectar y borrar mis datos' })).toBeVisible();
    const exchange = instagram.calls.find((u) => u.pathname === '/oauth/access_token');
    expect(exchange, 'canjeó el código en el servidor, nunca en el navegador').toBeTruthy();
  });

  const OUTCOMES = [
    ['cancelar en Instagram', { error: 'access_denied' }, 'Cancelaste la conexión con Instagram'],
    ['una cuenta personal', { code: 'codePersonal' }, 'Tu cuenta es personal'],
    ['sin el permiso de comentarios', { code: 'codeNoPerm' }, 'necesitamos permiso para leer los comentarios'],
    ['un código inválido', { code: 'codeQueNoExiste' }, 'Instagram no pudo completar la conexión'],
  ];
  for (const [name, answer, message] of OUTCOMES) {
    test(`${name}: vuelve al inicio con un mensaje y sin sesión`, async ({ page, oauth }) => {
      Object.assign(oauth, { code: null, error: null }, answer);
      await page.goto('/');
      await page.getByRole('link', { name: 'Conectar Instagram y empezar' }).click();
      await expect(page.getByRole('alert')).toContainText(message);
      await expect(page).toHaveURL(/\/$/);
      expect((await api(page, 'GET', '/api/me')).data.account).toBeNull();
    });
  }

  test('volver del login con un state de otra pestaña no conecta', async ({ page }) => {
    await page.goto('/auth/instagram/callback?code=codeA&state=robado');
    await expect(page.getByRole('alert')).toContainText('La conexión expiró o no es válida');
    expect((await api(page, 'GET', '/api/me')).data.account).toBeNull();
  });
});

test.describe('sortear con comentarios de Instagram', () => {
  test('importa comentarios y respuestas paginadas; el contenido hostil se muestra como texto', async ({ page, instagram }) => {
    await connectInstagram(page);
    await openPost(page, 'SORTEO de prueba');
    await expect(page.locator('.import-row strong')).toHaveText(`✓ ${instagram.expectedComments} comentarios importados`);
    await expectStat(page, 'Comentarios', instagram.expectedComments);

    await ruleRow(page, 'Menciones mínimas por comentario').getByRole('button', { name: 'Más' }).click();
    await ruleRow(page, 'Menciones mínimas por comentario').getByRole('button', { name: 'Más' }).click();
    const imp = (await api(page, 'POST', '/api/imports', { mediaId: 'mA1' })).data;
    const p = await previewViaApi(page, imp.id, { minMentions: 2 });
    await expectStat(page, 'Participantes válidos', p.stats.participants);
    expect(p.participants.map((x) => x.username)).not.toContain('marca_a');

    await page.getByRole('button', { name: '👀 Ver participantes y excluidos' }).click();
    const sheet = page.getByRole('dialog', { name: 'Participantes' });
    await sheet.getByRole('button', { name: /^Excluidos/ }).click();
    const hacker = sheet.locator('li', { hasText: '@hacker.ok' });
    await expect(hacker).toContainText('Menciones insuficientes');
    await expect(hacker).toContainText('<img src=x onerror="window.__xss=1"> @victima quiero');
    await expect(sheet.locator('img[src="x"]')).toHaveCount(0);
    await expect(sheet.locator('li', { hasText: '@respondon' }).first()).toContainText('Es una respuesta a otro comentario');
  });

  test('el sorteo definitivo con Instagram no se marca como demo y enlaza la publicación', async ({ page }) => {
    await connectInstagram(page);
    await openPost(page, 'SORTEO de prueba');
    await page.getByRole('button', { name: '🎲 Sortear' }).click();
    const confirm = page.getByRole('dialog', { name: '¿Listo para sortear?' });
    await expect(confirm.getByText('Modo demo')).toHaveCount(0);
    await confirm.getByRole('button', { name: '🎲 ¡Sortear!' }).click();
    const show = page.getByRole('dialog', { name: 'Sorteo en curso' });
    await expect(show.locator('.show-badge')).toHaveCount(0);
    await show.getByRole('button', { name: 'Omitir ⏭' }).click();
    await show.getByRole('button', { name: 'Ver resultados' }).click();
    await expect(page.locator('.badges .chip-demo')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Ver en Instagram ↗' })).toHaveAttribute('href', 'https://www.instagram.com/p/AAA111/');
    const winner = (await page.locator('.winner-card .name').first().textContent()).slice(1);
    await expect(page.locator('.winner-card').first().getByRole('link', { name: 'Perfil ↗' })).toHaveAttribute('href', `https://www.instagram.com/${winner}/`);
  });

  test('una publicación sin comentarios no permite sortear', async ({ page }) => {
    await connectInstagram(page);
    await openPost(page, 'Publicación sin comentarios');
    await expect(page.locator('.import-row strong')).toHaveText('✓ 0 comentarios importados');
    await expect(page.locator('.actionbar .info')).toHaveText('No hay participantes válidos con estas reglas.');
    await expect(page.getByRole('button', { name: '🎲 Sortear' })).toBeDisabled();
  });

  test('una publicación borrada o ajena muestra un mensaje claro y permite reintentar', async ({ page }) => {
    await connectInstagram(page);
    await page.goto('/app/post/mB1');
    await expect(page.locator('.import-row strong')).toHaveText('⚠️ No pudimos importar los comentarios');
    await expect(page.locator('.import-row .hint')).toHaveText('No encontramos esa publicación en tu cuenta.');
    await expect(page.getByRole('button', { name: '↻ Reintentar' })).toBeEnabled();
  });

  test('si Instagram falla a mitad de la importación, queda incompleta y solo permite prueba', async ({ page, instagram }) => {
    await connectInstagram(page);
    instagram.failNext(/\/mA1\/comments$/, { times: 1, status: 400, body: { error: { message: 'Invalid parameter', code: 100 } } });
    await openPost(page, 'SORTEO de prueba', { wait: false });
    await expect(page.locator('.import-row strong')).toHaveText(/^⚠️ Importación incompleta/);
    await expect(page.locator('.import-row .hint')).toHaveText('No se pudieron importar todos los comentarios. Reintentá en unos segundos.');
    await page.getByRole('button', { name: '↻ Reintentar' }).click();
    await expect(page.locator('.import-row strong')).toHaveText(/comentarios importados$/);
    await expect(page.getByRole('button', { name: '🎲 Sortear' })).toBeEnabled();
  });
});

test.describe('ciclo de vida de la conexión', () => {
  test('si el servidor pierde sus datos (Render se apagó), la sesión vuelve sola', async ({ page, server }) => {
    await connectInstagram(page);
    await server.restart();
    await page.reload();
    await expect(page.locator('#account')).toContainText('@marca_a');
    await expect(page.locator('.post')).toHaveCount(2);
    await openPost(page, 'SORTEO de prueba');
  });

  test('si el servidor se reinicia con la pantalla abierta, la acción siguiente funciona igual', async ({ page, server }) => {
    await connectInstagram(page);
    await server.restart();
    await openPost(page, 'SORTEO de prueba');
    await expect(page).toHaveURL(/\/app\/post\/mA1$/);
  });

  test('si Instagram revoca el acceso, pide volver a conectar', async ({ page, instagram }) => {
    await connectInstagram(page);
    instagram.revoke('1001');
    await page.locator('.post', { hasText: 'SORTEO de prueba' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('alert')).toContainText('Tu conexión con Instagram venció o fue revocada');
    const cookies = await page.context().cookies();
    expect(cookies.find((c) => c.name === 'tb_conn'), 'olvida la conexión guardada').toBeUndefined();
  });

  test('cerrar sesión borra la sesión y la conexión guardada', async ({ page, server }) => {
    await connectInstagram(page);
    await page.locator('.acct-btn').click();
    await page.getByRole('menuitem', { name: '↩︎ Cerrar sesión' }).click();
    await expect(page).toHaveURL(/\/$/);
    expect((await page.context().cookies()).map((c) => c.name)).not.toContain('tb_conn');
    await server.restart();
    await page.goto('/app');
    await expect(page).toHaveURL(/\/$/);
  });

  test('desconectar y borrar mis datos: pide confirmación y elimina todo', async ({ page, server }) => {
    await connectInstagram(page);
    await openPost(page, 'SORTEO de prueba');
    await page.locator('.acct-btn').click();
    await page.getByRole('menuitem', { name: '🗑️ Desconectar y borrar mis datos' }).click();
    const sheet = page.getByRole('dialog', { name: '¿Borrar todo?' });
    await sheet.getByRole('button', { name: 'Cancelar' }).click();
    expect(server.db.prepare(`SELECT COUNT(*) AS n FROM accounts WHERE ig_user_id = '1001'`).get().n).toBe(1);

    await page.locator('.acct-btn').click();
    await page.getByRole('menuitem', { name: '🗑️ Desconectar y borrar mis datos' }).click();
    await sheet.getByRole('button', { name: 'Sí, borrar todo' }).click();
    await expect(page).toHaveURL(/\/$/);
    for (const t of ['accounts', 'sessions', 'imports', 'comments']) {
      expect(server.db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n, t).toBe(0);
    }
    await page.goto('/app');
    await expect(page).toHaveURL(/\/$/);
  });
});
