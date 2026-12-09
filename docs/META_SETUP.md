# Configurar la app en Meta (Instagram API)

Esta guía es para quien opera una instancia de Tómbola. Verificada contra la documentación de Meta en diciembre de 2026 (Graph API **v27.0**). Meta cambia sus paneles con frecuencia: si un nombre de menú no coincide, buscá la opción equivalente.

## Por qué *Instagram API with Instagram Login*

- Permite que la persona conecte su cuenta profesional **directamente con su usuario de Instagram**, sin necesitar una página de Facebook vinculada (la variante *with Facebook Login* sí la exige).
- Da acceso a publicaciones y comentarios de la propia cuenta, que es todo lo que un sorteo necesita.

## Permisos (los mínimos)

| Permiso | Para qué |
|---|---|
| `instagram_business_basic` | Perfil (id, usuario, tipo de cuenta), lista de publicaciones, renovar el token |
| `instagram_business_manage_comments` | **Leer** comentarios y respuestas (incluye el campo `username`). Tómbola nunca escribe, oculta ni borra comentarios. |

No se piden permisos de publicación, mensajes ni estadísticas.

## Endpoints que usa la app

| Uso | Endpoint |
|---|---|
| Autorización | `GET https://www.instagram.com/oauth/authorize?client_id&redirect_uri&response_type=code&scope&state` |
| Código → token corto (1 h) | `POST https://api.instagram.com/oauth/access_token` |
| Token corto → largo (60 días) | `GET https://graph.instagram.com/access_token?grant_type=ig_exchange_token` |
| Renovar token largo | `GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token` (token con ≥ 24 h y no vencido; la app lo hace sola cuando faltan < 20 días) |
| Perfil | `GET /v27.0/me?fields=id,user_id,username,account_type,profile_picture_url` |
| Publicaciones | `GET /v27.0/me/media` (paginado; máximo 10.000 más recientes según Meta) |
| Comentarios | `GET /v27.0/{media-id}/comments?fields=…,replies{…}&limit=50` (máx. 50 por página, cursor `after`) |
| Respuestas restantes | `GET /v27.0/{comment-id}/replies` |

## Dos maneras de conectar: Instagram login o Unified login

Desde fines de 2026, Meta ya no ofrece *API setup with Instagram login* a las apps nuevas: solo **API setup with Unified login** (además de la variante con Facebook, que exige página de Facebook y Tómbola no usa). Tómbola soporta las dos:

| | Instagram login (apps anteriores) | Unified login (apps nuevas) |
|---|---|---|
| Se activa con | `INSTAGRAM_CONFIG_ID` vacío | `INSTAGRAM_CONFIG_ID` = ID de la configuración |
| `INSTAGRAM_APP_ID` / `_SECRET` | **Instagram** app ID / secret | **Meta** app ID / secret (*Configuración → Básica*) |
| Pantalla de conexión | `instagram.com/oauth/authorize` | `facebook.com/dialog/oauth` con `config_id` (se puede entrar con Instagram) |
| API | `graph.instagram.com` | `graph.facebook.com` (cuenta desde `/me/assigned_instagram_accounts`) |
| Permisos | `instagram_business_basic`, `instagram_business_manage_comments` | `instagram_basic`, `instagram_manage_comments` |
| Token | De la persona, 60 días, la app lo renueva | De usuario del sistema del portfolio; vencimiento elegido en la configuración (recomendado: **Never**). La app no lo renueva: al vencer, se reconecta. |
| Portfolio comercial | No hace falta | **Obligatorio** para la app, y quien conecta elige (o crea) uno propio |

Para una app nueva, seguí la guía [USO_PERSONAL.md](USO_PERSONAL.md#paso-2--crear-la-app-de-meta-y-conectarla-con-render-vos) (paso 2): explica el portfolio, la configuración y qué copiar. El resto de esta página describe la variante con Instagram login; los permisos y el proceso de App Review son equivalentes con los nombres `instagram_basic` / `instagram_manage_comments`.

> Fuente: documentación de Meta *Instagram API with Unified Login* (diciembre de 2026). No documenta todavía dónde se configuran los callbacks de desautorización y eliminación de datos para esta variante; Tómbola los sigue atendiendo en `/meta/deauthorize` y `/meta/data-deletion`, y la persona siempre puede borrar sus datos desde la app.

## Paso a paso (Instagram login)

### 1. Crear la app

1. Entrá a <https://developers.facebook.com/apps> con una cuenta de desarrollador de Meta.
2. **Crear app** → caso de uso relacionado con **Instagram** (administrar mensajes y contenido) → tipo **Negocio (Business)**. Meta exige app de tipo Business para el producto Instagram.
3. En el panel de la app: **Instagram → Configuración de la API con inicio de sesión de Instagram** (*API setup with Instagram login*).
4. Copiá **Instagram app ID** y **Instagram app secret** (no confundir con el ID de la app de Facebook) a `.env`:

   ```env
   INSTAGRAM_APP_ID=...
   INSTAGRAM_APP_SECRET=...
   PUBLIC_BASE_URL=https://tu-dominio.com
   TOKEN_ENCRYPTION_KEY=   # node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

### 2. Inicio de sesión de Instagram para empresas

En **Configurar el inicio de sesión de Instagram para empresas** (*Business login settings*):

| Campo | Valor |
|---|---|
| OAuth redirect URIs | `https://tu-dominio.com/auth/instagram/callback` |
| Deauthorize callback URL | `https://tu-dominio.com/meta/deauthorize` |
| Data deletion request URL | `https://tu-dominio.com/meta/data-deletion` |

La redirect URI debe coincidir **exactamente** (protocolo, dominio, ruta) con `PUBLIC_BASE_URL` + `/auth/instagram/callback`. Meta exige HTTPS.

Ambos callbacks reciben un `signed_request` firmado con HMAC-SHA256 y el app secret; la app lo verifica y borra **todos** los datos de esa cuenta. El de eliminación responde `{ url, confirmation_code }` con una página de estado (`/eliminar-datos/estado?codigo=…`).

> El formato de `signed_request` y la respuesta `{url, confirmation_code}` son los estándar de Meta para callbacks de eliminación de datos; las páginas específicas de Instagram Login no los detallan. Probalo desde el panel de Meta cuando lo configures.

### 3. Configuración básica de la app

En **Configuración de la app → Básica**:

- **URL de la política de privacidad**: `https://tu-dominio.com/privacidad`
- **URL de las condiciones del servicio**: `https://tu-dominio.com/terminos`
- **Eliminación de datos de usuario**: URL de instrucciones `https://tu-dominio.com/eliminar-datos` (o el callback del paso 2)
- Ícono de la app (1024×1024), categoría y correo de contacto.

Completá también `OPERATOR_NAME` y `CONTACT_EMAIL` en `.env`: aparecen en la política de privacidad.

### 4. Probar en modo desarrollo (Standard Access)

Sin App Review, la app solo funciona con cuentas que tengan **un rol** en ella:

1. **Roles de la app → Roles → Agregar personas → Evaluador de Instagram** (*Instagram Tester*) e ingresá el usuario.
2. La persona acepta la invitación desde Instagram: **Configuración → Permisos de sitios web → Apps y sitios web → Invitaciones de evaluador** (en la web: instagram.com → Configuración → Apps y sitios web).
3. La cuenta debe ser **profesional** (Empresa o Creador).
4. Entrá a tu instancia y tocá **Conectar Instagram y empezar**.

Esto ya alcanza para que vos (y hasta las cuentas que agregues como evaluadoras) usen la herramienta sin revisión de Meta.

### 5. Abrirla a cualquier cuenta (Advanced Access)

Para servir a cuentas que **no** tienen rol en la app hace falta **Advanced Access** en ambos permisos, y para eso:

1. **Verificación del negocio** (*Business Verification*) en el portfolio comercial de Meta que es dueño de la app. Requiere datos y documentación de una persona u organización real.
2. **App Review** de `instagram_business_basic` y `instagram_business_manage_comments`:
   - Descripción de uso: “La app lee los comentarios de una publicación del usuario autenticado para realizar un sorteo entre quienes comentaron. No publica, modifica ni elimina contenido. Los comentarios se borran a las 48 h.”
   - **Screencast** mostrando: inicio de sesión con Instagram → selección de una publicación → importación de comentarios → configuración → sorteo → resultados → desconexión y borrado de datos.
   - Instrucciones de prueba para los revisores (pueden usar una cuenta profesional de prueba propia agregada como evaluadora, más la demo).
3. Con la revisión aprobada, poné la app en modo **Activo / Live**.

Después Meta pide un **Data Use Checkup** anual: respondelo a tiempo para no perder el acceso.

### 6. Límites de uso

- Límite de *Business Use Case*: `4800 × impresiones` llamadas por cuenta en 24 h móviles (por par app-usuario). En la práctica, una publicación con 10.000 comentarios son ~200 páginas: muy por debajo.
- Si Instagram devuelve un error de límite (códigos `4`, `17`, `32`, `613`, `80002`) la app espera con backoff exponencial y, si persiste, marca la importación como incompleta con un mensaje claro. **Nunca** declara completa una importación con páginas pendientes.

## Qué funciona en desarrollo y qué requiere aprobación

| | Desarrollo (Standard) | Producción (Advanced + App Review + verificación) |
|---|---|---|
| Tu propia cuenta (con rol) | ✅ | ✅ |
| Cuentas agregadas como evaluadoras | ✅ | ✅ |
| Cualquier cuenta profesional | ❌ | ✅ |
| Cuentas personales | ❌ (la API no las soporta) | ❌ |
| Modo demo | ✅ | ✅ |
