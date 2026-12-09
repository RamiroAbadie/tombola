# Despliegue, costos y cómo no pagar servidor

## Lo que necesita la app

- Un proceso Node.js (o un contenedor) siempre encendido.
- Un disco persistente para un archivo SQLite (decenas de MB).
- HTTPS en un dominio: Instagram lo exige para la URL de retorno de OAuth.
- ~100 MB de RAM y casi nada de CPU. Un servidor mínimo atiende miles de sorteos por día.

## Uso personal gratuito: Render

Para vos y unas pocas personas de confianza alcanza el plan gratuito de Render, con el botón **Deploy to Render** del README y el Blueprint [`render.yaml`](../render.yaml). Tiene un costo: el servicio se apaga tras 15 minutos sin visitas, tarda alrededor de un minuto en volver y su disco se borra. La app lo compensa con el modo `EPHEMERAL_STORAGE=1`. Paso a paso en **[USO_PERSONAL.md](USO_PERSONAL.md)**.

## Opción recomendada: VPS chico + Docker + Caddy

```bash
# En el servidor (Debian/Ubuntu con Docker instalado)
git clone https://github.com/RamiroAbadie/tombola.git && cd tombola
cp .env.example .env    # completar PUBLIC_BASE_URL=https://tu-dominio.com, credenciales, clave, TRUST_PROXY=1
docker compose up -d --build
```

HTTPS automático con [Caddy](https://caddyserver.com/) (`/etc/caddy/Caddyfile`):

```
tu-dominio.com {
    reverse_proxy 127.0.0.1:3000
}
```

En ese caso conviene publicar el puerto solo en localhost: en `docker-compose.yml`, `"127.0.0.1:3000:3000"`.

### Copias de seguridad

La base vive en el volumen `tombola-data`. Copia en caliente consistente:

```bash
docker compose exec tombola node -e "const {DatabaseSync}=require('node:sqlite');new DatabaseSync('/data/tombola.db').exec(\"VACUUM INTO '/data/backup.db'\")"
docker compose cp tombola:/data/backup.db ./backup-$(date +%F).db
```

Guardá también `TOKEN_ENCRYPTION_KEY` en un lugar seguro: sin ella los tokens guardados no se pueden descifrar (los usuarios solo tendrían que reconectar).

### Actualizar

```bash
git pull && docker compose up -d --build
```

## Costos estimados (USD/mes, valores de referencia a verificar)

| Opción | Costo | Comentario |
|---|---|---|
| VPS de 1 vCPU / 1 GB (Hetzner, DigitalOcean, Vultr, etc.) | ~4–6 | La opción más simple y predecible |
| Capa gratuita “Always Free” de un proveedor cloud (p. ej. Oracle Cloud, Google Cloud e2-micro) | 0 | Gratis pero con condiciones del proveedor que cambian; requiere tarjeta para registrarse |
| Dominio | ~1 (≈10–15 al año) | Opcional si se usa un subdominio gratuito con HTTPS |
| Meta (API, App Review, verificación) | 0 | La API no tiene costo |

## Tu visión: que sea gratis y sin pagar un VPS

Analicé las alternativas para que la herramienta sea pública, gratuita y sin que tengas que costear infraestructura:

1. **Sitio 100 % estático (GitHub Pages, Cloudflare Pages) — no alcanza para Instagram real.** El intercambio del código OAuth por un token exige el **app secret**, que no puede estar en el navegador. El modo demo sí podría funcionar estático.
2. **Ejecutable de escritorio (un solo binario).** Técnicamente posible (Node.js permite empaquetar un único ejecutable), pero **cada copia necesitaría el app secret** de tu app de Meta adentro, y cualquiera podría extraerlo. La alternativa es que cada creador registre **su propia app de Meta** en modo desarrollo (no requiere App Review porque se agrega a sí mismo como evaluador): costo cero para todos, pero muchísima más fricción y además Instagram exige HTTPS en la URL de retorno. Útil como opción “avanzada” de autohospedaje, no como producto masivo.
3. **Una única instancia pública con un backend mínimo (recomendado).** Es la única forma de “conectar y sortear” sin fricción, y el App Review de Meta se hace una sola vez. El costo es bajo:
   - **Capa gratuita permanente** de un proveedor cloud (0 USD), o
   - **Funciones serverless gratuitas** (p. ej. Cloudflare Workers + D1): gratis para este volumen, pero requeriría adaptar el servidor y la base al runtime de Workers (cambio acotado: la lógica de negocio ya está separada del transporte).
   - **Un VPS de ~5 USD/mes**, que podría cubrirse con donaciones voluntarias sin comprometer la gratuidad.

**Recomendación:** lanzar con una instancia en una capa gratuita permanente o un VPS mínimo y, si el uso crece, evaluar el port a Workers. No hace falta decidirlo ahora; la app ya está lista para cualquiera de esos caminos.
