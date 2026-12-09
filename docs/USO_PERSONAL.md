# Uso personal: Tómbola gratis en Render, para una amiga

Esta guía es para tener tu propia Tómbola **sin pagar servidor** y que una persona de confianza (en este ejemplo, tu amiga) la use con su Instagram. No hace falta saber de Meta ni de Render: seguí los pasos en orden.

**Cómo queda armado:**

- La app corre en el **plan gratuito de Render** (vos sos el dueño del servicio).
- La conexión con Instagram usa **tu app de Meta en modo desarrollo**. En ese modo, Meta solo deja conectarse a cuentas que agregues a mano como evaluadoras (*Instagram Testers*). Por eso no hace falta App Review ni verificación del negocio.
- Tu amiga entra con el enlace de Render, conecta su Instagram y sortea.

> Datos verificados en la documentación oficial de Render y de Meta en diciembre de 2026. Los paneles cambian seguido: si un botón tiene otro nombre, buscá el equivalente.

---

## Lo que conviene saber antes (plan gratuito de Render)

| Qué pasa | Qué significa para ustedes |
|---|---|
| El servicio **se apaga tras 15 minutos sin visitas** | Normal: se vuelve a encender solo con la próxima visita. |
| **Tarda alrededor de un minuto** en volver a arrancar | La primera carga después de un rato es lenta. Esperá, no hace falta recargar varias veces. |
| El disco es **efímero**: todo lo guardado en el servidor **se borra** al apagarse, reiniciarse o actualizarse | Comentarios importados y sorteos del servidor desaparecen. Por eso la app avisa y ayuda a **guardar los resultados** (ver el paso 5). La conexión con Instagram no se pierde: queda guardada, cifrada, en el navegador. |
| 750 horas gratis por mes | Alcanza para un servicio encendido todo el mes. Las horas apagado no cuentan. |

Por todo esto, la configuración de Render ([`render.yaml`](../render.yaml)) activa el **modo de almacenamiento efímero** (`EPHEMERAL_STORAGE=1`):

- La app muestra el aviso “Los datos de esta instancia son temporales: guardá tus resultados”.
- Al terminar la animación aparece el botón **💾 Guardar resultado**, que baja el certificado PDF y el archivo de verificación.
- Cada resultado que se abre queda copiado **en el navegador** (sin la lista de participantes ni los comentarios). Si el servidor ya no lo tiene, se sigue viendo desde **Mis sorteos**, en modo solo lectura.
- El **enlace público** está desactivado: dejaría de funcionar en cuanto el servidor se apague.
- La **conexión con Instagram** queda guardada en el navegador, cifrada, hasta 30 días: si el servidor se reinició, la app la recupera sola y no hay que volver a pasar por Meta.

---

## Paso 1 · Crear la cuenta de Render y desplegar (vos)

1. Entrá a <https://render.com> y creá una cuenta gratuita (podés entrar con GitHub o con tu correo).
2. Abrí el README del repositorio y tocá el botón **Deploy to Render**, o entrá directo a:
   <https://render.com/deploy?repo=https://github.com/RamiroAbadie/tombola>
3. Render lee el archivo `render.yaml` y te muestra lo que va a crear: un servicio web llamado **tombola**, plan **Free**.
4. Te va a pedir dos valores: `INSTAGRAM_APP_ID` e `INSTAGRAM_APP_SECRET`. **Todavía no los tenés** (salen del paso 2).
   - Si te deja dejarlos vacíos, dejalos vacíos.
   - Si no te deja avanzar, escribí `pendiente` en los dos. Los vas a cambiar en el paso 2.
5. Confirmá (**Deploy Blueprint** o **Apply**). La primera construcción tarda unos minutos.
6. Cuando termine, entrá al servicio **tombola**. Arriba vas a ver su dirección, algo como `https://tombola-xxxx.onrender.com`. **Copiala**: es *tu URL de Render* y la vas a usar en todo lo que sigue.
7. Abrila en el navegador y tocá **Probar una demo sin conectar**: si la demo funciona, el despliegue está bien.

No tenés que configurar nada más en Render:

- La **clave de cifrado** de los tokens (`TOKEN_ENCRYPTION_KEY`) la genera Render sola, una vez, y se conserva entre despliegues.
- La **dirección pública** la toma la app de la variable `RENDER_EXTERNAL_URL`, que Render define automáticamente. Con eso arma sola la dirección de retorno de Instagram.

> **Actualizaciones:** el servicio está configurado para **no** actualizarse solo con cada cambio en GitHub, porque cada despliegue borra los datos del servidor. Cuando quieras actualizar, hacelo cuando nadie esté sorteando: en el servicio, **Manual Deploy → Deploy latest commit**.

---

## Paso 2 · Crear la app de Meta y conectarla con Render (vos)

> **Desde fines de 2026 Meta cambió esta parte.** A las apps nuevas ya no les ofrece *API setup with Instagram login*: solo **API setup with Unified login** (inicio de sesión unificado) y la variante con Facebook, que exige página de Facebook y no sirve para Tómbola. Tómbola funciona con el unificado cuando se define `INSTAGRAM_CONFIG_ID`. Si tu app de Meta es anterior y todavía tiene *API setup with Instagram login*, seguí [META_SETUP.md](META_SETUP.md) sin `INSTAGRAM_CONFIG_ID`.

Durante todo este paso, `TU-URL` es tu URL de Render, sin barra al final.

### 2.1 · Crear un portfolio comercial (gratis)

El inicio de sesión unificado exige que la app pertenezca a un **portfolio comercial** (*business portfolio*). Crearlo es gratis y **no** implica verificar el negocio: eso solo se pide para abrir la app a cualquier cuenta.

1. Entrá a <https://business.facebook.com> (Meta Business Suite) y elegí **Crear un portfolio comercial**.
2. Completá un nombre (por ejemplo “Tómbola personal”), tu nombre y tu correo. Confirmá el correo.
3. Salteá todo lo demás: conectar páginas, Instagram, anuncios, verificación.

> Si tu cuenta de Facebook es nueva, Meta puede responder *“Cuenta de Facebook demasiado nueva para crear una cuenta comercial”*. Hay que esperar (a veces unas horas, a veces más). No crees otra cuenta para esquivarlo.

### 2.2 · Crear la app

1. Entrá a <https://developers.facebook.com/apps> con tu cuenta de Facebook. Si es la primera vez, te pide registrarte como desarrollador (es gratis).
2. **Crear app**: un nombre (por ejemplo “Tómbola personal”), tu correo y el caso de uso de **Instagram** (*Administrar mensajes y contenido en Instagram*). Si te pregunta el tipo, **Negocio (Business)**.
3. Entrá a **Casos de uso → Administrar mensajes y contenido en Instagram → Personalizar**.
4. En **Permisos y funciones**, tocá **Agregar** en `instagram_basic` e `instagram_manage_comments`. Los demás no hacen falta.
5. Abrí **API setup with Unified login** y elegí tu portfolio en **+ Portfolio comercial**.

### 2.3 · Crear la configuración de inicio de sesión

En **API setup with Unified login**, buscá **Configure your app** (*Configurar tu app*) → **Create new configuration** (*Crear configuración*):

| Opción | Qué elegir |
|---|---|
| Tipo de token | **System-user access token** (token de usuario del sistema) |
| Vencimiento del token | **Never** (nunca). Con un vencimiento, cuando se cumpla tu amiga tiene que volver a conectar. |
| Activos | **Cuenta de Instagram**. La cuenta publicitaria no hace falta: si se puede, desmarcala. |
| Permisos | `instagram_basic` e `instagram_manage_comments`. Si Meta deja quitar los otros (mensajes, publicar, anuncios), quitalos. Si alguno es obligatorio, dejalo: Tómbola igual solo lee. |
| Redirect URL | `TU-URL/auth/instagram/callback` |

Guardá. Meta le asigna un **ID de configuración** (*config_id*, un número largo, que también aparece dentro de la *Login URL* como `config_id=...`). **Copialo.** No es secreto.

### 2.4 · Copiar el ID y la clave de la app

Con el inicio de sesión unificado se usan los datos **de la app de Meta**, no los de Instagram:

1. **Configuración de la app → Básica**.
2. Copiá el **Identificador de la app** (*App ID*) y la **Clave secreta de la app** (*App secret*, tocá **Mostrar**).
3. En esa misma pantalla, si aparecen, completá la **URL de la política de privacidad** (`TU-URL/privacidad`), las **condiciones del servicio** (`TU-URL/terminos`) y la **eliminación de datos** (`TU-URL/meta/data-deletion`). Guardá.

### 2.5 · Cargar los datos en Render

1. Render → servicio **tombola** → **Environment**.
2. Completá (o reemplazá `pendiente`):
   - `INSTAGRAM_APP_ID` = el **App ID** de la app de Meta (2.4)
   - `INSTAGRAM_APP_SECRET` = la **App secret** de la app de Meta (2.4)
   - `INSTAGRAM_CONFIG_ID` = el **ID de configuración** (2.3). Si la variable no existe, agregala con **+ Add**.
3. Opcional: `OPERATOR_NAME` (tu nombre) y `CONTACT_EMAIL` (un correo de contacto). Aparecen en la política de privacidad.
4. Guardá con la opción que redespliega (por ejemplo, **Save, rebuild, and deploy**).

Para comprobarlo, abrí `TU-URL` y tocá **Conectar Instagram y empezar**: tiene que abrirse la pantalla de Meta para conectar. Si aparece un error de *redirect URI*, la Redirect URL de 2.3 no coincide exactamente.

> La app queda **en modo desarrollo**. No la pases a “Activa/Live” ni pidas App Review: para este uso no hace falta.

---

## Paso 3 · Agregar a tu amiga como Instagram Tester (vos y ella)

**Vos, en Meta:**

1. En el panel de la app: **App roles → Roles** (*Roles de la app → Roles*).
2. **Add People** (*Agregar personas*) → elegí **Instagram Tester** (*evaluador de Instagram*).
3. Escribí el **usuario de Instagram** de tu amiga y confirmá. Queda como invitación pendiente.

   Según Meta, también podés invitar la cuenta desde **API setup with Unified login → Generate access tokens → Add account**.

**Ella, en Instagram:**

4. Entra a Instagram **desde el navegador** (en la compu o en el celular), en <https://www.instagram.com>, con su cuenta.
5. Va a **Configuración → Apps y sitios web** (*Website permissions → Apps and websites*). La dirección directa suele ser <https://www.instagram.com/accounts/manage_access/>.
6. Abre la pestaña **Invitaciones de evaluador** (*Tester invites*) y toca **Aceptar** en la invitación de tu app.

> Este paso de aceptación no figura en la documentación de Meta que pude consultar: lo saqué de la guía [META_SETUP.md](META_SETUP.md). Si el menú cambió, que busque “Apps y sitios web” en la configuración de Instagram. Puede tardar unos minutos en aparecer.

Meta permite hasta 50 evaluadores en una app que no está vinculada a un negocio verificado. Para este uso sobra.

---

## Paso 4 · Que tu amiga pase su cuenta a Creador (ella, gratis)

La API de Instagram solo funciona con **cuentas profesionales** (Empresa o Creador). Para una persona, lo más simple es **Creador**. Es gratis y se puede volver a una cuenta personal cuando quiera.

En la app de Instagram del celular:

1. Ir al **perfil** → menú **☰** → **Configuración y actividad**.
2. Buscar **Tipo de cuenta y herramientas** (*Account type and tools*) → **Cambiar a cuenta profesional**.
3. Elegir una **categoría** (la que más se parezca; se puede cambiar después).
4. Elegir **Creador** (no Empresa) y seguir los pasos. No hace falta conectar una página de Facebook.

> No pude abrir el Centro de ayuda de Instagram desde acá para confirmar los nombres exactos de estos menús: si no coinciden, buscá “Cambiar a cuenta profesional” en la configuración. Meta pide que las cuentas que se conectan a una app en desarrollo sean **públicas**. Si la conexión falla con una cuenta privada, probá hacerla pública mientras usás la app.

---

## Paso 5 · Qué esperar al usarla (para contarle a tu amiga)

1. **Pasale tu URL de Render.** Conviene que la abra **un minuto antes** de sortear: si el servicio estaba dormido, tarda alrededor de un minuto en despertar. Mientras tanto puede ver una pantalla de carga de Render. Es normal.
2. Toca **Conectar Instagram y empezar**. Se abre una pantalla de Meta donde:
   - entra **con su usuario de Instagram** (o con Facebook, si prefiere);
   - elige o **crea un portfolio comercial**. Meta lo pide con el inicio de sesión unificado: es gratis y alcanza con un nombre;
   - **marca su cuenta de Instagram**;
   - acepta los permisos. Solo son de lectura: Tómbola nunca publica ni borra nada.

   > Según Meta, quien prueba una app en desarrollo tiene que tener un rol en la app (por eso es *Instagram Tester*) y control total del portfolio que elige. Lo más simple es que cree uno propio en ese momento.
3. Si deja la app quieta **más de 15 minutos**, el servidor se apaga y se borran los comentarios importados y los sorteos del servidor. **La conexión con Instagram no se pierde**: queda guardada, cifrada, en su navegador, y al volver entra directo, sin pasar por Meta (hasta 30 días después de conectar; después, Meta le pide confirmar de nuevo). Si estaba a mitad de configurar un sorteo, tiene que volver a importar los comentarios. En una compu compartida, conviene **Cerrar sesión** al terminar.
4. **Al terminar la animación, tocar 💾 Guardar resultado.** Baja dos archivos: primero el **certificado PDF** y, con un **segundo toque**, el **archivo de verificación** (.json). Los navegadores piden un toque por cada descarga para no bloquear la segunda. Esos archivos son el respaldo definitivo.
5. El resultado también queda guardado **en ese navegador**: desde **Mis sorteos** (o desde la portada, en “📱 Mis sorteos guardados”) se puede volver a ver aunque el servidor ya no lo tenga. En esa copia se pueden ver ganadores, suplentes, reglas y datos de integridad, copiar los ganadores y bajar las **imágenes para post e historia**. **No** se puede descalificar ni bajar el PDF o el archivo de verificación, porque eso necesita el servidor. Por eso conviene guardar el resultado apenas termina.
6. La copia del navegador **no es un respaldo**: se pierde si borra los datos del navegador, si usa otro dispositivo o en modo incógnito. Safari, además, puede borrar los datos de sitios que no se visitan seguido. Lo que vale son los archivos descargados.
7. Si hay que **descalificar** a un ganador (por ejemplo, porque no sigue la cuenta), conviene hacerlo **en la misma sesión**, antes de que el servidor se apague, y volver a tocar **Guardar resultado** para tener el certificado actualizado.

**Si algo falla:**

| Síntoma | Qué hacer |
|---|---|
| “La conexión con Instagram todavía no está configurada” | Faltan `INSTAGRAM_APP_ID` / `INSTAGRAM_APP_SECRET` en Render (paso 2.7). |
| Instagram muestra un error de *redirect URI* | La URI del paso 2.5 no coincide exactamente con tu URL de Render + `/auth/instagram/callback`. |
| Instagram no deja conectar la cuenta de tu amiga | ¿Aceptó la invitación de evaluadora (paso 3)? ¿La cuenta es profesional (paso 4) y pública? |
| “Tu cuenta es personal” | Falta el paso 4. |
| “No elegiste ninguna cuenta de Instagram” | En la pantalla de Meta hay que marcar la cuenta de Instagram. Que vuelva a conectar. |
| Tarda mucho en abrir | Es el arranque en frío: esperá alrededor de un minuto. |
| “Tu sesión terminó” | Cerró sesión, pasaron más de 30 días o usa otro navegador. Que vuelva a conectar; los resultados guardados siguen en **Mis sorteos**. |

---

## Apéndice · Que tu amiga tenga su propia instancia

Si prefiere no depender de vos, puede tener **su propia Tómbola**, con **su** app de Meta y **su** Render, y ser la responsable de esa instancia:

1. Ella crea su cuenta de Render y despliega con el mismo botón (paso 1). El repositorio es público, no necesita copiarlo.
2. Ella crea su propia app de Meta (paso 2) con su cuenta de desarrolladora. Como es la **administradora** de la app, ya tiene un rol en ella: según Meta, el acceso estándar alcanza para cuentas que uno administra y agregó a su app. Igual conviene que agregue su cuenta de Instagram como evaluadora (paso 3) y acepte la invitación.
3. Ella pasa su cuenta a Creador (paso 4).
4. En Render completa `OPERATOR_NAME` y `CONTACT_EMAIL` con **sus** datos: aparecen como responsable en la política de privacidad de su instancia.

Así los datos de su cuenta pasan solo por su servidor y su app de Meta, y vos no tenés acceso. El uso tiene que seguir siendo **no comercial** (licencia [PolyForm Noncommercial](../LICENSE.md)).
