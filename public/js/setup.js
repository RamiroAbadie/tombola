import { h, mount, num, date, plural, toast, sheet, confirmSheet, img, debounce, sleep, newKey, download, TYPE_LABEL, TYPE_EMOJI } from './dom.js';
import { api } from './api.js';
import { go, state } from './app.js';
import { DEFAULT_RULES, LIMITS, REASONS } from '/shared/rules-shared.js';
import { participantsCsv } from './csv.js';

// ---------------------------------------------------------------- controls
function stepper(value, [min, max], onChange, fmt = (v) => v) {
  const out = h('output', fmt(value));
  const minus = h('button', { type: 'button', 'aria-label': 'Menos' }, '−');
  const plus = h('button', { type: 'button', 'aria-label': 'Más' }, '+');
  const set = (v) => {
    value = Math.max(min, Math.min(max, v));
    out.textContent = fmt(value);
    minus.disabled = value <= min;
    plus.disabled = value >= max;
    onChange(value);
  };
  minus.onclick = () => set(value - 1);
  plus.onclick = () => set(value + 1);
  minus.disabled = value <= min;
  plus.disabled = value >= max;
  return h('div.stepper', minus, out, plus);
}

function toggle(checked, onChange, label) {
  return h('label.switch', h('input', { type: 'checkbox', checked, 'aria-label': label, onchange: (e) => onChange(e.target.checked) }), h('span'));
}

function seg(options, value, onChange) {
  const buttons = options.map(([v, label]) => h('button', { type: 'button', 'aria-pressed': String(v === value), onclick: (e) => {
    buttons.forEach((b) => b.setAttribute('aria-pressed', String(b === e.currentTarget)));
    onChange(v);
  } }, label));
  return h('div.seg', { role: 'group' }, buttons);
}

/** Free-text tags (users, words, hashtags...). */
function chipsInput(list, onChange, { placeholder, prefix = '', normalize = (s) => s.trim(), split = /[,\n]+/, suggestions = [] }) {
  const items = [...list];
  const box = h('div.chips-input');
  const input = h('input', { type: 'text', placeholder, enterkeyhint: 'done', 'aria-label': placeholder });
  const render = () => {
    mount(box, items.map((it, i) => h('span.tag', `${prefix}${it}`, h('button', { type: 'button', 'aria-label': `Quitar ${it}`, onclick: () => { items.splice(i, 1); render(); onChange(items); } }, '✕'))), input);
  };
  const add = (raw) => {
    for (const part of String(raw).split(split)) {
      const v = normalize(part);
      if (v && !items.includes(v)) items.push(v);
    }
    input.value = '';
    render();
    onChange(items);
    input.focus();
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); if (input.value.trim()) add(input.value); }
    if (e.key === 'Backspace' && !input.value && items.length) { items.pop(); render(); onChange(items); }
  });
  input.addEventListener('blur', () => { if (input.value.trim()) add(input.value); });
  input.addEventListener('paste', (e) => { const t = e.clipboardData.getData('text'); if (split.test(t)) { e.preventDefault(); add(t); } });
  render();
  return h('div', box, suggestions.length ? h('div.suggest', suggestions.map((s) => h('button', { type: 'button', onclick: () => add(s) }, `+ ${s}`))) : null);
}

const rule = (label, hint, control, cls = '') => h('div.rule', { class: cls }, h('div.lbl', label, hint ? h('span.hint', hint) : null), control);

const toLocalInput = (ms) => (ms ? new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16) : '');
const fromLocalInput = (v) => (v ? new Date(v).getTime() : null);

function animateNumber(el, to) {
  const from = Number(el.dataset.v || 0);
  el.dataset.v = to;
  if (from === to || matchMedia('(prefers-reduced-motion: reduce)').matches) { el.textContent = num(to); return; }
  const t0 = performance.now();
  const step = (t) => {
    const p = Math.min(1, (t - t0) / 350);
    el.textContent = num(Math.round(from + (to - from) * (1 - (1 - p) ** 3)));
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ---------------------------------------------------------------- view
export async function setupView(view, mediaId) {
  let alive = true;
  const storeKey = `tb_rules_${mediaId}`;
  let rules;
  try { rules = { ...DEFAULT_RULES, ...JSON.parse(localStorage.getItem(storeKey) || '{}') }; } catch { rules = { ...DEFAULT_RULES }; }
  let imp = null;
  let result = null;
  let busy = false;
  const username = state.me.account.username;
  const isDemo = state.me.account.kind === 'demo';

  // --- header & import
  const head = h('div.post-head');
  const renderHead = (m) => mount(head,
    h('div.mini', img(m?.thumbnail, '', TYPE_EMOJI[m?.type] || '🖼️')),
    h('div', { style: { minWidth: 0 } },
      h('p.cap', m?.caption || 'Publicación sin descripción'),
      h('div.meta', m ? [h('span.chip', `${TYPE_EMOJI[m.type] || ''} ${TYPE_LABEL[m.type] || 'Post'}`), h('span', date(m.timestamp)), m.commentsCount != null ? h('span', `💬 ${num(m.commentsCount)}`) : null] : 'Cargando…')));
  renderHead(state.media.get(mediaId));

  const bar = h('div');
  const progress = h('div.progress', bar);
  const importText = h('strong', 'Preparando importación…');
  const importSub = h('span.hint', '');
  const refreshBtn = h('button.btn.btn-sm', { type: 'button', onclick: () => startImport(true) }, '↻ Actualizar');
  const importCard = h('section.card', head, progress, h('div.import-row', h('div', importText, h('br'), importSub), refreshBtn));

  function renderImport() {
    if (!imp) return;
    const expected = imp.expected || 0;
    const pct = imp.complete ? 100 : expected ? Math.min(97, (imp.fetched / expected) * 100) : Math.min(90, imp.pages * 8);
    bar.style.width = `${Math.max(pct, imp.status === 'running' ? 4 : 0)}%`;
    progress.classList.toggle('done', imp.complete);
    refreshBtn.disabled = imp.status === 'running';
    if (imp.status === 'running') {
      importText.textContent = `Importando comentarios… ${num(imp.fetched)}${expected ? ` de ~${num(expected)}` : ''}`;
      importSub.textContent = imp.retries ? `Reintentando automáticamente (${imp.retries})…` : 'Podés ir configurando el sorteo mientras tanto.';
    } else if (imp.complete) {
      importText.textContent = `✓ ${plural(imp.fetched, 'comentario importado', 'comentarios importados')}`;
      const diff = expected && imp.fetched < expected
        ? ` Instagram informa ${num(expected)}: la API no devuelve comentarios ocultos, restringidos o eliminados.` : '';
      importSub.textContent = `Actualizado a las ${new Date(imp.finishedAt).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hour12: false })}.${diff}`;
    } else {
      importText.textContent = `⚠️ Importación incompleta (${num(imp.fetched)} comentarios)`;
      importSub.textContent = imp.error || 'Reintentá para completar la importación.';
      refreshBtn.textContent = '↻ Reintentar';
    }
    if (imp.media) { renderHead(imp.media); state.media.set(mediaId, imp.media); }
    updateCta();
  }

  async function poll() {
    while (alive && imp?.status === 'running') {
      await sleep(600);
      if (!alive) return;
      try { imp = await api('GET', `/api/imports/${imp.id}`); } catch { continue; }
      renderImport();
    }
    if (alive) runPreview();
  }

  async function startImport(refresh = false) {
    try {
      imp = await api('POST', '/api/imports', { mediaId, refresh });
      renderImport();
      poll();
    } catch (err) {
      importText.textContent = '⚠️ No pudimos importar los comentarios';
      importSub.textContent = err.message;
      refreshBtn.textContent = '↻ Reintentar';
      refreshBtn.disabled = false;
    }
  }

  // --- stats
  const statEls = {};
  const stat = (key, label, cls = '') => h('div.stat', { class: cls }, (statEls[key] = h('b', '—')), h('span', label));
  const statsBox = h('div.stats',
    h('div.stat.hero-stat', h('span', '🎟️ Oportunidades de ganar'), (statEls.totalEntries = h('b', '—'))),
    stat('participants', 'Participantes válidos', 'good'), stat('excludedParticipants', 'Excluidos', 'bad'),
    stat('comments', 'Comentarios'), stat('uniqueUsers', 'Usuarios únicos'));
  const peopleBtn = h('button.btn.btn-block', { type: 'button', onclick: () => openPeople(), disabled: true }, '👀 Ver participantes y excluidos');
  const csvBtn = h('button.btn.btn-ghost.btn-sm.btn-block', { type: 'button', onclick: () => exportCsv(), disabled: true }, '⬇︎ Exportar listado (CSV)');
  const statsCard = h('section.card', h('h2', 'Resumen'), statsBox, h('div', { style: { display: 'grid', gap: '8px', marginTop: '14px' } }, peopleBtn, csvBtn));

  function renderStats() {
    if (!result) return;
    for (const [k, el] of Object.entries(statEls)) animateNumber(el, result.stats[k]);
    peopleBtn.disabled = csvBtn.disabled = false;
  }

  // --- rules
  const save = () => localStorage.setItem(storeKey, JSON.stringify(rules));
  const changed = () => { save(); refreshDeps(); schedulePreview(); };
  const set = (k) => (v) => { rules[k] = v; changed(); };

  const repeatedRule = rule('Menciones repetidas', 'Permitir mencionar a la misma persona en distintos comentarios.', toggle(rules.allowRepeatedMentions, set('allowRepeatedMentions'), 'Menciones repetidas'));
  const modeSeg = seg([['user', 'Por persona'], ['comment', 'Por comentario']], rules.entryMode === 'mention' ? null : rules.entryMode, set('entryMode'));
  const modeHint = h('span.hint');
  const maxRule = rule('Máximo de participaciones por persona', '0 = sin límite.', stepper(rules.maxEntriesPerUser, LIMITS.maxEntriesPerUser, set('maxEntriesPerUser'), (v) => (v === 0 ? '∞' : v)));
  const mentionModeToggle = toggle(rules.entryMode === 'mention', (on) => {
    rules.entryMode = on ? 'mention' : 'user';
    modeSeg.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String(!on && i === 0)));
    changed();
  }, 'Una participación por mención');

  function refreshDeps() {
    const mentionMode = rules.entryMode === 'mention';
    repeatedRule.classList.toggle('hidden', !(rules.minMentions > 0 || mentionMode));
    maxRule.classList.toggle('hidden', rules.entryMode === 'user');
    modeSeg.querySelectorAll('button').forEach((b) => { b.disabled = mentionMode; });
    modeHint.textContent = mentionMode ? 'Usando “una por cada mención” (opciones avanzadas).'
      : rules.entryMode === 'user' ? 'Cada persona tiene la misma chance, sin importar cuánto comente.' : 'Más comentarios válidos, más chances.';
  }

  const dateInput = (key) => h('input', { type: 'datetime-local', value: toLocalInput(rules[key]), onchange: (e) => set(key)(fromLocalInput(e.target.value)) });
  const advancedUsed = ['entryMode', 'maxEntriesPerUser', 'distinctMentions', 'excludeSelfMentions', 'excludeDuplicates', 'excludeOwner', 'includeReplies', 'startAt', 'endAt']
    .some((k) => k === 'entryMode' ? rules.entryMode === 'mention' : rules[k] !== DEFAULT_RULES[k])
    || ['excludedUsers', 'requiredWords', 'excludedWords', 'requiredHashtags', 'manualChecks'].some((k) => rules[k].length);

  const rulesCard = h('section.card',
    h('h2', 'Reglas'),
    rule('Ganadores', null, stepper(rules.winners, LIMITS.winners, set('winners'))),
    rule('Suplentes', 'Por si un ganador no cumple o no responde.', stepper(rules.alternates, LIMITS.alternates, set('alternates'))),
    h('div.rule.stack', h('div.lbl', '¿Cómo se participa?', modeHint), modeSeg),
    rule('Menciones mínimas por comentario', 'Cuántas personas hay que etiquetar. 0 = no hace falta.', stepper(rules.minMentions, LIMITS.minMentions, set('minMentions'))),
    repeatedRule,
    maxRule,
    h('details.optional', { open: Boolean(rules.title || rules.prize) },
      h('summary', '+ Nombre del sorteo y premio (opcional)'),
      h('div.fields',
        h('label.field', 'Nombre del sorteo', h('input', { type: 'text', maxlength: 80, value: rules.title, placeholder: 'Ej.: Sorteo aniversario', oninput: debounce((e) => set('title')(e.target.value), 300) })),
        h('label.field', 'Premio', h('input', { type: 'text', maxlength: 120, value: rules.prize, placeholder: 'Ej.: Kit matero completo', oninput: debounce((e) => set('prize')(e.target.value), 300) })))),
    h('details.adv', { open: advancedUsed },
      h('summary', '⚙️ Opciones avanzadas'),
      h('div.adv-group', h('h3', 'Participaciones'),
        rule('Una participación por cada mención válida', 'Cada persona distinta que etiquetes suma una chance.', mentionModeToggle),
        rule('Contar respuestas a comentarios', 'Por defecto solo cuentan los comentarios principales.', toggle(rules.includeReplies, set('includeReplies'), 'Contar respuestas'))),
      h('div.adv-group', h('h3', 'Menciones'),
        rule('Exigir menciones a personas diferentes', '“@ana @ana” cuenta como una sola mención.', toggle(rules.distinctMentions, set('distinctMentions'), 'Menciones diferentes')),
        rule('Excluir automenciones', 'Mencionarse a uno mismo no cuenta.', toggle(rules.excludeSelfMentions, set('excludeSelfMentions'), 'Excluir automenciones'))),
      h('div.adv-group', h('h3', 'Filtros'),
        rule('Ignorar comentarios repetidos', 'Si alguien pega el mismo texto varias veces, cuenta una.', toggle(rules.excludeDuplicates, set('excludeDuplicates'), 'Ignorar repetidos')),
        rule(`Excluir a @${username}`, 'La cuenta organizadora no participa.', toggle(rules.excludeOwner, set('excludeOwner'), 'Excluir organizador')),
        h('div.rule.stack', h('div.lbl', 'Debe incluir estas palabras o frases', h('span.hint', 'Tienen que aparecer todas. No distingue mayúsculas ni tildes.')),
          chipsInput(rules.requiredWords, set('requiredWords'), { placeholder: 'Escribí y presioná Enter' })),
        h('div.rule.stack', h('div.lbl', 'Excluir comentarios con estas palabras'),
          chipsInput(rules.excludedWords, set('excludedWords'), { placeholder: 'Escribí y presioná Enter' })),
        h('div.rule.stack', h('div.lbl', 'Hashtags obligatorios', h('span.hint', 'Tienen que aparecer todos.')),
          // Like Instagram, a hashtag ends at the first character that is not a letter, digit or "_" (#año-nuevo → #año).
          chipsInput(rules.requiredHashtags, set('requiredHashtags'), { placeholder: '#sorteo', prefix: '#', split: /[\s,#]+/, normalize: (s) => (s.trim().match(/^[\p{L}\p{N}_]+/u)?.[0] || '').toLowerCase() })),
        h('div.rule.stack', h('div.lbl', 'Excluir usuarios', h('span.hint', 'También podés excluir desde la lista de participantes.')),
          chipsInput(rules.excludedUsers, (v) => { rules.excludedUsers = v; changed(); }, { placeholder: '@usuario', prefix: '@', normalize: (s) => s.trim().replace(/^@+/, '').toLowerCase().replace(/[^a-z0-9._]/g, '') }))),
      h('div.adv-group', h('h3', 'Fechas'),
        h('div.rule.stack', h('div.lbl', 'Período de participación', h('span.hint', 'Solo cuentan comentarios dentro de este rango (tu hora local).')),
          h('div.dates', h('label.field', 'Desde', dateInput('startAt')), h('label.field', 'Hasta', dateInput('endAt'))))),
      h('div.adv-group', h('h3', 'Verificación manual'),
        h('div.rule.stack', h('div.lbl', 'Condiciones para revisar después del sorteo',
          h('span.hint', 'Instagram no permite comprobar automáticamente si alguien te sigue o dio “me gusta”. Anotalas acá: después del sorteo vas a poder marcarlas para cada ganador y pasar al suplente si no cumple.')),
        chipsInput(rules.manualChecks, set('manualChecks'), { placeholder: 'Ej.: Seguir a la cuenta', suggestions: [`Seguir a @${username}`, 'Dar me gusta a la publicación', 'Compartir en historias'] }))),
      h('p', h('button.link-btn.small', { type: 'button', onclick: () => { localStorage.removeItem(storeKey); go(location.pathname, { replace: true }); } }, 'Restablecer valores predeterminados'))));
  refreshDeps();

  // --- preview
  const previewNow = async () => {
    if (!imp || imp.status === 'running') return;
    try {
      result = await api('POST', `/api/imports/${imp.id}/preview`, { rules });
      if (alive) { renderStats(); updateCta(); }
    } catch (err) {
      if (alive) toast(err.message, { error: true });
    }
  };
  const schedulePreview = debounce(previewNow, 250);
  const runPreview = () => previewNow();

  // --- participants sheet
  function openPeople() {
    if (!result) return;
    let tab = 'valid';
    const q = h('input', { type: 'search', placeholder: '🔎 Buscar usuario', oninput: () => renderList() });
    const list = h('ul.people');
    const note = h('p.hint');
    const tabs = seg([['valid', `Válidos (${num(result.participants.length)})`], ['excluded', `Excluidos (${num(result.excludedParticipants.length)})`]], tab, (v) => { tab = v; renderList(); });
    const toggleUser = (u, exclude) => {
      rules.excludedUsers = exclude ? [...new Set([...rules.excludedUsers, u])] : rules.excludedUsers.filter((x) => x !== u);
      save();
      s.close();
      go(location.pathname, { replace: true });
      toast(exclude ? `@${u} excluido` : `@${u} vuelve a participar`);
    };
    function renderList() {
      const term = q.value.trim().replace(/^@/, '').toLowerCase();
      const src = tab === 'valid' ? result.participants : result.excludedParticipants;
      const filtered = term ? src.filter((p) => p.username.includes(term)) : src;
      const shown = filtered.slice(0, 300);
      mount(list, shown.map((p) => tab === 'valid'
        ? h('li', h('div.who', h('strong', `@${p.username}`), h('span.why', plural(p.validComments, 'comentario válido', 'comentarios válidos'))),
          h('span.badge-n', { title: 'Oportunidades' }, `×${p.tickets}`),
          h('button.btn.btn-sm.btn-ghost', { type: 'button', onclick: () => toggleUser(p.username, true) }, 'Excluir'))
        : h('li', h('div.who', h('strong', `@${p.username}`),
          h('span.why', p.reasons.map((r) => REASONS[r] || r).join(' · ')),
          p.comments[0] ? h('span.why', { style: { fontStyle: 'italic' } }, `“${p.comments[0].text.slice(0, 90)}”`) : null),
        p.reasons.includes('excluded_user') ? h('button.btn.btn-sm', { type: 'button', onclick: () => toggleUser(p.username, false) }, 'Incluir') : null)));
      if (!shown.length) list.append(h('li.muted', 'Nadie por acá.'));
      note.textContent = filtered.length > shown.length ? `Mostrando ${num(shown.length)} de ${num(filtered.length)}. Usá el buscador para encontrar a alguien.` : '';
    }
    const s = sheet({ title: 'Participantes', body: [h('div.tabs', tabs), q, note, list], foot: [h('button.btn', { type: 'button', onclick: exportCsv }, '⬇︎ CSV'), h('button.btn.btn-primary', { type: 'button', onclick: () => s.close() }, 'Listo')] });
    renderList();
  }

  function exportCsv() {
    if (!result) return;
    download(`tombola-participantes-${mediaId}.csv`, participantsCsv(result, REASONS));
  }

  // --- draw
  const info = h('div.info');
  const testBtn = h('button.btn', { type: 'button', onclick: () => doDraw('test') }, 'Prueba');
  const drawBtn = h('button.btn.btn-primary', { type: 'button', onclick: () => doDraw('final') }, '🎲 Sortear');
  const actionbar = h('div.actionbar', h('div.inner', info, testBtn, drawBtn));

  function updateCta() {
    const running = !imp || imp.status === 'running';
    const n = result?.stats.participants || 0;
    testBtn.disabled = running || busy || !n;
    drawBtn.disabled = running || busy || !n || !imp?.complete;
    if (running) mount(info, 'Esperando la importación…');
    else if (!n) mount(info, 'No hay participantes válidos con estas reglas.');
    else if (!imp.complete) mount(info, 'Importación incompleta: solo podés hacer una prueba.');
    else mount(info, h('b', plural(n, 'participante', 'participantes')), ' · ', h('b', num(result.stats.totalEntries)), ' oportunidades');
  }

  async function doDraw(mode) {
    if (!result || busy) return;
    const s = result.stats;
    if (mode === 'final') {
      const ok = await confirmSheet({
        title: '¿Listo para sortear?',
        confirmText: '🎲 ¡Sortear!',
        body: [
          h('ul.summary-list',
            h('li', h('span', 'Participantes'), h('span', num(s.participants))),
            h('li', h('span', 'Oportunidades'), h('span', num(s.totalEntries))),
            h('li', h('span', 'Ganadores'), h('span', num(rules.winners))),
            h('li', h('span', 'Suplentes'), h('span', num(rules.alternates)))),
          h('p.small', 'Al confirmar se congelan las reglas y la lista de participantes, y el resultado queda registrado de forma permanente. Después solo vas a poder descalificar a un ganador y pasar al suplente, y ese cambio también queda registrado.'),
          isDemo ? h('p.small.muted', 'Modo demo: el resultado se marca como ficticio.') : null,
        ],
      });
      if (!ok) return;
    }
    busy = true;
    updateCta();
    const keyName = `tb_key_${mediaId}_${mode}`;
    const key = sessionStorage.getItem(keyName) || newKey();
    sessionStorage.setItem(keyName, key);
    try {
      const r = await api('POST', '/api/draws', { importId: imp.id, rules, mode, idempotencyKey: key, expectedEntriesHash: result.entriesHash });
      sessionStorage.removeItem(keyName);
      go(`/app/draw/${r.id}?show=1`);
    } catch (err) {
      if (err.code !== 'network') sessionStorage.removeItem(keyName);
      toast(err.message, { error: true, ms: 5000 });
      if (err.code === 'entries_changed') runPreview();
      busy = false;
      updateCta();
    }
  }

  mount(view,
    h('a.back', { href: '/app', 'data-nav': '' }, '← Publicaciones'),
    isDemo ? h('div.banner', '🧪 Demo: comentarios y usuarios ficticios.') : null,
    h('div.page-head', h('div', h('p.eyebrow', 'Paso 2 de 2'), h('h1', 'Configurá y sorteá'))),
    h('div.setup', h('div', importCard, rulesCard), h('div.side', statsCard)),
    actionbar);
  updateCta();
  startImport(false);

  return () => { alive = false; };
}
