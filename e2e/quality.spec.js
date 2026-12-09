// Cross-cutting quality: injection safety, responsive layout, accessibility basics, keyboard use.
import { test, expect, startDemo, drawViaApi, api } from './fixtures.js';

const HOSTILE = '<img src=x onerror="window.__xss=1"><script>window.__xss=1</script>';

test.describe('seguridad en la interfaz', () => {
  test('un título con HTML se muestra como texto en el resultado, la animación, el historial y la página pública', async ({ page, context }) => {
    await startDemo(page);
    const d = await drawViaApi(page, 'demo_1', { rules: { title: HOSTILE, prize: HOSTILE } });
    // El enlace público solo se puede activar en sorteos definitivos: este lo es.
    expect((await api(page, 'POST', `/api/draws/${d.id}/public`, { public: true })).status).toBe(200);

    await page.goto(`/app/draw/${d.id}?show=1`);
    const show = page.getByRole('dialog', { name: 'Sorteo en curso' });
    await expect(show.locator('.show-title')).toHaveText(HOSTILE);
    await show.getByRole('button', { name: 'Omitir ⏭' }).click();
    await show.getByRole('button', { name: 'Ver resultados' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(HOSTILE);
    await expect(page.locator('.result-hero .prize')).toHaveText(`🎁 ${HOSTILE}`);

    await page.goto('/app/draws');
    await expect(page.locator('.draw-item strong')).toHaveText(HOSTILE);

    const pub = await context.newPage();
    await pub.goto(`/r/${d.id}`);
    await expect(pub.getByRole('heading', { level: 1 })).toHaveText(HOSTILE);
    expect(await pub.evaluate(() => window.__xss)).toBeUndefined();
    await expect(page.locator('img[src="x"]')).toHaveCount(0);
  });

  test('la app no se puede embeber en un iframe de otro sitio (clickjacking)', async ({ page, server }) => {
    const res = await page.request.get(`${server.base}/app`);
    expect(res.headers()['x-frame-options']).toBe('DENY');
    expect(res.headers()['content-security-policy']).toContain("frame-ancestors 'none'");
  });

  test('las cookies de sesión no son accesibles desde JavaScript', async ({ page }) => {
    await startDemo(page);
    expect(await page.evaluate(() => document.cookie)).toBe('');
    const sid = (await page.context().cookies()).find((c) => c.name === 'tb_sid');
    expect(sid).toMatchObject({ httpOnly: true, sameSite: 'Lax' });
  });
});

test.describe('diseño adaptable', () => {
  test('ninguna pantalla tiene desplazamiento horizontal', async ({ page }) => {
    const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    for (const path of ['/', '/privacidad', '/terminos', '/eliminar-datos']) {
      await page.goto(path);
      expect(await overflow(), path).toBeLessThanOrEqual(0);
    }
    await startDemo(page);
    expect(await overflow(), '/app').toBeLessThanOrEqual(0);
    const d = await drawViaApi(page, 'demo_2', { rules: { winners: 5, title: 'Un título muy largo '.repeat(4).trim(), manualChecks: ['Seguir a la cuenta oficial de la marca'] } });
    for (const path of ['/app/post/demo_2', '/app/draws', `/app/draw/${d.id}`]) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      expect(await overflow(), path).toBeLessThanOrEqual(0);
    }
    for (const summary of await page.locator('details.more summary').all()) await summary.click();
    expect(await overflow(), 'detalles abiertos con hashes largos').toBeLessThanOrEqual(0);
  });
});

test.describe('accesibilidad básica', () => {
  async function audit(page, where) {
    const issues = await page.evaluate(() => {
      const visible = (el) => el.offsetParent !== null || el.getClientRects().length > 0;
      const out = [];
      if (document.documentElement.lang !== 'es') out.push('falta lang="es"');
      const h1 = [...document.querySelectorAll('h1')].filter(visible);
      if (h1.length !== 1) out.push(`${h1.length} h1 visibles`);
      for (const el of document.querySelectorAll('button, a[href]')) {
        if (!visible(el)) continue;
        const name = (el.getAttribute('aria-label') || el.textContent || el.title || el.querySelector('img[alt]')?.alt || '').trim();
        if (!name) out.push(`${el.tagName} sin nombre accesible: ${el.outerHTML.slice(0, 80)}`);
      }
      for (const el of document.querySelectorAll('input, select, textarea')) {
        if (!visible(el) || el.type === 'hidden') continue;
        const labelled = el.getAttribute('aria-label') || el.closest('label') || (el.id && document.querySelector(`label[for="${el.id}"]`)) || el.placeholder;
        if (!labelled) out.push(`campo sin etiqueta: ${el.outerHTML.slice(0, 80)}`);
      }
      for (const img of document.querySelectorAll('img')) if (!img.hasAttribute('alt')) out.push(`img sin alt: ${img.src}`);
      return out;
    });
    expect(issues, where).toEqual([]);
  }

  test('estructura, nombres accesibles y etiquetas en las pantallas principales', async ({ page }) => {
    await page.goto('/');
    await audit(page, 'inicio');
    await startDemo(page);
    await audit(page, 'publicaciones');
    const d = await drawViaApi(page, 'demo_1', { rules: { winners: 2, manualChecks: ['Seguir'] } });
    await page.goto('/app/post/demo_1');
    await expect(page.locator('.import-row strong')).toHaveText(/importados$/);
    await page.locator('details.adv summary').click();
    await audit(page, 'configuración');
    await page.goto(`/app/draw/${d.id}`);
    await expect(page.locator('.winner-card')).toHaveCount(2);
    await audit(page, 'resultado');
    await page.goto('/app/draws');
    await expect(page.locator('.draw-item')).toHaveCount(1);
    await audit(page, 'mis sorteos');
  });

  test('se puede iniciar la demo y abrir una publicación solo con el teclado', async ({ page, isMobile }) => {
    test.skip(isMobile, 'navegación con teclado físico: solo escritorio');
    await page.goto('/');
    await page.getByRole('button', { name: 'Probar una demo sin conectar →' }).focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/app$/);
    await page.locator('.post').first().focus();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { name: 'Configurá y sorteá' })).toBeVisible();
  });

  test('los diálogos de confirmación toman el foco y Escape cancela', async ({ page }) => {
    await startDemo(page);
    await page.goto('/app/post/demo_6');
    await expect(page.locator('.import-row strong')).toHaveText(/importados$/);
    await page.getByRole('button', { name: '🎲 Sortear' }).click();
    const dialog = page.getByRole('dialog', { name: '¿Listo para sortear?' });
    await expect(dialog).toHaveAttribute('aria-modal', 'true');
    await expect(dialog.getByRole('button', { name: 'Cerrar' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect((await api(page, 'GET', '/api/draws')).data.draws).toHaveLength(0);
  });
});
