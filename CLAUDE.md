# Tómbola: instrucciones para Claude

App gratuita de sorteos de Instagram. Node 24, sin dependencias de runtime (solo
`@playwright/test` como devDependency). Estrategia completa de tests en
[docs/TESTING.md](docs/TESTING.md).

## Definition of Done (obligatoria)

Un cambio en `src/`, `public/`, `scripts/`, `test/` o `e2e/` **no está terminado**
hasta que se cumplen las cinco condiciones:

1. **Tests nuevos o actualizados que prueben el cambio**, escritos antes de darlo por hecho:
   - Lógica, API, servidor y scripts: `test/*.test.js` (`node:test`). Probá el caso feliz,
     los bordes y los errores: entradas inválidas, límites, permisos, concurrencia.
   - Cualquier cosa que el usuario vea o toque: `e2e/*.spec.js` (Playwright). El test pasa
     por la interfaz real, con clics, teclado y lo que efectivamente se muestra, y no solo por la API.
   - Bug corregido: primero un test que lo reproduzca y falle, después el arreglo.
2. **`npm run check` pasa completo.** Corre los tests con cobertura mínima (98 % líneas,
   90 % ramas, 95 % funciones) y la suite E2E en escritorio y móvil.
3. **No se debilita la red de seguridad.** Están prohibidos:
   - bajar los umbrales de cobertura;
   - borrar, saltear (`skip`/`only`/`todo`) o aflojar tests que siguen aplicando;
   - agregar `retries` para tapar flakiness.

   Si un test existente queda mal por un cambio intencional de comportamiento, se actualiza
   y se explica por qué.
4. **Compatibilidad del motor.** Los vectores de [test/golden.test.js](test/golden.test.js)
   no se tocan. Si el algoritmo de sorteo cambia, se sube `ENGINE_VERSION` en
   `src/engine.js` y se agregan vectores nuevos; los viejos se conservan, porque así se
   pueden seguir verificando los sorteos anteriores.
5. **Tests herméticos.** Nunca se llama a Instagram ni a ninguna red real. Se usa el fake de
   `test/helpers/fake-instagram.js`, y en E2E los fixtures de `e2e/fixtures.js` interceptan
   OAuth y bloquean todo lo externo.

El hook Stop `.claude/hooks/require-tests.sh` hace cumplir los puntos 1 y 2: bloquea el fin
del turno si cambió código de producción sin cambios en los tests, o si `npm run check`
falla. Si no pasa, arreglá la causa. Si un cambio de verdad no admite tests (por ejemplo,
solo texto de documentación dentro de `public/`), explicáselo a la persona y pedile
confirmación; no intentes esquivar el hook.

## Herramientas de test

- `test/helpers/server.js`:
  - `startServer({ env, fetch, demo })` levanta la app en un puerto libre;
  - `restart()` reinicia con la base vacía, como un reinicio de Render;
  - `Client` maneja cookies, CSRF, demo, OAuth e importación.
- `test/helpers/fake-instagram.js`: Graph API falsa con cuentas, posts y comentarios
  paginados. Permite revocar tokens y forzar errores con `failNext`.
- `e2e/fixtures.js`: un servidor por test. Cada test falla si aparecen errores de consola,
  recursos rotos o una ejecución XSS (`window.__xss`). Helpers: `startDemo`,
  `connectInstagram`, `openPost`, `api`, `drawViaApi`, `skipShow`, etc.

## Comandos

```bash
npm test                  # unitarios + API (rápido)
npm run test:coverage     # lo mismo con umbrales de cobertura
npm run test:e2e          # Playwright (requiere: npm run test:e2e:install)
npm run test:e2e:ui       # Playwright en modo interactivo
npm run check             # todo lo anterior: lo que exige la Definition of Done
```

## Otras reglas del proyecto

- Costo cero: nada de dependencias de runtime ni servicios pagos.
- Todo tiene que funcionar también con `EPHEMERAL_STORAGE=1` (Render free, sin disco).
- No hacer commit ni push sin que la persona lo pida. Antes de un push, mostrarle un
  resumen y esperar su confirmación explícita.
