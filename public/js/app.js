import { h, mount, num, date, toast, img, confirmSheet, ephemeralNote, TYPE_LABEL, TYPE_EMOJI } from './dom.js';
import { api, setCsrf } from './api.js';
import { setupView } from './setup.js';
import { resultView } from './result.js';
import * as saved from './saved.js';

const view = document.getElementById('view');
export const state = { me: null, media: new Map() };

// ---------------------------------------------------------------- router
export function go(path, { replace = false } = {}) {
  history[replace ? 'replaceState' : 'pushState'](null, '', path);
  route();
}

let cleanup = null;
async function route() {
  cleanup?.();
  cleanup = null;
  window.scrollTo(0, 0);
  const path = location.pathname;
  let m;
  try {
    // Without a session only the copies saved on this device can be shown.
    if (!state.me.account && !(path === '/app/draws' || /^\/app\/draw\/[\w-]+$/.test(path))) { location.replace('/'); return; }
    if ((m = path.match(/^\/app\/post\/([\w-]+)$/))) cleanup = await setupView(view, m[1]);
    else if ((m = path.match(/^\/app\/draw\/([\w-]+)$/))) cleanup = await resultView(view, m[1], state.me);
    else if (path === '/app/draws') await historyView();
    else await postsView();
  } catch (err) {
    mount(view, h('div.card.narrow.center', h('h1', 'Ups'), h('p', err.message), h('button.btn.btn-primary', { onclick: () => go('/app') }, 'Volver al inicio')));
  }
}

document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-nav]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
  e.preventDefault();
  go(a.getAttribute('href'));
});
window.addEventListener('popstate', route);

// ---------------------------------------------------------------- account menu
function accountMenu() {
  const acc = state.me.account;
  if (!acc) {
    mount(document.getElementById('account'), h('a.btn.btn-sm', { href: '/' }, 'Conectar o probar la demo'));
    return;
  }
  const isDemo = acc.kind === 'demo';
  const menu = h('div.menu.hidden', { role: 'menu' },
    h('a', { href: '/app/draws', 'data-nav': '', role: 'menuitem' }, '🗂️ Mis sorteos'),
    h('hr'),
    h('button', { type: 'button', role: 'menuitem', onclick: logout }, isDemo ? '↩︎ Salir de la demo' : '↩︎ Cerrar sesión'),
    isDemo ? null : h('button.danger', { type: 'button', role: 'menuitem', onclick: deleteAll }, '🗑️ Desconectar y borrar mis datos'));
  const btn = h('button.acct-btn', { type: 'button', 'aria-haspopup': 'menu', onclick: (e) => { e.stopPropagation(); menu.classList.toggle('hidden'); } },
    h('span.avatar', acc.picture ? img(acc.picture, '', acc.username[0].toUpperCase()) : acc.username[0].toUpperCase()),
    h('span.uname', `@${acc.username}`),
    isDemo ? h('span.chip.chip-demo', 'DEMO') : null);
  document.addEventListener('click', () => menu.classList.add('hidden'));
  mount(document.getElementById('account'), h('div.acct', btn, menu));
}

async function logout() {
  await api('POST', '/api/logout').catch(() => {});
  location.href = '/';
}

async function deleteAll() {
  const ok = await confirmSheet({
    title: '¿Borrar todo?',
    body: [h('p', 'Vamos a desconectar tu cuenta de Instagram y eliminar todos tus sorteos, comentarios importados y enlaces públicos.'), h('p.muted', 'No se puede deshacer.'),
      saved.count() ? h('p.small.muted', 'Las copias de resultados guardadas en este dispositivo no se borran: podés borrarlas desde “Mis sorteos”.') : null],
    confirmText: 'Sí, borrar todo',
    danger: true,
  });
  if (!ok) return;
  await api('POST', '/api/account/delete');
  location.href = '/';
}

// ---------------------------------------------------------------- posts
export function postCard(m, onclick) {
  return h('button.post', { type: 'button', onclick },
    h('div.thumb', img(m.thumbnail, '', TYPE_EMOJI[m.type] || '🖼️'),
      h('span.chip', `${TYPE_EMOJI[m.type] || ''} ${TYPE_LABEL[m.type] || 'Post'}`),
      m.commentsCount != null ? h('span.chip.count', `💬 ${num(m.commentsCount)}`) : null),
    h('div.post-body',
      h('span.cap', m.caption || 'Sin descripción'),
      h('span.date', date(m.timestamp))));
}

async function postsView() {
  const isDemo = state.me.account.kind === 'demo';
  const items = [];
  let next = null;
  const grid = h('div.grid', Array.from({ length: 6 }, () => h('div.skeleton')));
  const more = h('button.btn.hidden', { type: 'button', onclick: () => load() }, 'Cargar más publicaciones');
  const search = h('input', { type: 'search', placeholder: '🔎 Buscar por texto o fecha', 'aria-label': 'Buscar publicaciones', oninput: () => render() });
  const link = h('input', { type: 'url', placeholder: 'o pegá el enlace de la publicación', 'aria-label': 'Enlace de la publicación', inputmode: 'url' });

  const open = (m) => { state.media.set(m.id, m); go(`/app/post/${m.id}`); };

  function render() {
    const q = search.value.trim().toLowerCase();
    const list = q ? items.filter((m) => `${m.caption || ''} ${date(m.timestamp)} ${TYPE_LABEL[m.type]}`.toLowerCase().includes(q)) : items;
    if (!list.length) {
      mount(grid, h('div.empty', { style: { gridColumn: '1 / -1' } }, h('div.big', q ? '🔍' : '📭'), h('p', q ? 'No hay publicaciones que coincidan.' : 'Esta cuenta todavía no tiene publicaciones.')));
    } else mount(grid, list.map((m) => postCard(m, () => open(m))));
    more.classList.toggle('hidden', !next);
  }

  async function load() {
    more.disabled = true;
    try {
      const r = await api('GET', `/api/media${next ? `?after=${encodeURIComponent(next)}` : ''}`);
      items.push(...r.items);
      next = r.next;
      render();
    } catch (err) {
      mount(grid, h('div.empty', { style: { gridColumn: '1 / -1' } }, h('div.big', '😵'), h('p', err.message), h('button.btn', { onclick: () => load() }, 'Reintentar')));
    } finally {
      more.disabled = false;
    }
  }

  async function resolveLink(e) {
    e.preventDefault();
    if (!link.value.trim()) return link.focus();
    try {
      const r = await api('POST', '/api/media/resolve', { url: link.value.trim() });
      open(r.media);
    } catch (err) {
      toast(err.message, { error: true });
    }
  }

  mount(view,
    state.me.ephemeralStorage ? ephemeralNote() : null,
    isDemo ? h('div.banner', '🧪 Estás en modo demostración: las publicaciones, comentarios y resultados son ficticios.') : null,
    h('div.page-head', h('div', h('p.eyebrow', 'Paso 1 de 2'), h('h1', '¿Qué publicación sorteamos?')),
      h('a.btn.btn-sm', { href: '/app/draws', 'data-nav': '' }, '🗂️ Mis sorteos')),
    h('div.toolbar', search, h('form.paste', { onsubmit: resolveLink }, link, h('button.btn.btn-dark', { type: 'submit' }, 'Usar'))),
    grid,
    h('p.center', { style: { marginTop: '20px' } }, more));
  await load();
}

// ---------------------------------------------------------------- history
/** Draws from the server merged with the copies saved on this device. */
async function historyView() {
  mount(view, h('p.muted', 'Cargando…'));
  let server = [];
  let notice = null;
  if (state.me.account) {
    try {
      server = (await api('GET', '/api/draws', undefined, { redirectOnAuth: false })).draws;
    } catch (err) {
      notice = err.status === 401
        ? 'Tu sesión terminó (por ejemplo, porque el servidor se reinició). Abajo están los resultados guardados en este dispositivo.'
        : `No pudimos cargar los sorteos del servidor (${err.message}). Abajo están los guardados en este dispositivo.`;
    }
  } else {
    notice = state.me.ephemeralStorage
      ? 'No hay una sesión abierta: el servidor se reinició y sus datos son temporales. Estos son los resultados guardados en este dispositivo.'
      : 'No hay una sesión abierta. Estos son los resultados guardados en este dispositivo.';
  }

  function render() {
    const serverIds = new Set(server.map((d) => d.id));
    const local = saved.list();
    const items = [
      ...server.map((d) => ({ ...d, onlyLocal: false })),
      ...local.filter((d) => !serverIds.has(d.id)).map((d) => ({
        id: d.id, mode: d.mode, isDemo: d.isDemo, createdAt: d.createdAt, title: d.title, prize: d.prize, media: d.media,
        winners: d.winners, participants: d.stats?.participants, account: d.account, onlyLocal: true,
      })),
    ].sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

    async function forget(d) {
      const ok = await confirmSheet({
        title: '¿Borrar del dispositivo?',
        body: [h('p', 'Se borra la copia guardada en este navegador. El servidor ya no tiene este sorteo, así que no vas a poder volver a verlo acá.'), h('p.muted', 'Los archivos que hayas descargado no se tocan.')],
        confirmText: 'Sí, borrar',
        danger: true,
      });
      if (!ok) return;
      saved.remove(d.id);
      localStorage.removeItem(`tb_checks_${d.id}`);
      toast('Copia borrada');
      render();
    }

    async function forgetAll() {
      const ok = await confirmSheet({
        title: '¿Borrar todas las copias?',
        body: [h('p', `Se borran los ${num(local.length)} resultados guardados en este navegador. Los que siguen en el servidor se van a poder ver igual.`), h('p.muted', 'Los archivos que hayas descargado no se tocan.')],
        confirmText: 'Sí, borrar todo',
        danger: true,
      });
      if (!ok) return;
      for (const d of local) localStorage.removeItem(`tb_checks_${d.id}`);
      saved.clear();
      toast('Copias borradas');
      render();
    }

    const item = (d) => h('div.card.draw-item', { class: d.onlyLocal ? 'is-local' : '' },
      h('div.mini', img(d.media?.thumbnail, '', TYPE_EMOJI[d.media?.type] || '🎟️')),
      h('div.txt',
        h('a.stretch', { href: `/app/draw/${d.id}`, 'data-nav': '' }, h('strong', d.title || (d.media?.caption ? d.media.caption.slice(0, 60) : 'Sorteo'))),
        h('span.small.muted', `${date(d.createdAt, { dateStyle: 'medium', timeStyle: 'short' })} · ${num(d.participants)} participantes${d.onlyLocal && d.account ? ` · @${d.account}` : ''}`),
        h('div.small', `🏆 ${(d.winners || []).filter(Boolean).map((w) => `@${w}`).join(', ') || '—'}`)),
      h('div.tags',
        d.isDemo ? h('span.chip.chip-demo', 'DEMO') : null,
        h('span.chip', { class: d.mode === 'final' ? 'chip-final' : 'chip-test' }, d.mode === 'final' ? 'Definitivo' : 'Prueba'),
        d.onlyLocal ? h('span.chip.chip-local', { title: 'El servidor ya no lo tiene: es una copia guardada en este navegador' }, '📱 Solo en este dispositivo') : null,
        d.onlyLocal ? h('button.btn.btn-sm.btn-ghost.del', { type: 'button', 'aria-label': 'Borrar del dispositivo', title: 'Borrar del dispositivo', onclick: () => forget(d) }, '🗑️ Borrar') : null));

    mount(view,
      h('a.back', state.me.account ? { href: '/app', 'data-nav': '' } : { href: '/' }, state.me.account ? '← Publicaciones' : '← Inicio'),
      state.me.ephemeralStorage && state.me.account ? ephemeralNote() : null,
      notice ? h('div.banner.banner-local', { role: 'note' }, notice) : null,
      h('div.page-head', h('h1', 'Mis sorteos')),
      items.length ? h('div.draw-list', items.map(item))
        : h('div.card.empty', h('div.big', '🎟️'), h('p', 'Todavía no hiciste sorteos.'),
          state.me.account ? h('a.btn.btn-primary', { href: '/app', 'data-nav': '' }, 'Hacer mi primer sorteo') : h('a.btn.btn-primary', { href: '/' }, 'Empezar')),
      local.length ? h('p.small.muted.local-note', '📱 Este navegador guarda una copia de cada resultado que abrís (sin la lista de participantes ni los comentarios). ',
        h('button.link-btn.small', { type: 'button', onclick: forgetAll }, 'Borrar todas las copias de este dispositivo')) : null,
      !state.me.account ? h('p.center', { style: { marginTop: '20px' } }, h('a.btn.btn-sun.btn-xl', { href: '/' }, '🎲 Hacer otro sorteo')) : null);
  }
  render();
}

// ---------------------------------------------------------------- boot
(async function boot() {
  try {
    state.me = await api('GET', '/api/me');
  } catch {
    mount(view, h('div.card.narrow.center', h('h1', 'Sin conexión'), h('p', 'No pudimos conectar con el servidor.'), h('button.btn.btn-primary', { onclick: () => location.reload() }, 'Reintentar')));
    return;
  }
  if (!state.me.account && !saved.count()) { location.replace('/'); return; }
  setCsrf(state.me.csrf);
  accountMenu();
  route();
})();
