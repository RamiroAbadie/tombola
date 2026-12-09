import { h, mount, num, dateTime, toast, sheet, confirmSheet, img, download, copyText, TYPE_EMOJI } from './dom.js';
import { api, apiBlob } from './api.js';
import { playShow } from './show.js';
import { renderResultImage } from './images.js';
import * as saved from './saved.js';

const pdfName = (id) => `tombola-certificado-${id}.pdf`;
const proofName = (id) => `tombola-verificacion-${id}.json`;

/**
 * "Guardar resultado": downloads the PDF certificate and the verification file.
 * Browsers allow one download per tap (Chrome asks before a second automatic one,
 * Safari may drop it), so both files are fetched on the first tap, the PDF is saved
 * right away and the button asks for a second tap for the JSON. The JSON is already
 * in memory, so that second step works even if the server shut down in between.
 */
export function saveFilesButton(d, { onDark = false } = {}) {
  const LABEL = '💾 Guardar resultado';
  let step = 0;
  let proof = null;
  const note = h('p.save-note', { class: onDark ? 'on-dark' : '', 'aria-live': 'polite' }, 'Bajá el certificado PDF y el archivo de verificación a tu dispositivo.');
  const btn = h('button.btn.btn-sun.btn-xl.save-btn', { type: 'button', onclick: run }, LABEL);

  async function run() {
    if (step === 1) {
      download(proofName(d.id), proof);
      step = 2;
      btn.textContent = '✔ Resultado guardado';
      note.textContent = 'Listo: guardaste el certificado PDF y el archivo de verificación. Están en tu carpeta de descargas.';
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Preparando archivos…';
    try {
      const [pdf, json] = await Promise.all([apiBlob(`/api/draws/${d.id}/certificate.pdf`), apiBlob(`/api/draws/${d.id}/proof.json`)]);
      proof = json;
      download(pdfName(d.id), pdf);
      step = 1;
      btn.textContent = '🧾 Ahora el archivo de verificación (2 de 2)';
      note.textContent = '✔ Certificado PDF descargado. Tocá de nuevo para bajar el segundo archivo: el navegador pide un toque por cada descarga.';
    } catch (err) {
      step = 0;
      btn.textContent = LABEL;
      toast(err.message, { error: true, ms: 5000 });
    } finally {
      btn.disabled = false;
    }
  }

  return h('div.save-box', btn, note);
}

const OFFLINE_REASON = {
  gone: 'El servidor ya no tiene este sorteo (en esta instancia los datos son temporales).',
  session: 'No hay una sesión abierta en el servidor.',
  unreachable: 'No pudimos conectar con el servidor.',
};

export async function resultView(view, id, me = {}) {
  const account = me.account;
  const local = saved.get(id);
  let d = null;
  let offline = null;

  if (account) {
    try {
      d = await api('GET', `/api/draws/${encodeURIComponent(id)}`, undefined, { redirectOnAuth: false });
    } catch (err) {
      if (!local) {
        if (err.status === 401 && (err.code === 'session' || err.code === 'reconnect')) location.href = err.code === 'reconnect' ? '/?error=expired' : '/';
        throw err;
      }
      offline = err.status === 404 ? 'gone' : err.status === 401 ? 'session' : 'unreachable';
    }
  } else {
    if (!local) throw new Error('No encontramos ese sorteo en este dispositivo.');
    offline = 'session';
  }
  const readOnly = !d;
  if (readOnly) d = local;
  else saved.save(d, account.username);

  const checksKey = `tb_checks_${id}`;
  let checks = {};
  try { checks = JSON.parse(localStorage.getItem(checksKey) || '{}'); } catch { /* ignore */ }
  let show = null;

  const saveChecks = () => localStorage.setItem(checksKey, JSON.stringify(checks));

  function winnerCard(w, i) {
    if (!w) return h('div.winner-card.vacant', h('div.medal', i + 1), h('div.name', 'Vacante · sin suplentes'));
    const userChecks = checks[w] || {};
    return h('div.winner-card',
      h('div.medal', i + 1),
      h('div.wc-body',
        h('div.name', `@${w}`),
        d.manualChecks.length ? h('div.checks', d.manualChecks.map((c) => h('label',
          h('input', { type: 'checkbox', checked: Boolean(userChecks[c]), onchange: (e) => { checks[w] = { ...checks[w], [c]: e.target.checked }; saveChecks(); } }), c))) : null),
      h('div.wc-actions',
        d.isDemo ? null : h('a.btn.btn-sm', { href: `https://www.instagram.com/${encodeURIComponent(w)}/`, target: '_blank', rel: 'noopener noreferrer' }, 'Perfil ↗'),
        readOnly ? null : h('button.btn.btn-sm.btn-danger', { type: 'button', onclick: () => disqualify(w) }, 'Descalificar')));
  }

  function disqualify(username) {
    const failed = d.manualChecks.filter((c) => !checks[username]?.[c]);
    const reason = h('input', { type: 'text', maxlength: 200, value: failed.length ? `No cumple: ${failed.join(', ')}` : '', placeholder: 'Ej.: No sigue la cuenta' });
    const next = d.alternates[0];
    const s = sheet({
      title: `¿Descalificar a @${username}?`,
      body: [
        h('p', next ? ['Su lugar lo ocupa el primer suplente: ', h('strong', `@${next}`), '.'] : 'No quedan suplentes: el lugar quedará vacante.'),
        h('label.field', 'Motivo (queda registrado)', reason),
        h('p.small.muted', 'El resultado original se conserva y el cambio queda en el historial del sorteo y en el certificado.'),
      ],
      foot: [
        h('button.btn.btn-ghost', { type: 'button', onclick: () => s.close() }, 'Cancelar'),
        h('button.btn.btn-danger', { type: 'button', onclick: async (e) => {
          e.currentTarget.disabled = true;
          try {
            d = await api('POST', `/api/draws/${d.id}/disqualify`, { username, reason: reason.value });
            saved.save(d, account.username);
            s.close();
            render();
            toast(next ? `Nuevo ganador: @${next} 🎉` : 'Ganador descalificado');
          } catch (err) { toast(err.message, { error: true }); e.target.disabled = false; }
        } }, 'Descalificar'),
      ],
    });
  }

  async function setPublic(on) {
    try {
      d = await api('POST', `/api/draws/${d.id}/public`, { public: on });
      render();
      if (on) { await copyText(d.publicUrl); }
    } catch (err) { toast(err.message, { error: true }); render(); }
  }

  async function image(format) {
    const blob = await renderResultImage(d, format);
    download(`tombola-${d.id}-${format === 'story' ? 'historia' : 'post'}.png`, blob);
  }

  function replay() {
    show = playShow(d, { onDone: () => { show = null; }, actions: () => saveFilesButton(d, { onDark: true }) });
  }

  async function forget() {
    const ok = await confirmSheet({
      title: '¿Borrar la copia de este dispositivo?',
      body: [h('p', 'Se borra la copia guardada en este navegador.'), h('p.muted', 'Los archivos que hayas descargado (certificado, verificación, imágenes) no se tocan.')],
      confirmText: 'Sí, borrar',
      danger: true,
    });
    if (!ok) return;
    saved.remove(d.id);
    localStorage.removeItem(checksKey);
    toast('Copia borrada');
    history.replaceState(null, '', '/app/draws');
    window.dispatchEvent(new PopStateEvent('popstate'));
  }

  function publicLink(final) {
    if (!final) return null;
    if (me.ephemeralStorage) {
      return h('div', { style: { marginTop: '16px' } },
        h('div.rule', h('div.lbl', 'Enlace público', h('span.hint', 'No disponible en esta instancia: sus datos son temporales y el enlace dejaría de funcionar cuando el servidor se apague. Compartí la imagen o el certificado.')),
          h('label.switch', h('input', { type: 'checkbox', checked: false, disabled: true, 'aria-label': 'Enlace público (no disponible)' }), h('span'))));
    }
    return h('div', { style: { marginTop: '16px' } },
      h('div.rule', h('div.lbl', 'Enlace público', h('span.hint', 'Muestra ganadores, reglas y totales. Nunca los comentarios ni la lista de participantes.')),
        h('label.switch', h('input', { type: 'checkbox', checked: d.isPublic, 'aria-label': 'Enlace público', onchange: (e) => setPublic(e.target.checked) }), h('span'))),
      d.publicUrl ? h('div.share-box', h('input', { type: 'text', readonly: true, value: d.publicUrl, onfocus: (e) => e.target.select() }),
        h('button.btn.btn-dark', { type: 'button', onclick: () => copyText(d.publicUrl) }, 'Copiar')) : null);
  }

  function render() {
    const winners = d.winners.filter(Boolean);
    const final = d.mode === 'final';
    mount(view,
      readOnly
        ? h('a.back', { href: '/app/draws', 'data-nav': '' }, '← Mis sorteos')
        : h('a.back', { href: `/app/post/${d.media.id}`, 'data-nav': '' }, '← Volver a la publicación'),
      readOnly ? h('div.banner.banner-local', { role: 'note' },
        h('strong', '📱 Copia guardada en este dispositivo · solo lectura'),
        h('p', `${OFFLINE_REASON[offline] || ''} Podés ver ganadores, suplentes, reglas e integridad, copiar los ganadores y descargar las imágenes.`),
        h('p', 'Descalificar, el certificado PDF y el archivo de verificación necesitan el servidor, así que acá no están disponibles. Si ya los descargaste, siguen sirviendo.')) : null,
      !final ? h('div.banner.banner-info', '🧪 Sorteo de prueba: sirve para ensayar. No es definitivo ni se puede compartir públicamente.') : null,
      d.isDemo ? h('div.banner', '🧪 Demostración: participantes y resultado ficticios.') : null,

      h('section.card.result-hero',
        h('div.badges',
          d.isDemo ? h('span.chip.chip-demo', 'DEMO') : null,
          h('span.chip', { class: final ? 'chip-final' : 'chip-test' }, final ? 'Sorteo definitivo' : 'Prueba'),
          readOnly ? h('span.chip.chip-local', '📱 Copia local') : null,
          h('span.chip', `ID ${d.id}`)),
        h('h1', d.title || (winners.length > 1 ? '¡Tenemos ganadores!' : '¡Tenemos ganador!')),
        d.prize ? h('p.prize', `🎁 ${d.prize}`) : null,
        h('div.winners', d.winners.map(winnerCard)),
        d.alternates.length ? [h('p.eyebrow', { style: { marginTop: '18px' } }, 'Suplentes (en orden)'), h('div.alts', d.alternates.map((a, i) => h('span.chip', `${i + 1}. @${a}`)))] : null,
        d.manualChecks.length ? h('p.small.muted', { style: { marginTop: '14px' } }, 'Revisá manualmente las condiciones de cada ganador. Instagram no permite verificarlas automáticamente.') : null,
        d.disqualified.length ? h('div', { style: { textAlign: 'left', marginTop: '16px' } }, h('h3', 'Historial de cambios'),
          h('ul.history', d.disqualified.map((x) => h('li', `${dateTime(x.at)} · @${x.username} (${x.role === 'winner' ? 'ganador' : 'suplente'}) descalificado: ${x.reason || 'sin motivo'}.`, x.promoted ? ` Lo reemplaza @${x.promoted}.` : '')))) : null),

      me.ephemeralStorage && !readOnly ? h('section.card.save-card',
        h('h2', '💾 Guardá el resultado'),
        h('p', 'Los datos de esta instancia son temporales. Descargá el certificado y el archivo de verificación para tenerlo siempre. Además, este navegador guarda una copia para verlo desde “Mis sorteos”.'),
        saveFilesButton(d)) : null,

      h('section.card',
        h('h2', 'Compartí el resultado'),
        h('div.actions',
          h('button.btn.btn-primary', { type: 'button', onclick: () => copyText(winners.map((w) => `@${w}`).join(' ')) }, '📋 Copiar ganadores'),
          h('button.btn', { type: 'button', onclick: () => image('square') }, '🖼️ Imagen para post'),
          h('button.btn', { type: 'button', onclick: () => image('story') }, '📱 Imagen para historia'),
          readOnly ? null : h('button.btn', { type: 'button', onclick: replay }, '▶️ Repetir animación'),
          readOnly ? h('button.btn', { type: 'button', disabled: true, title: 'Necesita el servidor' }, '📄 Certificado (PDF)') : h('a.btn', { href: `/api/draws/${d.id}/certificate.pdf`, download: '' }, '📄 Certificado (PDF)'),
          readOnly ? h('button.btn.btn-ghost', { type: 'button', disabled: true, title: 'Necesita el servidor' }, '🧾 Archivo de verificación') : h('a.btn.btn-ghost', { href: `/api/draws/${d.id}/proof.json`, download: '' }, '🧾 Archivo de verificación')),
        readOnly ? h('p.small.muted', { style: { marginTop: '12px' } }, 'El certificado y el archivo de verificación los genera el servidor a partir de la lista completa de participantes, que no se guarda en el dispositivo.') : publicLink(final)),

      h('section.card',
        h('h2', 'Detalles'),
        h('dl.facts',
          h('div', h('dt', 'Fecha'), h('dd', dateTime(d.createdAt))),
          h('div', h('dt', 'Participantes válidos'), h('dd', num(d.stats.participants))),
          h('div', h('dt', 'Oportunidades'), h('dd', num(d.stats.totalEntries))),
          h('div', h('dt', 'Comentarios analizados'), h('dd', num(d.stats.comments))),
          h('div', h('dt', 'Usuarios únicos'), h('dd', num(d.stats.uniqueUsers))),
          h('div', h('dt', 'Sorteos definitivos de esta publicación'), h('dd', num(d.finalDrawsForMedia)))),
        h('div.post-head', { style: { marginBottom: '10px' } },
          h('div.mini', img(d.media.thumbnail, '', TYPE_EMOJI[d.media.type] || '🖼️')),
          h('div', { style: { minWidth: 0 } }, h('p.cap', d.media.caption || 'Publicación'),
            readOnly && d.account ? h('p.small.muted', { style: { margin: 0 } }, `Cuenta: @${d.account}`) : null,
            d.media.permalink && !d.isDemo ? h('a.small', { href: d.media.permalink, target: '_blank', rel: 'noopener noreferrer' }, 'Ver en Instagram ↗') : null)),
        h('details.more', h('summary', 'Reglas aplicadas'), h('ul', d.rulesSummary.map((r) => h('li', r)))),
        h('details.more', h('summary', 'Integridad y verificación'),
          h('p.small', 'Los ganadores se eligieron en el servidor con un generador criptográfico, a partir de una semilla aleatoria de 256 bits y la lista congelada de participantes, antes de mostrar la animación. Con el archivo de verificación cualquiera puede recalcular el resultado (npm run verify).'),
          h('p.small.muted', 'Los hashes demuestran que el registro no cambió después de guardarse. No prueban por sí solos que no se haya repetido un sorteo: por eso informamos cuántos sorteos definitivos se hicieron sobre esta publicación.'),
          h('p.mono.small', `Semilla: ${d.integrity.seed}`), h('p.mono.small', `Reglas: ${d.integrity.rulesHash}`),
          h('p.mono.small', `Participantes: ${d.integrity.entriesHash}`), h('p.mono.small', `Registro: ${d.integrity.recordHash}`),
          d.integrity.lastEventHash ? h('p.mono.small', `Último cambio: ${d.integrity.lastEventHash}`) : null)),

      readOnly
        ? h('p.center.local-foot', { style: { marginTop: '22px' } },
          h('a.btn.btn-sun.btn-xl', { href: account ? '/app' : '/', 'data-nav': account ? '' : null },account ? '🎲 Hacer otro sorteo' : '🎲 Volver a empezar'),
          h('button.btn.btn-ghost.btn-sm', { type: 'button', onclick: forget }, '🗑️ Borrar del dispositivo'))
        : h('p.center', { style: { marginTop: '22px' } }, h('a.btn.btn-sun.btn-xl', { href: `/app/post/${d.media.id}`, 'data-nav': '' }, '🎲 Hacer otro sorteo')));
  }

  render();
  if (!readOnly && new URLSearchParams(location.search).has('show')) {
    history.replaceState(null, '', location.pathname);
    replay();
  }
  return () => show?.close();
}
