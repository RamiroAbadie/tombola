// Landing page: first impression, error messages after OAuth, entry points.
import { test, expect, startDemo } from './fixtures.js';

test.describe('inicio', () => {
  test('presenta la propuesta, ofrece conectar o probar la demo y enlaza las páginas legales', async ({ page }) => {
    await page.goto('/');
    await expect(page).toHaveTitle('Tómbola · Sorteos gratis para Instagram');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sorteá entre los comentarios de tu Instagram en un minuto.');
    await expect(page.getByRole('link', { name: 'Conectar Instagram y empezar' })).toHaveAttribute('href', '/auth/instagram');
    await expect(page.getByText('La conexión con Instagram todavía no está configurada')).toBeHidden();
    await expect(page.getByRole('alert')).toBeHidden();

    for (const [link, heading] of [['Privacidad', 'Política de privacidad'], ['Términos', 'Términos de uso'], ['Eliminar mis datos', 'Eliminar mis datos']]) {
      await page.goto('/');
      await page.locator('footer').getByRole('link', { name: link }).click();
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
      await page.getByRole('link', { name: 'Inicio' }).click();
      await expect(page).toHaveURL(/\/$/);
    }
  });

  test('las preguntas frecuentes se despliegan', async ({ page }) => {
    await page.goto('/');
    const faq = page.locator('details', { hasText: '¿Es realmente gratis?' });
    await expect(faq.getByText('Sin planes, sin límites ocultos')).toBeHidden();
    await faq.locator('summary').click();
    await expect(faq.getByText('Sin planes, sin límites ocultos')).toBeVisible();
  });

  const ERRORS = {
    not_configured: 'todavía no está configurada en este servidor',
    denied: 'Cancelaste la conexión con Instagram',
    state: 'La conexión expiró o no es válida',
    oauth: 'Instagram no pudo completar la conexión',
    permissions: 'necesitamos permiso para leer los comentarios',
    expired: 'Tu conexión con Instagram venció o fue revocada',
    no_account: 'No elegiste ninguna cuenta de Instagram',
    personal: 'Tu cuenta es personal',
    'cualquier-otro': 'Instagram no pudo completar la conexión',
  };
  for (const [code, text] of Object.entries(ERRORS)) {
    test(`error=${code}: mensaje claro y la URL queda limpia`, async ({ page }) => {
      await page.goto(`/?error=${code}`);
      await expect(page.getByRole('alert')).toContainText(text);
      await expect(page).toHaveURL(/\/$/);
      const personalFaq = page.locator('details', { hasText: 'Mi cuenta es personal' });
      if (code === 'personal') await expect(personalFaq).toHaveAttribute('open', '');
      else await expect(personalFaq).not.toHaveAttribute('open', '');
    });
  }

  test('con una sesión abierta ofrece continuar en lugar de empezar de nuevo', async ({ page }) => {
    await startDemo(page);
    await page.goto('/');
    const cta = page.getByRole('link', { name: 'Continuar con la demo' });
    await expect(cta).toHaveAttribute('href', '/app');
    await expect(page.getByRole('link', { name: 'Mis sorteos' })).toBeVisible();
    await cta.click();
    await expect(page).toHaveURL(/\/app$/);
  });

  test('/app sin sesión ni resultados guardados vuelve al inicio', async ({ page }) => {
    for (const path of ['/app', '/app/draws', '/app/post/demo_1', '/app/draw/AAAA-BBBB-CCCC-DDDD']) {
      await page.goto(path);
      await expect(page, path).toHaveURL(/\/$/);
    }
  });

  test('si la demo no puede iniciar, avisa y deja reintentar', async ({ page }) => {
    await page.route('**/api/demo/start', (r) => r.fulfill({ status: 500, contentType: 'application/json', body: '{}' }), { times: 1 });
    await page.goto('/');
    const demo = page.getByRole('button', { name: 'Probar una demo sin conectar →' });
    await demo.click();
    await expect(page.getByRole('alert')).toHaveText('No se pudo iniciar la demo. Probá de nuevo.');
    await expect(demo).toBeEnabled();
    await demo.click();
    await expect(page).toHaveURL(/\/app$/);
  });

  test('la página no encontrada es amable', async ({ page }) => {
    const res = await page.goto('/no-existe');
    expect(res.status()).toBe(404);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Página no encontrada');
    await page.getByRole('link', { name: 'Volver al inicio' }).click();
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe('sin Instagram configurado en el servidor', () => {
  test.use({ serverEnv: { INSTAGRAM_APP_ID: '', INSTAGRAM_APP_SECRET: '' } });

  test('lo avisa y conectar vuelve con el mensaje; la demo funciona igual', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('La conexión con Instagram todavía no está configurada en este servidor. Podés probar todo con la demo.')).toBeVisible();
    await page.getByRole('link', { name: 'Conectar Instagram y empezar' }).click();
    await expect(page.getByRole('alert')).toContainText('todavía no está configurada');
    await startDemo(page);
  });
});
