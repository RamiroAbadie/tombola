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
| El disco es **efímero**: todo lo guardado en el servidor **se borra** al apagarse, reiniciarse o actualizarse | Sesiones, comentarios importados y sorteos del servidor desaparecen. Por eso la app avisa y ayuda a **guardar los resultados** (ver el paso 5). |
| 750 horas gratis por mes | Alcanza para un servicio encendido todo el mes. Las horas apagado no cuentan. |

Por todo esto, la configuración de Render ([`render.yaml`](../render.yaml)) activa el **modo de almacenamiento efímero** (`EPHEMERAL_STORAGE=1`):

- La app muestra el aviso “Los datos de esta instancia son temporales: guardá tus resultados”.
- Al terminar la animación aparece el botón **💾 Guardar resultado**, que baja el certificado PDF y el archivo de verificación.
- Cada resultado que se abre queda copiado **en el navegador** (sin la lista de participantes ni los comentarios). Si el servidor ya no lo tiene, se sigue viendo desde **Mis sorteos**, en modo solo lectura.
- El **enlace público** está desactivado: dejaría de funcionar en cuanto el servidor se apague.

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

La guía detallada está en **[META_SETUP.md](META_SETUP.md)**. Acá va el resumen, con lo que cambia para Render: donde esa guía dice `https://tu-dominio.com`, usá **tu URL de Render**.

1. Entrá a <https://developers.facebook.com/apps> con tu cuenta de Facebook. Si es la primera vez, te pide registrarte como desarrollador (es gratis).
2. **Crear app**:
   - Nombre, por ejemplo “Tómbola personal”, y tu correo.
   - Caso de uso: el de **Instagram** (*administrar mensajes y contenido en Instagram*).
   - Si te ofrece conectar un **portfolio comercial** (*business portfolio*), podés saltearlo: según Meta, solo hace falta para **publicar** la app, y vos la vas a dejar en desarrollo.
   - Tipo de app: **Negocio (Business)**. Meta exige este tipo para usar el producto Instagram.
3. En el menú de la app: **Instagram → API setup with Instagram login** (*configuración de la API con inicio de sesión de Instagram*).
4. Copiá el **Instagram app ID** y el **Instagram app secret**. Ojo: no son el ID ni la clave secreta de la app de Facebook que aparecen en otras pantallas.
5. En la misma pantalla, buscá **Set up Instagram business login** → **Business login settings** y completá:

   | Campo | Valor |
   |---|---|
   | OAuth redirect URIs | `https://TU-URL-DE-RENDER/auth/instagram/callback` |
   | Deauthorize callback URL | `https://TU-URL-DE-RENDER/meta/deauthorize` |
   | Data deletion request URL | `https://TU-URL-DE-RENDER/meta/data-deletion` |

   La primera tiene que coincidir **exactamente**: `https`, sin barra al final del dominio y con la ruta completa.
6. Guardá los cambios en Meta.
7. Volvé a Render → servicio **tombola** → **Environment**. Completá (o reemplazá `pendiente`):
   - `INSTAGRAM_APP_ID` = el Instagram app ID
   - `INSTAGRAM_APP_SECRET` = el Instagram app secret

   Guardá y elegí la opción que redespliega el servicio (por ejemplo, **Save, rebuild, and deploy**).
8. Opcional: agregá en **Environment** `OPERATOR_NAME` (tu nombre) y `CONTACT_EMAIL` (un correo de contacto). Aparecen en la política de privacidad de tu instancia.
9. Probá vos primero: tu propia cuenta de Instagram, si es profesional, también tiene que estar agregada como evaluadora (paso 3). Si querés probar antes con la tuya, agregala, aceptá la invitación y tocá **Conectar Instagram y empezar**.

> La app queda **en modo desarrollo**. No la pases a “Activa/Live” ni pidas App Review: para este uso no hace falta.

---

## Paso 3 · Agregar a tu amiga como Instagram Tester (vos y ella)

**Vos, en Meta:**

1. En el panel de la app: **App roles → Roles** (*Roles de la app → Roles*).
2. **Add People** (*Agregar personas*) → elegí **Instagram Tester** (*evaluador de Instagram*).
3. Escribí el **usuario de Instagram** de tu amiga y confirmá. Queda como invitación pendiente.

   Según Meta, también podés agregar cuentas desde **Instagram → API setup with Instagram login**.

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
2. Toca **Conectar Instagram y empezar** y acepta los permisos. Solo son de lectura: Tómbola nunca publica ni borra nada.
3. Si deja la app quieta **más de 15 minutos**, el servidor se apaga y se borra la sesión. Al volver, la app le pide **reconectar**: es un toque y no pierde lo guardado en su navegador. Si estaba a mitad de configurar un sorteo, tiene que volver a importar los comentarios.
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
| Tarda mucho en abrir | Es el arranque en frío: esperá alrededor de un minuto. |
| “Tu sesión terminó” | El servidor se apagó o se reinició. Reconectá; los resultados guardados siguen en **Mis sorteos**. |

---

## Apéndice · Que tu amiga tenga su propia instancia

Si prefiere no depender de vos, puede tener **su propia Tómbola**, con **su** app de Meta y **su** Render, y ser la responsable de esa instancia:

1. Ella crea su cuenta de Render y despliega con el mismo botón (paso 1). El repositorio es público, no necesita copiarlo.
2. Ella crea su propia app de Meta (paso 2) con su cuenta de desarrolladora. Como es la **administradora** de la app, ya tiene un rol en ella: según Meta, el acceso estándar alcanza para cuentas que uno administra y agregó a su app. Igual conviene que agregue su cuenta de Instagram como evaluadora (paso 3) y acepte la invitación.
3. Ella pasa su cuenta a Creador (paso 4).
4. En Render completa `OPERATOR_NAME` y `CONTACT_EMAIL` con **sus** datos: aparecen como responsable en la política de privacidad de su instancia.

Así los datos de su cuenta pasan solo por su servidor y su app de Meta, y vos no tenés acceso. El uso tiene que seguir siendo **no comercial** (licencia [PolyForm Noncommercial](../LICENSE.md)).
