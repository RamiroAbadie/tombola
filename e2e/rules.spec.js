// Draw rules in the setup screen: every control must change the preview exactly as
// the server computes it, and the configuration must survive reloads.
import { test, expect, startDemo, openPost, ruleRow, expectStat, statValue, api, previewViaApi, downloadBuffer } from './fixtures.js';

async function openAdvanced(page) {
  const adv = page.locator('details.adv');
  if (!(await adv.evaluate((el) => el.open))) await adv.locator('summary').click();
  return adv;
}

/** Asserts that the stats shown match the server's preview for `rules`. */
async function expectPreview(page, mediaId, rules) {
  const imp = (await api(page, 'POST', '/api/imports', { mediaId })).data;
  const p = await previewViaApi(page, imp.id, rules);
  await expectStat(page, 'Participantes válidos', p.stats.participants);
  await expectStat(page, 'Excluidos', p.stats.excludedParticipants);
  await expectStat(page, 'Oportunidades', p.stats.totalEntries);
  return p;
}

const stored = (page, mediaId) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '{}'), `tb_rules_${mediaId}`);

test.describe('reglas', () => {
  test('ganadores y suplentes respetan los límites y se recuerdan al recargar', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    const winners = ruleRow(page, 'Ganadores');
    const alternates = ruleRow(page, 'Suplentes');
    await expect(winners.getByRole('button', { name: 'Menos' })).toBeDisabled();
    await winners.getByRole('button', { name: 'Más' }).click();
    await winners.getByRole('button', { name: 'Más' }).click();
    await expect(winners.locator('output')).toHaveText('3');
    await alternates.getByRole('button', { name: 'Menos' }).click();
    await alternates.getByRole('button', { name: 'Menos' }).click();
    await expect(alternates.locator('output')).toHaveText('0');
    await expect(alternates.getByRole('button', { name: 'Menos' })).toBeDisabled();

    await page.reload();
    await expect(ruleRow(page, 'Ganadores').locator('output')).toHaveText('3');
    await expect(ruleRow(page, 'Suplentes').locator('output')).toHaveText('0');
    expect(await stored(page, 'demo_1')).toMatchObject({ winners: 3, alternates: 0 });

    await expect(page.locator('.import-row strong')).toHaveText(/importados$/);
    await page.getByRole('button', { name: '🎲 Sortear' }).click();
    const summary = page.getByRole('dialog', { name: '¿Listo para sortear?' }).locator('.summary-list');
    await expect(summary).toContainText('Ganadores3');
    await expect(summary).toContainText('Suplentes0');
  });

  test('el máximo de ganadores es 100', async ({ page }) => {
    await startDemo(page);
    await page.evaluate(() => localStorage.setItem('tb_rules_demo_6', JSON.stringify({ winners: 99 })));
    await openPost(page, 'Probando una receta');
    const plus = ruleRow(page, 'Ganadores').getByRole('button', { name: 'Más' });
    await plus.click();
    await expect(ruleRow(page, 'Ganadores').locator('output')).toHaveText('100');
    await expect(plus).toBeDisabled();
  });

  test('menciones mínimas: la vista previa coincide con el servidor y aparece "Menciones repetidas"', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    await expect(ruleRow(page, 'Menciones repetidas')).toBeHidden();
    const mentions = ruleRow(page, 'Menciones mínimas por comentario');
    await mentions.getByRole('button', { name: 'Más' }).click();
    await mentions.getByRole('button', { name: 'Más' }).click();
    await expect(ruleRow(page, 'Menciones repetidas')).toBeVisible();
    const p = await expectPreview(page, 'demo_1', { minMentions: 2 });
    const before = await previewViaApi(page, (await api(page, 'POST', '/api/imports', { mediaId: 'demo_1' })).data.id, {});
    expect(p.stats.participants).toBeLessThan(before.stats.participants);

    await ruleRow(page, 'Menciones repetidas').locator('label.switch').click();
    await expectPreview(page, 'demo_1', { minMentions: 2, allowRepeatedMentions: true });
  });

  test('"por comentario" da más chances a quien comenta más y muestra el máximo por persona', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'entradas para el festival');
    await expect(ruleRow(page, 'Máximo de participaciones por persona')).toBeHidden();
    await page.getByRole('button', { name: 'Por comentario' }).click();
    await expect(page.getByRole('button', { name: 'Por comentario' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Más comentarios válidos, más chances.')).toBeVisible();
    const p = await expectPreview(page, 'demo_2', { entryMode: 'comment' });
    expect(p.stats.totalEntries).toBeGreaterThan(p.stats.participants);

    const max = ruleRow(page, 'Máximo de participaciones por persona');
    await expect(max).toBeVisible();
    await expect(max.locator('output')).toHaveText('∞');
    await max.getByRole('button', { name: 'Más' }).click();
    await max.getByRole('button', { name: 'Más' }).click();
    await expectPreview(page, 'demo_2', { entryMode: 'comment', maxEntriesPerUser: 2 });
  });

  test('"una participación por mención" desactiva el selector simple', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'entradas para el festival');
    await openAdvanced(page);
    await ruleRow(page, 'Una participación por cada mención válida').locator('label.switch').click();
    await expect(page.getByRole('button', { name: 'Por persona' })).toBeDisabled();
    await expect(page.getByText('Usando “una por cada mención” (opciones avanzadas).')).toBeVisible();
    await expectPreview(page, 'demo_2', { entryMode: 'mention' });
    await ruleRow(page, 'Una participación por cada mención válida').locator('label.switch').click();
    await expect(page.getByRole('button', { name: 'Por persona' })).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Por persona' })).toHaveAttribute('aria-pressed', 'true');
    await expectPreview(page, 'demo_2', { entryMode: 'user' });
  });

  test('palabra requerida: se agrega con Enter, filtra y se puede quitar', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'Gift card');
    await openAdvanced(page);
    const words = page.locator('.rule.stack', { hasText: 'Debe incluir estas palabras' });
    await words.getByRole('textbox').fill('QUIERO');
    await words.getByRole('textbox').press('Enter');
    await expect(words.locator('.tag')).toHaveText(['QUIERO✕']);
    await expectPreview(page, 'demo_3', { requiredWords: ['QUIERO'] });
    await words.getByRole('button', { name: 'Quitar QUIERO' }).click();
    await expect(words.locator('.tag')).toHaveCount(0);
    await expectPreview(page, 'demo_3', {});
  });

  test('palabras separadas por coma o pegadas en bloque crean varios filtros', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    await openAdvanced(page);
    const words = page.locator('.rule.stack', { hasText: 'Excluir comentarios con estas palabras' });
    await words.getByRole('textbox').fill('ganar, vamos');
    await words.getByRole('textbox').press('Enter');
    await expect(words.locator('.tag')).toHaveText(['ganar✕', 'vamos✕']);
    await words.getByRole('textbox').press('Backspace');
    await expect(words.locator('.tag')).toHaveText(['ganar✕']);
    await expectPreview(page, 'demo_1', { excludedWords: ['ganar'] });
  });

  test('hashtag obligatorio: #yoquiero filtra como el servidor', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'auriculares');
    await openAdvanced(page);
    const tags = page.locator('.rule.stack', { hasText: 'Hashtags obligatorios' });
    await tags.getByRole('textbox').fill('#YoQuiero');
    await tags.getByRole('textbox').press('Enter');
    await expect(tags.locator('.tag')).toHaveText(['#yoquiero✕']);
    await expectPreview(page, 'demo_5', { requiredHashtags: ['yoquiero'] });
  });

  test('hashtags escritos como en un posteo (#año-nuevo, "#a #b") no rompen la vista previa', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    await openAdvanced(page);
    const tags = page.locator('.rule.stack', { hasText: 'Hashtags obligatorios' });
    await tags.getByRole('textbox').fill('#año-nuevo');
    await tags.getByRole('textbox').press('Enter');
    await tags.getByRole('textbox').fill('#sorteo #Navidad');
    await tags.getByRole('textbox').press('Enter');
    await expect(tags.locator('.tag')).toHaveText(['#año✕', '#sorteo✕', '#navidad✕']);
    await expectPreview(page, 'demo_1', { requiredHashtags: ['año', 'sorteo', 'navidad'] });
    await expect(page.locator('.toast.err')).toHaveCount(0);
  });

  test('excluir usuarios a mano normaliza @ y mayúsculas', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    const imp = (await api(page, 'POST', '/api/imports', { mediaId: 'demo_1' })).data;
    const someone = (await previewViaApi(page, imp.id, {})).participants[0].username;
    await openAdvanced(page);
    const users = page.locator('.rule.stack', { hasText: 'Excluir usuarios' });
    await users.getByRole('textbox').fill(`@${someone.toUpperCase()}`);
    await users.getByRole('textbox').press('Enter');
    await expect(users.locator('.tag')).toHaveText([`@${someone}✕`]);
    await expectPreview(page, 'demo_1', { excludedUsers: [someone] });
  });

  test('incluir respuestas y no excluir al organizador', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    await openAdvanced(page);
    await ruleRow(page, 'Contar respuestas a comentarios').locator('label.switch').click();
    await expectPreview(page, 'demo_1', { includeReplies: true });
    await ruleRow(page, 'Excluir a @tu_marca.demo').locator('label.switch').click();
    const p = await expectPreview(page, 'demo_1', { includeReplies: true, excludeOwner: false });
    expect(p.participants.some((x) => x.username === 'tu_marca.demo')).toBe(true);
  });

  test('un período sin comentarios deja sin participantes y no se puede sortear', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    await openAdvanced(page);
    await page.getByLabel('Desde').fill('2030-01-01T00:00');
    await expectStat(page, 'Participantes válidos', 0);
    await expect(page.locator('.actionbar .info')).toHaveText('No hay participantes válidos con estas reglas.');
    await expect(page.getByRole('button', { name: '🎲 Sortear' })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Prueba', exact: true })).toBeDisabled();
    await page.getByLabel('Desde').fill('');
    await expect(page.getByRole('button', { name: '🎲 Sortear' })).toBeEnabled();
  });

  test('un rango de fechas invertido se informa con un mensaje claro', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    await openAdvanced(page);
    await page.getByLabel('Desde').fill('2026-11-02T00:00');
    await page.getByLabel('Hasta').fill('2026-11-01T00:00');
    await expect(page.locator('.toast.err').last()).toHaveText('La fecha de inicio es posterior a la fecha límite.');
  });

  test('nombre y premio se guardan y aparecen en el resultado', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'Probando una receta');
    await page.getByText('+ Nombre del sorteo y premio (opcional)').click();
    await page.getByLabel('Nombre del sorteo').fill('Sorteo aniversario');
    await page.getByLabel('Premio').fill('Una torta');
    await expect.poll(() => stored(page, 'demo_6')).toMatchObject({ title: 'Sorteo aniversario', prize: 'Una torta' });
    await page.getByRole('button', { name: 'Prueba', exact: true }).click();
    await page.getByRole('dialog', { name: 'Sorteo en curso' }).getByRole('button', { name: 'Omitir ⏭' }).click();
    await page.getByRole('button', { name: /Ver resultados/ }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sorteo aniversario');
    await expect(page.locator('.result-hero .prize')).toHaveText('🎁 Una torta');
  });

  test('verificación manual: sugerencias y condiciones propias', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'Probando una receta');
    await openAdvanced(page);
    const checks = page.locator('.rule.stack', { hasText: 'Condiciones para revisar después del sorteo' });
    await checks.getByRole('button', { name: '+ Seguir a @tu_marca.demo' }).click();
    await checks.getByRole('textbox').fill('Comentar en la última foto');
    await checks.getByRole('textbox').blur();
    await expect(checks.locator('.tag')).toHaveText(['Seguir a @tu_marca.demo✕', 'Comentar en la última foto✕']);
    expect((await stored(page, 'demo_6')).manualChecks).toEqual(['Seguir a @tu_marca.demo', 'Comentar en la última foto']);
  });

  test('restablecer valores predeterminados', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    await ruleRow(page, 'Ganadores').getByRole('button', { name: 'Más' }).click();
    await openAdvanced(page);
    await page.getByRole('button', { name: 'Restablecer valores predeterminados' }).click();
    await expect(ruleRow(page, 'Ganadores').locator('output')).toHaveText('1');
    await expect(page.locator('details.adv')).not.toHaveAttribute('open', '');
    expect(await stored(page, 'demo_1')).toEqual({});
  });

  test('cada publicación recuerda su propia configuración', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero', { wait: false });
    await ruleRow(page, 'Ganadores').getByRole('button', { name: 'Más' }).click();
    await page.getByRole('link', { name: '← Publicaciones' }).click();
    await openPost(page, 'Gift card', { wait: false });
    await expect(ruleRow(page, 'Ganadores').locator('output')).toHaveText('1');
  });
});

test.describe('participantes', () => {
  test('la lista separa válidos y excluidos, con motivos y búsqueda', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    const imp = (await api(page, 'POST', '/api/imports', { mediaId: 'demo_1' })).data;
    const p = await previewViaApi(page, imp.id, {});
    await page.getByRole('button', { name: '👀 Ver participantes y excluidos' }).click();
    const sheet = page.getByRole('dialog', { name: 'Participantes' });
    await expect(sheet.getByRole('button', { name: `Válidos (${p.participants.length})` })).toHaveAttribute('aria-pressed', 'true');
    await expect(sheet.locator('ul.people > li')).toHaveCount(p.participants.length);
    await sheet.getByRole('searchbox').fill('@TU_MARCA');
    await expect(sheet.locator('ul.people > li')).toHaveText(['Nadie por acá.']);
    await sheet.getByRole('button', { name: `Excluidos (${p.excludedParticipants.length})` }).click();
    const owner = sheet.locator('ul.people > li', { hasText: '@tu_marca.demo' });
    await expect(owner).toContainText('Es la cuenta organizadora');
    await expect(owner).toContainText('Es una respuesta a otro comentario', { message: 'también respondió comentarios' });
    await expect(owner.locator('.why').last()).toHaveText(/^“.+”$/, { message: 'muestra uno de sus comentarios' });
    await sheet.getByRole('button', { name: 'Listo' }).click();
    await expect(sheet).toBeHidden();
  });

  test('excluir desde la lista y volver a incluir', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    const before = await statValue(page, 'Participantes válidos');
    await page.getByRole('button', { name: '👀 Ver participantes y excluidos' }).click();
    let sheet = page.getByRole('dialog', { name: 'Participantes' });
    const first = sheet.locator('ul.people > li').first();
    const name = (await first.locator('strong').textContent()).slice(1);
    await first.getByRole('button', { name: 'Excluir' }).click();
    await expect(page.locator('.toast').last()).toHaveText(`@${name} excluido`);
    await expectStat(page, 'Participantes válidos', before - 1);

    await page.getByRole('button', { name: '👀 Ver participantes y excluidos' }).click();
    sheet = page.getByRole('dialog', { name: 'Participantes' });
    await sheet.getByRole('button', { name: /^Excluidos/ }).click();
    await sheet.getByRole('searchbox').fill(name);
    const row = sheet.locator('ul.people > li', { hasText: `@${name}` });
    await expect(row).toContainText('Usuario excluido');
    await row.getByRole('button', { name: 'Incluir' }).click();
    await expect(page.locator('.toast').last()).toHaveText(`@${name} vuelve a participar`);
    await expectStat(page, 'Participantes válidos', before);
  });

  test('Escape y tocar afuera cierran la lista', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    const open = page.getByRole('button', { name: '👀 Ver participantes y excluidos' });
    await open.click();
    const sheet = page.getByRole('dialog', { name: 'Participantes' });
    await expect(sheet.getByRole('button', { name: 'Cerrar' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(open).toBeFocused();
    await open.click();
    await page.locator('.overlay').click({ position: { x: 5, y: 5 } });
    await expect(sheet).toBeHidden();
  });

  test('el CSV exportado tiene a todos, con motivos y protegido contra fórmulas', async ({ page }) => {
    await startDemo(page);
    await openPost(page, 'kit matero');
    const imp = (await api(page, 'POST', '/api/imports', { mediaId: 'demo_1' })).data;
    const p = await previewViaApi(page, imp.id, {});
    const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: '⬇︎ Exportar listado (CSV)' }).click()]);
    expect(dl.suggestedFilename()).toBe('tombola-participantes-demo_1.csv');
    const text = (await downloadBuffer(dl)).toString('utf8');
    expect(text.charCodeAt(0)).toBe(0xfeff);
    const lines = text.slice(1).trim().split('\r\n');
    expect(lines[0]).toBe('"usuario","estado","oportunidades","comentarios_validos","motivos_de_exclusion"');
    expect(lines).toHaveLength(1 + p.participants.length + p.excludedParticipants.length);
    expect(lines).toContain('"tu_marca.demo","excluido","0","0","Es una respuesta a otro comentario | Es la cuenta organizadora"');
    expect(lines.filter((l) => l.includes('"participa"'))).toHaveLength(p.participants.length);
  });
});
