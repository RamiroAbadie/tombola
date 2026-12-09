# 🎟️ Tómbola

**Sorteos gratis, simples y transparentes con los comentarios de tus publicaciones de Instagram.**

Conectás tu cuenta con el inicio de sesión oficial de Instagram, elegís la publicación y sorteás. Sin registrarte, sin contraseñas, sin publicidad.

- Importa **todos** los comentarios accesibles (paginación, reintentos, sin duplicados, respuestas incluidas).
- Reglas simples por defecto y opciones avanzadas cuando hacen falta: menciones mínimas, una participación por persona / comentario / mención, palabras, hashtags, fechas, exclusiones…
- Vista previa en vivo: participantes válidos, excluidos y por qué, exportable a CSV.
- Motor de sorteo criptográfico, independiente de la animación, con resultado congelado, registro con hashes SHA-256 y archivo de verificación reproducible.
- Animación con cuenta regresiva y confeti, pensada para grabar la pantalla.
- Imagen para post e historia, certificado PDF, enlace público opcional, descalificación con paso al suplente (con historial).
- **Modo demo** completo, sin credenciales.

> Tómbola no está afiliada, respaldada ni patrocinada por Instagram ni por Meta.

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/RamiroAbadie/tombola)

---

## Probarlo en 1 minuto

Requisitos: **Node.js 22.13 o superior** (recomendado 24). No hay dependencias que instalar.

```bash
npm start
```

Abrí **http://localhost:3000** y tocá **“Probar una demo sin conectar”**.

Con Docker:

```bash
docker compose up --build
```

### Qué podés probar en la demo

La demo crea una cuenta ficticia (`@tu_marca.demo`) con 6 publicaciones. Todo pasa por el mismo código que la integración real (importador, filtros, motor, resultados); solo cambia la fuente de datos.

| Publicación | Para probar |
|---|---|
| 🧉 Kit matero (187 comentarios) | Sorteo básico, menciones mínimas |
| 🎟️ Festival (2.481 comentarios) | Miles de comentarios, barra de progreso, un error temporal simulado que se reintenta solo, respuestas |
| 💳 Gift card (65) | Palabra requerida (“quiero”), mención |
| 🎧 Auriculares (871) | Hashtag obligatorio (`#yoquiero`) |
| 📸 / 🍩 (24 y 10) | Publicaciones chicas |

Los datos incluyen usuarios repetidos, comentarios duplicados, automenciones, comentarios de la propia cuenta, respuestas y un email (que no cuenta como mención). Todo resultado de la demo queda marcado como **DEMO · datos ficticios**, también en imágenes, PDF y página pública.

---

## Uso personal gratis, sin VPS (Render)

Para usarla vos o una persona de confianza sin pagar servidor: desplegala con el botón **Deploy to Render** (plan gratuito) y conectá tu app de Meta **en modo desarrollo**, agregando a esa persona como *Instagram Tester*. No hace falta App Review ni verificación del negocio.

Guía paso a paso, pensada para quien no conoce Meta ni Render: **[docs/USO_PERSONAL.md](docs/USO_PERSONAL.md)**.

En el plan gratuito el servicio se apaga tras 15 minutos sin visitas y su disco se borra. Por eso el Blueprint ([`render.yaml`](render.yaml)) activa el **modo de almacenamiento efímero** (`EPHEMERAL_STORAGE=1`):

- La app avisa que los datos son temporales.
- Al terminar la animación ofrece **💾 Guardar resultado** (certificado PDF + archivo de verificación).
- Cada resultado queda copiado en el navegador (sin participantes ni comentarios), así se sigue viendo desde **Mis sorteos** aunque el servidor lo haya perdido.
- El enlace público queda desactivado.

`PUBLIC_BASE_URL` no hace falta en Render: se usa `RENDER_EXTERNAL_URL`.

## Conectar Instagram de verdad

1. Creá la app en Meta y configurala: **[docs/META_SETUP.md](docs/META_SETUP.md)** (paso a paso, permisos, App Review).
2. Copiá `.env.example` a `.env` y completá `INSTAGRAM_APP_ID`, `INSTAGRAM_APP_SECRET`, `PUBLIC_BASE_URL` y `TOKEN_ENCRYPTION_KEY`. Si tu app de Meta usa *Unified login* (las apps nuevas desde fines de 2026), también `INSTAGRAM_CONFIG_ID`.
3. `npm start` (o `docker compose up -d --build`).

Instagram exige HTTPS en la URL de retorno de OAuth, así que para la integración real necesitás un dominio con HTTPS (ver [docs/DESPLIEGUE.md](docs/DESPLIEGUE.md)).

### Quién puede usarlo

- Solo **cuentas profesionales** de Instagram (Empresa o Creador). Las personales no son compatibles con la API; la app explica cómo cambiar gratis.
- Mientras la app de Meta esté en desarrollo (**Standard Access**), solo cuentas con un rol en la app (por ejemplo, *Instagram Tester*).
- Para que **cualquier** cuenta profesional pueda usarlo hace falta **Advanced Access**, que requiere **App Review** y **verificación del negocio** en Meta. Detalles en [docs/META_SETUP.md](docs/META_SETUP.md).

### Lo que la API **no** permite (y la app no promete)

- Saber quién **sigue** a la cuenta o quién dio **“me gusta”**. Esas condiciones se cargan como *verificación manual*: se revisan después del sorteo y, si un ganador no cumple, se lo descalifica y pasa el suplente (queda registrado).
- Leer comentarios de **cuentas personales** o de publicaciones de **otras cuentas**: solo las publicaciones de la cuenta conectada.
- Leer comentarios **ocultos/restringidos**, de contenido con restricción de edad, o de vivos que ya terminaron. Por eso el total importado puede ser menor que el contador de Instagram; la app lo indica.
- Según la variante de login de Meta, algunos campos (como la descripción de la publicación) pueden no estar disponibles según la versión: la app degrada sin romperse.

---

## Cómo funciona por dentro

```
navegador (HTML + JS sin build)  ──►  Node.js (http nativo)  ──►  SQLite (node:sqlite)
                                          │
                                          └──►  graph.instagram.com (API oficial)
```

| Carpeta | Contenido |
|---|---|
| `src/app.js` | Servidor, rutas, sesiones, CSRF, rate limit, OAuth, callbacks de Meta |
| `src/instagram.js` | Cliente de la API oficial: OAuth, tokens de 60 días, publicaciones, comentarios, respuestas, reintentos |
| `src/demo.js` | Proveedor ficticio con la **misma interfaz** que el real |
| `src/importer.js` | Importación paginada, deduplicación, reintentos, estado completo/incompleto |
| `src/eligibility.js` | Reglas → participantes, motivos de exclusión, oportunidades |
| `src/engine.js` | Motor de sorteo, hashes y verificación |
| `src/draws.js` | Sorteos: congelado, idempotencia, descalificaciones con cadena de hashes |
| `src/pdf.js` | Certificado PDF (sin dependencias) |
| `src/pages.js` | Página pública del resultado y páginas legales (render en servidor) |
| `src/shared/` | Reglas por defecto y textos compartidos entre servidor y navegador |
| `public/` | Interfaz (landing, app, animación, confeti, imágenes para compartir) |
| `scripts/verify-draw.js` | Verificación independiente de un sorteo |

Garantías del sorteo y sus límites: **[docs/EQUIDAD.md](docs/EQUIDAD.md)**.
Seguridad, privacidad y pendientes legales: **[docs/PRIVACIDAD_Y_SEGURIDAD.md](docs/PRIVACIDAD_Y_SEGURIDAD.md)**.

### Verificar un sorteo

Desde la pantalla de resultados, descargá el **archivo de verificación** y ejecutá:

```bash
npm run verify -- tombola-verificacion-XXXX-XXXX-XXXX-XXXX.json
```

Recalcula los hashes, vuelve a ejecutar la selección a partir de la semilla y la lista congelada, y valida la cadena de cambios posteriores.

---

## Tests

```bash
npm test                   # unitarios + API
npm run test:e2e:install   # una vez: Chromium para los tests de interfaz
npm run check              # todo: cobertura mínima + tests de interfaz (escritorio y móvil)
npm run test:e2e:ui        # tests de interfaz en modo interactivo
```

Ningún test toca Instagram ni internet. Estrategia, mapa de tests y cómo escribir uno nuevo: [docs/TESTING.md](docs/TESTING.md). Todo cambio tiene que traer sus tests y pasar `npm run check`; CI lo verifica en cada push.

Cubren: importación paginada (páginas superpuestas, hilos de respuestas, reintentos, errores de token, importaciones incompletas), detección de menciones y hashtags, duplicados, todas las reglas y sus combinaciones, cálculo de oportunidades, selección sin reemplazo, distribución ponderada, ganadores no repetidos, idempotencia con solicitudes concurrentes, aislamiento entre cuentas, OAuth (`state`, cancelación, código inválido), CSRF, cifrado de tokens, `signed_request` de Meta, integridad y detección de manipulación, enlace público sin datos privados, escape de HTML, eliminación de datos, URL y clave de Render, modo de almacenamiento efímero.

---

## Configuración

Todas las variables están documentadas en [`.env.example`](.env.example). Sin credenciales de Instagram, la app corre en modo solo-demo.

## Despliegue y costos

Ver **[docs/DESPLIEGUE.md](docs/DESPLIEGUE.md)**: VPS con Docker + HTTPS automático, copias de seguridad, costos estimados y alternativas para no pagar servidor. Para uso personal gratuito: **[docs/USO_PERSONAL.md](docs/USO_PERSONAL.md)**.

---

## Licencia

[PolyForm Noncommercial 1.0.0](LICENSE.md). Podés usar, estudiar, modificar y compartir el código libremente **con fines no comerciales**. No está permitido usarlo con fines comerciales (por ejemplo, ofrecerlo como servicio pago). Es una licencia de *código disponible*: no es “open source” según la definición de la OSI, justamente porque restringe el uso comercial.

Required Notice: Copyright (c) 2026 Ramiro Abadie (https://github.com/RamiroAbadie)
