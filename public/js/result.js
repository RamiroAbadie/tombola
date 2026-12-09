import { h, mount, num, dateTime, toast, sheet, img, download, copyText, TYPE_EMOJI } from './dom.js';
import { api } from './api.js';
import { playShow } from './show.js';
import { renderResultImage } from './images.js';

export async function resultView(view, id) {
  let d = await api('GET', `/api/draws/${encodeURIComponent(id)}`);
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
        h('button.btn.btn-sm.btn-danger', { type: 'button', onclick: () => disqualify(w) }, 'Descalificar')));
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
    } catch (err) { toast(err.message, { error: true }); }
  }

  async function image(format) {
    const blob = await renderResultImage(d, format);
    download(`tombola-${d.id}-${format === 'story' ? 'historia' : 'post'}.png`, blob);
  }

  function replay() {
    show = playShow(d, { onDone: () => { show = null; } });
  }

  function render() {
    const winners = d.winners.filter(Boolean);
    const final = d.mode === 'final';
    mount(view,
      h('a.back', { href: `/app/post/${d.media.id}`, 'data-nav': '' }, '← Volver a la publicación'),
      !final ? h('div.banner.banner-info', '🧪 Sorteo de prueba: sirve para ensayar. No es definitivo ni se puede compartir públicamente.') : null,
      d.isDemo ? h('div.banner', '🧪 Demostración: participantes y resultado ficticios.') : null,

      h('section.card.result-hero',
        h('div.badges',
          d.isDemo ? h('span.chip.chip-demo', 'DEMO') : null,
          h('span.chip', { class: final ? 'chip-final' : 'chip-test' }, final ? 'Sorteo definitivo' : 'Prueba'),
          h('span.chip', `ID ${d.id}`)),
        h('h1', d.title || (winners.length > 1 ? '¡Tenemos ganadores!' : '¡Tenemos ganador!')),
        d.prize ? h('p.prize', `🎁 ${d.prize}`) : null,
        h('div.winners', d.winners.map(winnerCard)),
        d.alternates.length ? [h('p.eyebrow', { style: { marginTop: '18px' } }, 'Suplentes (en orden)'), h('div.alts', d.alternates.map((a, i) => h('span.chip', `${i + 1}. @${a}`)))] : null,
        d.manualChecks.length ? h('p.small.muted', { style: { marginTop: '14px' } }, 'Revisá manualmente las condiciones de cada ganador. Instagram no permite verificarlas automáticamente.') : null,
        d.disqualified.length ? h('div', { style: { textAlign: 'left', marginTop: '16px' } }, h('h3', 'Historial de cambios'),
          h('ul.history', d.disqualified.map((x) => h('li', `${dateTime(x.at)} · @${x.username} (${x.role === 'winner' ? 'ganador' : 'suplente'}) descalificado: ${x.reason}.`, x.promoted ? ` Lo reemplaza @${x.promoted}.` : '')))) : null),

      h('section.card',
        h('h2', 'Compartí el resultado'),
        h('div.actions',
          h('button.btn.btn-primary', { type: 'button', onclick: () => copyText(winners.map((w) => `@${w}`).join(' ')) }, '📋 Copiar ganadores'),
          h('button.btn', { type: 'button', onclick: () => image('square') }, '🖼️ Imagen para post'),
          h('button.btn', { type: 'button', onclick: () => image('story') }, '📱 Imagen para historia'),
          h('button.btn', { type: 'button', onclick: replay }, '▶️ Repetir animación'),
          h('a.btn', { href: `/api/draws/${d.id}/certificate.pdf`, download: '' }, '📄 Certificado (PDF)'),
          h('a.btn.btn-ghost', { href: `/api/draws/${d.id}/proof.json`, download: '' }, '🧾 Archivo de verificación')),
        final ? h('div', { style: { marginTop: '16px' } },
          h('div.rule', h('div.lbl', 'Enlace público', h('span.hint', 'Muestra ganadores, reglas y totales. Nunca los comentarios ni la lista de participantes.')),
            h('label.switch', h('input', { type: 'checkbox', checked: d.isPublic, 'aria-label': 'Enlace público', onchange: (e) => setPublic(e.target.checked) }), h('span'))),
          d.publicUrl ? h('div.share-box', h('input', { type: 'text', readonly: true, value: d.publicUrl, onfocus: (e) => e.target.select() }),
            h('button.btn.btn-dark', { type: 'button', onclick: () => copyText(d.publicUrl) }, 'Copiar')) : null) : null),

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
            d.media.permalink && !d.isDemo ? h('a.small', { href: d.media.permalink, target: '_blank', rel: 'noopener noreferrer' }, 'Ver en Instagram ↗') : null)),
        h('details.more', h('summary', 'Reglas aplicadas'), h('ul', d.rulesSummary.map((r) => h('li', r)))),
        h('details.more', h('summary', 'Integridad y verificación'),
          h('p.small', 'Los ganadores se eligieron en el servidor con un generador criptográfico, a partir de una semilla aleatoria de 256 bits y la lista congelada de participantes, antes de mostrar la animación. Con el archivo de verificación cualquiera puede recalcular el resultado (npm run verify).'),
          h('p.small.muted', 'Los hashes demuestran que el registro no cambió después de guardarse. No prueban por sí solos que no se haya repetido un sorteo: por eso informamos cuántos sorteos definitivos se hicieron sobre esta publicación.'),
          h('p.mono.small', `Semilla: ${d.integrity.seed}`), h('p.mono.small', `Reglas: ${d.integrity.rulesHash}`),
          h('p.mono.small', `Participantes: ${d.integrity.entriesHash}`), h('p.mono.small', `Registro: ${d.integrity.recordHash}`),
          d.integrity.lastEventHash ? h('p.mono.small', `Último cambio: ${d.integrity.lastEventHash}`) : null)),

      h('p.center', { style: { marginTop: '22px' } }, h('a.btn.btn-sun.btn-xl', { href: `/app/post/${d.media.id}`, 'data-nav': '' }, '🎲 Hacer otro sorteo')));
  }

  render();
  if (new URLSearchParams(location.search).has('show')) {
    history.replaceState(null, '', location.pathname);
    replay();
  }
  return () => show?.close();
}
