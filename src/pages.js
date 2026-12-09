// Server-rendered pages: public result, legal pages and errors. All dynamic
// values go through `esc` (or the `html` tag), never raw interpolation.


export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

class Safe { constructor(s) { this.s = s; } toString() { return this.s; } }
const raw = (s) => new Safe(s);
const val = (v) => (v instanceof Safe ? v.s : Array.isArray(v) ? v.map(val).join('') : esc(v));
export const html = (strings, ...values) => raw(strings.reduce((out, s, i) => out + s + (i < values.length ? val(values[i]) : ''), ''));

const n = (v) => Number(v || 0).toLocaleString('es-AR');
const fmtDate = (ms) => new Date(ms).toLocaleString('es-AR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'America/Argentina/Buenos_Aires' });

export function layout({ title, description = 'Sorteos gratis y transparentes con los comentarios de tus publicaciones de Instagram.', body, og = {}, cls = '' }) {
  return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:title" content="${esc(og.title || title)}">
<meta property="og:description" content="${esc(og.description || description)}">
<meta property="og:type" content="website">
<meta name="theme-color" content="#FF5B2E">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="stylesheet" href="/css/styles.css">
</head>
<body class="page ${esc(cls)}">
<header class="topbar"><a class="brand" href="/"><img src="/favicon.svg" alt="" width="32" height="32"><span>Tómbola</span></a></header>
<main class="doc">${body}</main>
<footer class="footer"><a href="/">Inicio</a><a href="/privacidad">Privacidad</a><a href="/terminos">Términos</a><a href="/eliminar-datos">Eliminar mis datos</a></footer>
</body>
</html>`;
}

export function publicResultPage(d) {
  const label = d.isDemo ? 'Demostración · datos ficticios' : 'Sorteo definitivo';
  const title = d.title || 'Resultado del sorteo';
  const winners = d.winners.map((w, i) => html`<li class="winner-row"><span class="pos">${i + 1}</span><strong>${w ? `@${w}` : 'Vacante'}</strong></li>`);
  const changes = d.disqualified.filter((x) => x.role === 'winner').map((x) => html`<li>@${x.username} fue reemplazado${x.promoted ? html` por <strong>@${x.promoted}</strong>` : ''} por no cumplir las condiciones (${fmtDate(x.at)}).</li>`);
  const body = html`
<section class="card result-public ${d.isDemo ? 'is-demo' : ''}">
  <p class="eyebrow">${label}</p>
  <h1>${title}</h1>
  ${d.prize ? html`<p class="prize">🎁 ${d.prize}</p>` : ''}
  <h2>${d.winners.length === 1 ? 'Ganador' : 'Ganadores'}</h2>
  <ol class="winner-list">${winners}</ol>
  ${changes.length ? html`<ul class="changes">${changes}</ul>` : ''}
  ${d.alternates.length ? html`<p class="muted">Suplentes: ${d.alternates.map((a) => `@${a}`).join(', ')}</p>` : ''}
  <dl class="facts">
    <div><dt>Fecha</dt><dd>${fmtDate(d.createdAt)}</dd></div>
    <div><dt>Participantes válidos</dt><dd>${n(d.stats.participants)}</dd></div>
    <div><dt>Oportunidades</dt><dd>${n(d.stats.totalEntries)}</dd></div>
    <div><dt>Comentarios analizados</dt><dd>${n(d.stats.comments)}</dd></div>
    <div><dt>Identificador</dt><dd class="mono">${d.id}</dd></div>
    <div><dt>Sorteos definitivos de esta publicación</dt><dd>${d.finalDrawsForMedia}</dd></div>
  </dl>
  ${/^https:\/\/(www\.)?instagram\.com\//.test(d.media.permalink || '') && !d.isDemo ? html`<p><a class="btn btn-ghost" href="${d.media.permalink}" rel="noopener noreferrer" target="_blank">Ver publicación original ↗</a></p>` : ''}
  <details class="more"><summary>Reglas aplicadas</summary><ul>${d.rulesSummary.map((r) => html`<li>${r}</li>`)}</ul>
  ${d.manualChecks.length ? html`<p class="muted small">Las condiciones de verificación manual (por ejemplo seguir una cuenta) las revisa el organizador: Instagram no permite comprobarlas automáticamente.</p>` : ''}</details>
  <details class="more"><summary>Datos de integridad</summary>
    <p class="small muted">El registro del sorteo se guardó con estos hashes SHA-256. Con el archivo de verificación del organizador se puede recalcular el resultado. Más información en el certificado.</p>
    <p class="mono small">Semilla: ${d.integrity.seed}<br>Reglas: ${d.integrity.rulesHash}<br>Participantes: ${d.integrity.entriesHash}<br>Registro: ${d.integrity.recordHash}</p>
  </details>
</section>
<p class="center"><a class="btn btn-primary" href="/">Hacé tu propio sorteo gratis</a></p>`;
  return layout({ title: `${title} · Tómbola`, body: body.toString(), og: { title: `${title}: ${d.winners.filter(Boolean).map((w) => `@${w}`).join(', ')}` } });
}

export function messagePage(title, message, { link = '/', linkText = 'Volver al inicio', status } = {}) {
  return layout({ title: `${title} · Tómbola`, body: html`<section class="card narrow center"><h1>${title}</h1><p>${message}</p><p><a class="btn btn-primary" href="${link}">${linkText}</a></p>${status ? html`<p class="muted small">Código: ${status}</p>` : ''}</section>`.toString() });
}

export function privacyPage(cfg) {
  const contact = cfg.contactEmail ? html`<a href="mailto:${cfg.contactEmail}">${cfg.contactEmail}</a>` : 'el canal de contacto indicado por quien opera este sitio';
  const operator = cfg.operatorName || 'quien opera esta instancia de Tómbola';
  const r = cfg.retention;
  return layout({ title: 'Política de privacidad · Tómbola', body: html`
<article class="card prose">
<h1>Política de privacidad</h1>
<p class="muted">Responsable del tratamiento: ${operator}. Contacto: ${contact}.</p>
<p>Tómbola es una herramienta gratuita para sortear entre quienes comentan una publicación de Instagram. No tiene publicidad, no vende datos y no usa cookies de seguimiento.</p>
<h2>Qué datos usamos</h2>
<ul>
<li><strong>De tu cuenta profesional de Instagram</strong>, cuando la conectás: identificador, nombre de usuario, tipo de cuenta y foto de perfil.</li>
<li><strong>De tus publicaciones</strong>: miniatura, descripción, fecha, tipo y cantidad de comentarios, para que elijas cuál sortear.</li>
<li><strong>De los comentarios</strong> de la publicación elegida: identificador, nombre de usuario de quien comenta, texto, fecha y si es una respuesta. Solo para aplicar las reglas y elegir ganadores.</li>
<li><strong>Del sorteo</strong>: reglas, lista de participantes con sus oportunidades, ganadores, suplentes y datos de integridad.</li>
</ul>
<p>Usamos únicamente la API oficial de Instagram con los permisos <code>${cfg.instagram.scopes[0]}</code> e <code>${cfg.instagram.scopes[1]}</code>. Solo leemos: Tómbola nunca publica, comenta, responde ni borra nada en tu cuenta.</p>
<h2>Cuánto tiempo los guardamos</h2>
<ul>
<li>Comentarios importados: se borran automáticamente ${r.commentsHours} horas después de la última importación.</li>
<li>Sorteos (reglas, participantes y resultado): hasta que los borres, desconectes tu cuenta, o como máximo ${r.drawDays} días.</li>
<li>Datos de la demostración: ${r.demoHours} horas.</li>
<li>Token de acceso: cifrado (AES-256-GCM) y eliminado al desconectar o cuando vence. Una copia cifrada queda en una cookie de tu navegador (ver “Cookies”).</li>
</ul>
${cfg.ephemeralStorage ? html`<p><strong>Almacenamiento temporal:</strong> en esta instancia todos los datos del servidor se borran cada vez que el servidor se reinicia, se actualiza o se apaga por inactividad (por ejemplo, tras unos minutos sin uso).</p>` : ''}
<p>La app guarda en tu navegador una copia de cada resultado que abrís (ganadores, suplentes, reglas, totales y datos de integridad; nunca la lista de participantes ni los comentarios) para que puedas volver a verlo. Podés borrarla desde “Mis sorteos”.</p>
<h2>Quién puede verlos</h2>
<p>Solo vos, con tu sesión. Si decidís compartir el enlace público de un sorteo, se muestran ganadores, suplentes, reglas y totales; nunca los comentarios ni la lista completa de participantes. Podés desactivar el enlace cuando quieras.</p>
<h2>Cookies</h2>
<p>Usamos cookies técnicas, todas inaccesibles para el código de las páginas (<code>HttpOnly</code>): una de sesión; otra temporal durante la conexión con Instagram, para prevenir ataques; y, si conectás tu cuenta, una con tu conexión <strong>cifrada</strong> (AES-256-GCM, con una clave que solo tiene el servidor), para que no tengas que volver a conectar si el servidor se reinicia. Esta última dura como máximo ${cfg.retention.sessionDays} días y se borra al cerrar sesión, al borrar tus datos o si revocás el acceso. No hay analítica ni rastreo.</p>
<h2>Tus derechos</h2>
<p>Podés acceder, rectificar o eliminar tus datos. La forma más rápida de borrarlos es desde la app, con “Desconectar y borrar mis datos”. También podés quitar el acceso desde Instagram o escribirnos. Detalles en <a href="/eliminar-datos">Eliminar mis datos</a>.</p>
<p>Si comentaste en una publicación sorteada y querés que se eliminen tus datos, contactá a quien organizó el sorteo o a ${contact}.</p>
<p class="muted small">Tómbola no está afiliada, respaldada ni patrocinada por Instagram ni por Meta.</p>
</article>`.toString() });
}

export function termsPage() {
  return layout({ title: 'Términos de uso · Tómbola', body: html`
<article class="card prose">
<h1>Términos de uso</h1>
<p>Tómbola es una herramienta gratuita que se ofrece “tal cual”, sin garantías. Al usarla aceptás estas condiciones.</p>
<ul>
<li>Sos responsable de que tu sorteo cumpla la ley aplicable en tu país y las <a href="https://help.instagram.com/179379842258600" rel="noopener noreferrer" target="_blank">pautas de promociones de Instagram</a>, incluidas las bases y condiciones.</li>
<li>Instagram no participa del sorteo ni lo patrocina. Tómbola no está afiliada a Instagram ni a Meta.</li>
<li>Tómbola solo puede leer los comentarios que la API oficial devuelve. Algunas condiciones (seguir una cuenta, dar “me gusta”) no se pueden verificar automáticamente y quedan a cargo del organizador.</li>
<li>No uses la herramienta para fines ilegales, engañosos o para recolectar datos de terceros.</li>
<li>El código fuente se distribuye bajo la licencia PolyForm Noncommercial 1.0.0: podés usarlo, estudiarlo y modificarlo libremente, pero no con fines comerciales.</li>
</ul>
</article>`.toString() });
}

export function deletionPage(cfg) {
  const contact = cfg.contactEmail ? html`<a href="mailto:${cfg.contactEmail}">${cfg.contactEmail}</a>` : 'el contacto de quien opera este sitio';
  return layout({ title: 'Eliminar mis datos · Tómbola', body: html`
<article class="card prose">
<h1>Eliminar mis datos</h1>
<p>Podés borrar todo lo que Tómbola guardó de tu cuenta en cualquier momento.</p>
<h2>Opción 1 · Desde Tómbola (inmediato)</h2>
<ol><li>Entrá a <a href="/app">la app</a> con tu cuenta.</li><li>Tocá tu usuario arriba a la derecha.</li><li>Elegí <strong>Desconectar y borrar mis datos</strong>.</li></ol>
<h2>Opción 2 · Desde Instagram</h2>
<p>En Instagram, andá a Configuración → Permisos de sitios web → Apps y sitios web, y quitá Tómbola. Instagram nos avisa y borramos tus datos automáticamente.</p>
<h2>Opción 3 · Por correo</h2>
<p>Escribí a ${contact} indicando tu usuario de Instagram.</p>
<p class="muted small">Se eliminan: token de acceso, sesiones, comentarios importados, sorteos y enlaces públicos.</p>
</article>`.toString() });
}

export function deletionStatusPage(code, row) {
  const done = row?.completed_at;
  return messagePage(done ? 'Datos eliminados' : 'Solicitud no encontrada',
    done ? `Tus datos se eliminaron el ${fmtDate(row.completed_at)}.` : 'No encontramos una solicitud con ese código.',
    { status: code });
}

