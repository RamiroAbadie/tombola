// Shared Playwright fixtures and helpers.
//
// - `server`: a real Tómbola server per test (in-memory DB) with a fake Instagram API.
// - The browser is hermetic: every request outside the local server is blocked, except
//   the Instagram OAuth dialog (answered by `oauth`) and CDN images (a 1×1 PNG).
// - Any JS error, console error or broken static asset fails the test.
import { test as base, expect } from '@playwright/test';
import { startServer, INSTAGRAM_ENV } from '../test/helpers/server.js';
import { createFakeInstagram } from '../test/helpers/fake-instagram.js';

export { expect };

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

export const test = base.extend({
  /** Extra server environment, e.g. { EPHEMERAL_STORAGE: '1' }. */
  serverEnv: [{}, { option: true }],
  /** Demo provider options (latency per page, simulated transient failure). */
  demoOptions: [{ latencyMs: 0, flaky: false, retryBaseMs: 1 }, { option: true }],

  instagram: async ({}, use) => { await use(createFakeInstagram()); },

  server: async ({ serverEnv, demoOptions, instagram }, use) => {
    const s = await startServer({ env: { ...INSTAGRAM_ENV, ...serverEnv }, fetch: instagram.fetch, demo: demoOptions });
    await use(s);
    await s.close();
  },

  baseURL: async ({ server }, use) => { await use(server.base); },

  /** What "Instagram" answers in its login dialog: { code } or { error }. Tests may change it. */
  oauth: async ({}, use) => { await use({ code: 'codeA', error: null }); },

  context: async ({ context, oauth }, use) => {
    // Playwright does not intercept redirect targets, so the Instagram dialog is answered at the
    // first hop: the server's real 302 (with its state cookie) is rewritten to go straight back to
    // the callback, as if the person had approved (or cancelled) on instagram.com.
    await context.route(/^http:\/\/127\.0\.0\.1:\d+\/auth\/instagram(\?|$)/, async (route) => {
      const res = await route.fetch({ maxRedirects: 0 });
      const location = res.headers().location || '';
      if (!location.startsWith('https://www.instagram.com/oauth/authorize')) return route.fulfill({ response: res });
      const dialog = new URL(location);
      const back = new URL(dialog.searchParams.get('redirect_uri'));
      back.searchParams.set('state', dialog.searchParams.get('state'));
      if (oauth.error) back.searchParams.set('error', oauth.error);
      else back.searchParams.set('code', oauth.code);
      return route.fulfill({ status: 302, headers: { location: back.toString(), 'set-cookie': res.headers()['set-cookie'] } });
    });
    await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, async (route) => {
      const url = new URL(route.request().url());
      if (/(^|\.)cdninstagram\.com$|(^|\.)fbcdn\.net$/.test(url.hostname)) {
        return route.fulfill({ status: 200, contentType: 'image/png', body: PNG });
      }
      return route.abort('blockedbyclient');
    });
    await use(context);
  },

  page: async ({ page }, use, testInfo) => {
    const problems = [];
    page.on('pageerror', (e) => problems.push(`JS: ${e.message}`));
    page.on('console', (m) => {
      // Expected 4xx API answers are logged by Chrome as "Failed to load resource"; static assets are checked below.
      if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) problems.push(`console: ${m.text()}`);
    });
    page.on('response', (r) => {
      const u = new URL(r.url());
      // Sub-resources only (scripts, styles, images…): page navigations and API calls are asserted by each test.
      const type = r.request().resourceType();
      if (u.hostname === '127.0.0.1' && !['document', 'fetch', 'xhr'].includes(type) && r.status() >= 400) problems.push(`HTTP ${r.status()} ${u.pathname}`);
    });
    await use(page);
    expect(problems, 'errores de JavaScript, de consola (incluida la CSP) o recursos rotos').toEqual([]);
    expect(await page.evaluate(() => window.__xss).catch(() => undefined), 'se ejecutó código inyectado').toBeUndefined();
    void testInfo;
  },
});

// ------------------------------------------------------------------ helpers

export async function startDemo(page) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Probar una demo sin conectar →' }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.locator('.post')).toHaveCount(6);
}

export async function connectInstagram(page) {
  await page.goto('/');
  await page.getByRole('link', { name: 'Conectar Instagram y empezar' }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.locator('.post').first()).toBeVisible();
}

/** Opens a post from the grid by a fragment of its caption and waits for the import to finish. */
export async function openPost(page, caption, { wait = true } = {}) {
  await page.locator('.post', { hasText: caption }).click();
  await expect(page.getByRole('heading', { name: 'Configurá y sorteá' })).toBeVisible();
  if (wait) await expect(page.locator('.import-row strong')).toHaveText(/^✓ [\d.]+ comentarios? importados?$/, { timeout: 20_000 });
}

/** A rule row in the setup screen, by the beginning of its label. */
export const ruleRow = (page, label) => page.locator('.rule').filter({ has: page.locator('.lbl').filter({ hasText: new RegExp(`^${label}`) }) });

/** Value of a stat box in the "Resumen" card, as a number. */
export async function statValue(page, label) {
  const box = label === 'Oportunidades' ? page.locator('.stat.hero-stat b') : page.locator('.stat').filter({ has: page.locator('span', { hasText: new RegExp(`^${label}$`) }) }).locator('b');
  return Number((await box.textContent()).replace(/\./g, ''));
}

/** Waits until the stat box shows `expected` (numbers are formatted es-AR). */
export async function expectStat(page, label, expected) {
  const box = label === 'Oportunidades' ? page.locator('.stat.hero-stat b') : page.locator('.stat').filter({ has: page.locator('span', { hasText: new RegExp(`^${label}$`) }) }).locator('b');
  await expect(box).toHaveText(new Intl.NumberFormat('es-AR').format(expected));
}

/** JSON API calls with the page's cookies (same session as the UI). */
export async function api(page, method, path, body) {
  const me = await (await page.request.get('/api/me')).json();
  const res = await page.request.fetch(path, {
    method,
    headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrf || '' },
    data: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
  });
  return { status: res.status(), data: await res.json().catch(() => null) };
}

/** Imports a post through the API and waits until it is complete. */
export async function importViaApi(page, mediaId) {
  let imp = (await api(page, 'POST', '/api/imports', { mediaId })).data;
  await expect.poll(async () => (imp = (await api(page, 'GET', `/api/imports/${imp.id}`)).data).status, { timeout: 20_000 }).toBe('complete');
  return imp;
}

/** Creates a draw through the API (faster than the UI when the draw itself is not under test). */
export async function drawViaApi(page, mediaId, { mode = 'final', rules = {} } = {}) {
  const imp = await importViaApi(page, mediaId);
  const r = await api(page, 'POST', '/api/draws', { importId: imp.id, mode, rules, idempotencyKey: `e2e-${Date.now()}-${Math.random().toString(36).slice(2)}` });
  expect(r.status, JSON.stringify(r.data)).toBe(200);
  return (await api(page, 'GET', `/api/draws/${r.data.id}`)).data;
}

/** Server-side preview for the given rules: the numbers the UI must show. */
export async function previewViaApi(page, importId, rules = {}) {
  return (await api(page, 'POST', `/api/imports/${importId}/preview`, { rules })).data;
}

/** Waits for the draw show and jumps to its final screen. */
export async function skipShow(page) {
  const show = page.getByRole('dialog', { name: 'Sorteo en curso' });
  await expect(show).toBeVisible();
  await show.getByRole('button', { name: 'Omitir ⏭' }).click();
  await expect(show.locator('.show-final')).toBeVisible();
  return show;
}

export async function closeShow(page) {
  const show = page.getByRole('dialog', { name: 'Sorteo en curso' });
  await show.getByRole('button', { name: /Ver resultados/ }).click();
  await expect(show).toBeHidden();
}

/** Reads a downloaded file into a Buffer. */
export async function downloadBuffer(download) {
  const chunks = [];
  for await (const c of await download.createReadStream()) chunks.push(c);
  return Buffer.concat(chunks);
}

/** Width and height from a PNG header. */
export const pngSize = (buf) => ({ width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) });
