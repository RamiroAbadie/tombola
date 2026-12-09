# Seguridad, privacidad y pendientes legales

## Medidas implementadas

| Riesgo | Medida |
|---|---|
| Robo de tokens | Tokens de Instagram cifrados con AES-256-GCM (clave fuera de la base, `TOKEN_ENCRYPTION_KEY`). Se borran al desconectar o al vencer. Al navegador solo llega una copia **cifrada** (ver la fila siguiente). |
| Robo de sesión | Cookie `HttpOnly`, `SameSite=Lax`, `Secure` con HTTPS. En la base solo se guarda el SHA-256 del identificador. Sesión nueva en cada conexión. |
| Conexión guardada (`tb_conn`) | Para sobrevivir a un servidor que perdió sus datos, la conexión (token + perfil) viaja cifrada con AES-256-GCM en una cookie `HttpOnly`, `Secure`, `SameSite=Lax`. Clave derivada de `TOKEN_ENCRYPTION_KEY` con HKDF (separada de la del disco). Se acepta solo si descifra y autentica, coincide con la app y el modo de login, no pasó `SESSION_DAYS` desde la conexión original y el token no venció. Solo se restaura en GET (la sesión nueva trae su propio CSRF). Se borra al cerrar sesión, borrar datos, iniciar la demo o si Instagram rechaza el token. Los callbacks de desautorización y eliminación de Meta registran la revocación y anulan las cookies emitidas antes. Riesgo residual: quien copie la cookie de un navegador puede usar Tómbola como esa persona (igual que con la cookie de sesión), solo con permisos de lectura y hasta que venza. Cambiar `TOKEN_ENCRYPTION_KEY` invalida todas. |
| CSRF | Token por sesión en cabecera `X-CSRF-Token` + verificación de `Origin` en toda solicitud que modifica datos. `SameSite=Lax`. |
| OAuth | Parámetro `state` aleatorio en cookie de corta duración (10 min, solo en `/auth`), comparado en tiempo constante. Se verifica que se otorgó el permiso de comentarios y que la cuenta es profesional. |
| XSS | El frontend nunca usa `innerHTML` con datos: todo texto va por nodos de texto. Páginas del servidor con escape de HTML. CSP estricta (`script-src 'self'`, sin inline), `X-Frame-Options: DENY`, `nosniff`. URLs filtradas (solo http/https). |
| Inyección SQL | Solo consultas preparadas con parámetros. |
| Inyección en CSV | Celdas que empiezan con `= + - @` se neutralizan. |
| Datos de entrada | Todas las reglas se validan y normalizan en el backend (tipos, rangos, longitudes, formato de usuarios). Límite de tamaño de cuerpo (256 KB). |
| Aislamiento entre cuentas | Toda consulta filtra por la cuenta de la sesión; un recurso ajeno responde 404. La publicación se valida contra la cuenta conectada. Cubierto por tests. |
| Abuso | Límite de solicitudes por IP y tipo de ruta (memoria, una instancia). |
| Credenciales en logs | Los logs solo registran método, ruta (sin query string), estado y duración. Errores pasan por un filtro que oculta tokens, secretos y códigos. |
| Callbacks de Meta | `signed_request` verificado con HMAC-SHA256 en tiempo constante. |
| Transporte | HSTS cuando `PUBLIC_BASE_URL` es HTTPS. |

## Datos que se guardan y retención

| Dato | Retención |
|---|---|
| Cuenta: id de Instagram, usuario, tipo, foto | Hasta desconectar/borrar |
| Token de acceso (cifrado) | Hasta desconectar o vencimiento (60 días si no se renueva) |
| Comentarios importados (id, usuario, texto, fecha, respuesta a) | **48 h** desde la última importación (`COMMENT_RETENTION_HOURS`) |
| Sorteo: reglas, lista congelada (usuario + oportunidades), semilla, resultado, historial | Hasta que se borre la cuenta o **365 días** (`DRAW_RETENTION_DAYS`) |
| Datos de la demo | 24 h |
| Sesiones | 30 días |
| Copia del resultado **en el navegador** (localStorage): ganadores, suplentes, reglas en texto, totales, datos de integridad, miniatura y descripción de la publicación. **Nunca** la lista de participantes, los comentarios ni los nombres que pasan en la animación | Hasta que la persona la borre desde “Mis sorteos” o borre los datos del navegador (máximo 100 sorteos) |

Con `EPHEMERAL_STORAGE=1` (por ejemplo, en el plan gratuito de Render) todo lo del servidor dura, además, solo hasta el próximo reinicio o apagado por inactividad. La política de privacidad de la instancia lo informa.

No se guardan: likes, seguidores, mensajes, emails, IPs (salvo en memoria para el rate limit).

El usuario puede borrar todo desde la app (**Desconectar y borrar mis datos**), quitando el acceso desde Instagram (callback de Meta) o por correo.

## Pendiente de revisión antes del lanzamiento público

Esto **no** es asesoramiento legal. Antes de abrir la herramienta al público conviene revisar con un profesional:

1. **Identidad del responsable.** Completar `OPERATOR_NAME` y `CONTACT_EMAIL`; Meta exige una política de privacidad con un responsable identificable.
2. **Política de privacidad y términos.** Los textos incluidos son una base razonable pero genérica. Revisarlos según la jurisdicción del operador y de los usuarios.
3. **Argentina (Ley 25.326 de Protección de Datos Personales).** Evaluar la inscripción de la base de datos ante la Agencia de Acceso a la Información Pública (AAIP) y los deberes de información al titular.
4. **Usuarios en la Unión Europea (RGPD) u otras jurisdicciones.** Base legal del tratamiento (los comentaristas no son usuarios de la app), derechos de acceso y supresión, transferencias internacionales según dónde esté el servidor.
5. **Terceros (quienes comentan).** Sus datos los trata quien organiza el sorteo; Tómbola actúa como herramienta. Definir el rol (encargado de tratamiento) en los términos.
6. **Regulación de sorteos y concursos.** En muchos países (y provincias) los sorteos promocionales requieren bases y condiciones, autorizaciones o avisos. Es responsabilidad del organizador; los términos lo aclaran.
7. **Pautas de promociones de Instagram** y **Términos de la Plataforma de Meta / Políticas para desarrolladores**, incluido el *Data Use Checkup* anual.
8. **Proveedor de hosting.** Acuerdo de procesamiento de datos y ubicación del servidor.
9. **Procedimiento ante incidentes de seguridad** (quién avisa, en qué plazo).
10. **Marca.** Verificar que el nombre “Tómbola” y su identidad visual no generen conflictos en el país de lanzamiento.

## Auditoría realizada (resumen)

- Revisión manual de rutas: todas las rutas `/api/*` (salvo `GET /api/me` y `POST /api/demo/start`) exigen sesión; todas las que modifican exigen CSRF.
- Path traversal en archivos estáticos: bloqueado y testeado.
- Contenido de usuario en PDF, imágenes, CSV, HTML del servidor y DOM: escapado o neutralizado según el formato.
- Sin dependencias de runtime → sin superficie de cadena de suministro de npm.

Limitaciones conocidas: el rate limit y el registro de importaciones en curso viven en memoria (diseñado para **una sola instancia**). Para escalar horizontalmente habría que moverlos a un almacenamiento compartido.
