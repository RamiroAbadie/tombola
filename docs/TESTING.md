# Tests de Tómbola

Esta guía explica cómo está probada la app, cómo correr los tests y qué tiene que cumplir
un cambio para darse por terminado.

## Estrategia

| Capa | Herramienta | Qué prueba | Dónde |
|---|---|---|---|
| Unitaria | `node:test` | Motor de sorteo, reglas, menciones, cifrado, parsers, helpers del frontend | `test/*.test.js` |
| API / servidor | `node:test` y servidor real en un puerto libre | Rutas HTTP, CSRF, OAuth, rate limit, errores de Instagram, almacenamiento efímero | `test/*.test.js` |
| Compatibilidad | Vectores fijos ("golden") | Con la misma semilla, el sorteo sale igual que siempre | `test/golden.test.js` |
| Interfaz (E2E) | Playwright, Chromium de escritorio y Pixel 7 | Flujos completos tal como los usa una persona | `e2e/*.spec.js` |

Principios:

- **Herméticos.** Ningún test toca Instagram ni internet. La API de Instagram se simula con
  `test/helpers/fake-instagram.js`. En E2E, el navegador además bloquea por DNS todo lo que
  no sea `127.0.0.1`.
- **Aislados.** Cada test levanta su propio servidor con una base en memoria, así que no hay
  estado compartido entre tests.
- **Estrictos.** Un test E2E falla, aunque sus asserts pasen, si durante la prueba hubo:
  - errores de consola o excepciones de página;
  - recursos que respondieron con 4xx o 5xx;
  - código inyectado que se ejecutó (`window.__xss`).
- **Deterministas.** Animaciones reducidas, zona horaria y locale fijos, y ningún `retries`.

## Cómo correrlos

```bash
npm install
npm run test:e2e:install   # una vez: descarga Chromium para Playwright

npm test                   # unitarios + API, unos segundos
npm run test:coverage      # lo mismo, con umbrales de cobertura
npm run test:e2e           # interfaz, unos 2-3 minutos
npm run test:e2e:ui        # Playwright interactivo: ver, pausar y depurar cada paso
npm run check              # todo: lo que exige la Definition of Done y lo que corre CI
```

Para correr un solo archivo o un solo test:

```bash
node --test test/engine.test.js
npx playwright test e2e/rules.spec.js -g "hashtags"
npx playwright test --project=mobile
```

Cuando un test E2E falla, Playwright guarda la traza en `test-results/`. Se abre con
`npx playwright show-trace <archivo.zip>`.

## Umbrales de cobertura

`npm run test:coverage` falla si la cobertura de `src/`, `scripts/`, `public/js/csv.js` y
`public/js/saved.js` baja de **98 % en líneas, 90 % en ramas y 95 % en funciones**. El
resto del frontend se cubre con los tests E2E.

## Mapa de tests

### `test/` (node:test)

| Archivo | Cubre |
|---|---|
| `engine.test.js`, `golden.test.js` | Motor de sorteo: selección sin reemplazo, peso por oportunidades, hashes, vectores fijos de `ENGINE_VERSION 1`, entradas inválidas |
| `eligibility.test.js`, `eligibility-edge.test.js` | Menciones, hashtags, validación y normalización de reglas, oportunidades, historial de descalificaciones |
| `importer.test.js` | Importación paginada, hilos de respuestas, reintentos, importaciones incompletas |
| `instagram.test.js` | Cliente de la Graph API: clasificación de errores, reintentos, normalización |
| `api.test.js` | Autenticación, flujo completo con Instagram simulado, sorteos, privacidad y borrado de datos |
| `accounts.test.js` | Cuentas, sesiones, renovación de tokens, retención (`purgeExpired`) |
| `connection.test.js` | Conexión guardada cifrada en el navegador (`tb_conn`) |
| `unified.test.js` | Meta Unified login (`INSTAGRAM_CONFIG_ID`) |
| `http.test.js` | Helpers HTTP, solicitudes malformadas, rate limit, `TRUST_PROXY`, callbacks de Meta |
| `config.test.js`, `render.test.js` | `.env`, variables, clave de cifrado, configuración de Render y almacenamiento efímero |
| `documents.test.js` | Resumen de reglas, certificado PDF, página pública del resultado, `npm run verify` |
| `frontend.test.js` | `csv.js`, `saved.js`, filtro de URLs del DOM |

### `e2e/` (Playwright)

| Archivo | Cubre |
|---|---|
| `landing.spec.js` | Inicio, modo solo-demo cuando el servidor no tiene credenciales de Instagram |
| `demo-flow.spec.js` | Publicaciones, importación, vista previa, error temporal de Instagram, sorteo, animación, sesión |
| `rules.spec.js` | Cada regla configurable desde la interfaz, chips, validaciones, lista de participantes |
| `result.spec.js` | Pantalla de resultado, certificado, enlace público, "Mis sorteos" |
| `instagram.spec.js` | Conectar Instagram (OAuth interceptado), sorteo con comentarios reales simulados, revocación y desconexión |
| `ephemeral.spec.js` | Comportamiento con `EPHEMERAL_STORAGE=1`, incluido el reinicio del servidor |
| `quality.spec.js` | XSS en contenido de Instagram, desbordes en pantallas chicas, accesibilidad básica, teclado, diálogos |

## Cómo escribir un test nuevo

**API / servidor:**

```js
import { startServer, Client, INSTAGRAM_ENV } from './helpers/server.js';
import { createFakeInstagram } from './helpers/fake-instagram.js';

const ig = createFakeInstagram();
const server = await startServer({ env: INSTAGRAM_ENV, fetch: ig.fetch });
const client = new Client(server.base);
await client.oauth('codeA');            // conecta la cuenta falsa marca_a
// ...asserts...
await server.close();
```

**Interfaz:**

```js
import { test, expect, startDemo, openPost } from './fixtures.js';

test('lo que ve la persona', async ({ page }) => {
  await startDemo(page);
  await openPost(page, 'kit matero');      // por el texto visible del post
  await expect(page.getByRole('button', { name: /Sortear/ })).toBeEnabled();
});
```

Pautas:

- Buscá los elementos por rol y por texto visible (`getByRole`, `getByLabel`), no por clases CSS.
- Verificá lo que la persona ve, y no solo el estado interno.
- Para un servidor con otras variables: `test.use({ serverEnv: { ... } })`.

## Definition of Done

Las reglas completas están en [`CLAUDE.md`](../CLAUDE.md). En resumen:

1. Todo cambio trae tests que lo prueban. Los cambios de interfaz se prueban por la interfaz.
2. `npm run check` pasa.
3. No se bajan umbrales ni se borran o saltean tests que siguen aplicando.
4. Los vectores golden solo cambian junto con una nueva `ENGINE_VERSION`.

Dos mecanismos hacen cumplir estas reglas:

- **CI.** `.github/workflows/tests.yml` corre `npm run test:coverage` y `npm run test:e2e`
  en cada push y pull request.
- **Claude Code.** El hook Stop `.claude/hooks/require-tests.sh` no deja cerrar una tarea si
  cambió código de producción sin cambios en los tests, o si `npm run check` falla. Si el
  árbol no cambió desde la última verificación exitosa, no vuelve a correr la suite.
