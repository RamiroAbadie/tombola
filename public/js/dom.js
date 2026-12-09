// Tiny DOM helpers. Text always goes through text nodes, so user content
// (usernames, comments, captions) can never be interpreted as HTML.

export function h(tag, props, ...kids) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (props == null || typeof props !== 'object' || props instanceof Node || Array.isArray(props)) {
    kids.unshift(props);
    props = {};
  }
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'class') el.className = `${el.className} ${v}`.trim();
    else if (k === 'style') Object.assign(el.style, v);
    else if (k === 'ref') v(el);
    else if (k === 'href' || k === 'src') el.setAttribute(k, safeUrl(v));
    else if (['value', 'checked', 'disabled', 'open', 'hidden'].includes(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  append(el, kids);
  return el;
}

export function append(el, kids) {
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false || kid === '') continue;
    el.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

/** Only http(s), relative and blob/data-image URLs are allowed in href/src. */
export function safeUrl(url) {
  const s = String(url ?? '');
  if (s.startsWith('/') || s.startsWith('#') || s.startsWith('blob:') || s.startsWith('data:image/')) return s;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '#';
  } catch {
    return '#';
  }
}

export const mount = (el, ...kids) => { el.replaceChildren(); return append(el, kids); };

const nf = new Intl.NumberFormat('es-AR');
export const num = (n) => (n == null ? '—' : nf.format(n));
export const date = (ms, opts = { dateStyle: 'medium' }) => (ms ? new Date(ms).toLocaleString('es-AR', opts) : '');
export const dateTime = (ms) => date(ms, { dateStyle: 'medium', timeStyle: 'short' });
export const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many}`;

export const TYPE_LABEL = { IMAGE: 'Foto', VIDEO: 'Video', CAROUSEL_ALBUM: 'Carrusel', REEL: 'Reel' };
export const TYPE_EMOJI = { IMAGE: '🖼️', VIDEO: '🎬', CAROUSEL_ALBUM: '🗂️', REEL: '🎞️' };

/** Short notice shown when the server's storage is temporary (EPHEMERAL_STORAGE=1). */
export const ephemeralNote = () => h('div.banner.banner-note', { role: 'note' }, '💾 Los datos de esta instancia son temporales: guardá tus resultados.');

export function toast(message, { error = false, ms = 3200 } = {}) {
  const el = h('div.toast', { class: error ? 'err' : '' }, message);
  document.getElementById('toasts').append(el);
  setTimeout(() => el.remove(), ms);
}

/** Bottom sheet / modal. Returns { el, close }. */
export function sheet({ title, body, foot, onClose, wide }) {
  const prevFocus = document.activeElement;
  const close = () => {
    overlay.remove();
    document.removeEventListener('keydown', onKey);
    document.body.style.overflow = '';
    prevFocus?.focus?.();
    onClose?.();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  const box = h('div.sheet', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title, style: wide ? { maxWidth: '760px' } : null },
    h('div.sheet-head', h('h2', title), h('button.close-x', { type: 'button', 'aria-label': 'Cerrar', onclick: close }, '✕')),
    h('div.sheet-body', body),
    foot ? h('div.sheet-foot', foot) : null);
  const overlay = h('div.overlay', { onclick: (e) => { if (e.target === overlay) close(); } }, box);
  document.body.append(overlay);
  document.body.style.overflow = 'hidden';
  document.addEventListener('keydown', onKey);
  box.querySelector('button, input, a')?.focus();
  return { el: box, close };
}

export function confirmSheet({ title, body, confirmText = 'Confirmar', danger = false }) {
  return new Promise((resolve) => {
    let decided = false;
    const s = sheet({
      title,
      body,
      onClose: () => { if (!decided) resolve(false); },
      foot: [
        h('button.btn.btn-ghost', { type: 'button', onclick: () => s.close() }, 'Cancelar'),
        h(`button.btn.${danger ? 'btn-danger' : 'btn-primary'}`, { type: 'button', onclick: () => { decided = true; s.close(); resolve(true); } }, confirmText),
      ],
    });
  });
}

export function download(filename, blob) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = h('textarea', { style: { position: 'fixed', opacity: '0' } });
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
  toast('Copiado ✔');
}

export const debounce = (fn, ms) => {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
};

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function newKey() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

export function img(src, alt = '', fallback = '🖼️') {
  if (!src) return h('div.ph', fallback);
  const el = h('img', { src, alt, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
  el.addEventListener('error', () => el.replaceWith(h('div.ph', fallback)), { once: true });
  return el;
}
