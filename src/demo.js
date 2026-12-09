// Fictitious data for the demo mode. It is exposed through the same provider
// interface as the real Instagram client, so import, filters and draws run
// exactly the same code path.
import { ApiError } from './instagram.js';

export const DEMO_OWNER = 'tu_marca.demo';

function mulberry32(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const A = ['gato', 'mate', 'luna', 'nube', 'pato', 'sol', 'tano', 'flor', 'rayo', 'coco', 'kiwi', 'lola', 'pipa', 'tito', 'mora', 'bruno', 'nina', 'fede', 'cami', 'juli', 'santi', 'meli', 'agus', 'vale', 'tomi', 'sofi', 'lu', 'maxi', 'pau', 'ro'];
const B = ['viajero', 'dulce', 'feliz', 'sonador', 'curioso', 'loco', 'zen', 'veloz', 'salado', 'genial', 'retro', 'pixel', 'cosmico', 'tranqui', 'groso', 'barrial', 'nocturno', 'del_sur', 'en_casa', 'ok'];

const DAY = 86_400_000;
const BASE = Date.UTC(2026, 10, 2, 15, 0, 0);

export const DEMO_POSTS = [
  { n: 1, type: 'IMAGE', comments: 186, ageDays: 9, emoji: '🧉', colors: ['#FF5B2E', '#FFC53D'], caption: '🎁 ¡SORTEO! Ganate un kit matero completo. Para participar: seguinos, dale like y etiquetá a 2 amigos. Cierra el viernes. #sorteo' },
  { n: 2, type: 'REEL', comments: 2480, ageDays: 6, emoji: '🎟️', colors: ['#2EC4A6', '#1D1B26'], caption: 'Sorteamos 2 entradas para el festival 🎶 Comentá con quién irías (una mención por comentario, ¡podés comentar varias veces!) #festival #sorteo' },
  { n: 3, type: 'CAROUSEL_ALBUM', comments: 64, ageDays: 4, emoji: '💳', colors: ['#6C8CFF', '#FFC53D'], caption: 'Gift card de $50.000 para gastar en la tienda 🛍️ Escribí "QUIERO" y mencioná a una amiga.' },
  { n: 4, type: 'IMAGE', comments: 23, ageDays: 3, emoji: '📸', colors: ['#FFC53D', '#FF5B2E'], caption: 'Detrás de escena de la sesión de fotos de ayer ✨' },
  { n: 5, type: 'REEL', comments: 870, ageDays: 2, emoji: '🎧', colors: ['#1D1B26', '#FF5B2E'], caption: 'SORTEO de auriculares 🎧 Requisitos: seguir la cuenta y comentar #yoquiero con una mención.' },
  { n: 6, type: 'IMAGE', comments: 9, ageDays: 1, emoji: '🍩', colors: ['#FFB4C6', '#FFC53D'], caption: 'Probando una receta nueva. ¿La subimos?' },
];

export function demoMedia(p) {
  return {
    id: `demo_${p.n}`,
    caption: p.caption,
    type: p.type,
    thumbnail: `/demo/thumb/${p.n}.svg`,
    permalink: `https://www.instagram.com/p/DEMO${p.n}/`,
    timestamp: BASE - p.ageDays * DAY,
    commentsCount: p.comments + 1, // + the owner's own comment
    owner: DEMO_OWNER,
    demo: true,
  };
}

const cache = new Map();

/** Deterministic comments for a demo post (top-level + replies, newest first like the API). */
export function demoComments(n) {
  if (cache.has(n)) return cache.get(n);
  const post = DEMO_POSTS.find((p) => p.n === n);
  const rnd = mulberry32(n * 7919);
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const poolSize = Math.max(6, Math.round(post.comments * 0.45));
  const users = Array.from({ length: poolSize }, (_, i) => `${pick(A)}${rnd() < 0.5 ? '.' : '_'}${pick(B)}${i % 3 === 0 ? i : ''}`);
  const friend = () => pick(users);
  const start = BASE - post.ageDays * DAY;
  const span = Math.max(DAY / 2, post.ageDays * DAY - DAY / 4);

  const templates = [
    () => `@${friend()} @${friend()} ¡Quiero ganar! 🙌`,
    () => `Participo 🍀 @${friend()}`,
    () => `@${friend()} mirá esto!! #sorteo`,
    () => `@${friend()} @${friend()} @${friend()} vamos que sale 🔥`,
    () => 'Me encantaaa 😍',
    () => `Ojalá ganar ✨ #yoquiero @${friend()}`,
    () => `QUIERO 🙋‍♀️ @${friend()}`,
    () => `@${friend()}`,
    () => 'Escribime a hola@ejemplo.com por info',
    () => `@${friend()} @${friend()} ojalá 🤞 #festival`,
  ];

  const top = [];
  const total = post.comments;
  let made = 0;
  let id = 0;
  while (made < total) {
    let username = rnd() < 0.25 ? users[Math.floor(rnd() * Math.min(20, users.length))] : pick(users); // a few heavy commenters
    let text = pick(templates)();
    const roll = rnd();
    if (roll < 0.04) text = `@${username} me etiqueto a mí jaja`; // self mention
    else if (roll < 0.10 && top.length) ({ username, text } = pick(top)); // same person, same comment again
    const ts = start + Math.floor(rnd() * span);
    const c = { id: `d${n}_${++id}`, parentId: null, username, userId: null, text, ts, replies: [] };
    made++;
    // Replies (some from the owner) to exercise "include replies".
    const nReplies = made < total && rnd() < 0.12 ? 1 + Math.floor(rnd() * 3) : 0;
    for (let r = 0; r < nReplies && made < total; r++, made++) {
      const owner = rnd() < 0.5;
      c.replies.push({ id: `d${n}_${++id}`, parentId: c.id, username: owner ? DEMO_OWNER : pick(users), userId: null, text: owner ? '¡Suerte! 🍀' : `@${c.username} jaja sí @${friend()}`, ts: ts + 60_000 * (r + 1) });
    }
    top.push(c);
  }
  // The owner also comments on its own post.
  top.push({ id: `d${n}_${++id}`, parentId: null, username: DEMO_OWNER, userId: null, text: '¡Gracias por participar! Sorteamos pronto 🎉', ts: start + span, replies: [] });
  top.sort((a, b) => b.ts - a.ts);
  cache.set(n, top);
  return top;
}

const PAGE = 50;
const INLINE_REPLIES = 2;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Demo provider. `latencyMs` makes progress visible in the UI; `flaky` makes
 * one page fail once to show (and test) transparent retries.
 */
export function demoProvider({ latencyMs = 35, flaky = true } = {}) {
  const failedOnce = new Set();
  const postFor = (mediaId) => {
    const post = DEMO_POSTS.find((p) => `demo_${p.n}` === mediaId);
    if (!post) throw new ApiError('Publicación no encontrada.', { kind: 'not_found' });
    return post;
  };
  return {
    kind: 'demo',
    async listMedia({ after } = {}) {
      const offset = Number(after) || 0;
      const items = DEMO_POSTS.slice(offset, offset + 24).map(demoMedia);
      return { items, next: offset + 24 < DEMO_POSTS.length ? String(offset + 24) : null };
    },
    async getMedia(id) {
      return demoMedia(postFor(id));
    },
    async listComments(mediaId, { after } = {}) {
      const post = postFor(mediaId);
      const all = demoComments(post.n);
      const offset = Number(after) || 0;
      await sleep(latencyMs);
      if (flaky && post.n === 2 && offset === PAGE * 3 && !failedOnce.has(offset)) {
        failedOnce.add(offset);
        throw new ApiError('Error temporal simulado (demo)', { kind: 'transient' });
      }
      const items = [];
      const pendingReplies = [];
      for (const c of all.slice(offset, offset + PAGE)) {
        const { replies, ...top } = c;
        items.push(top);
        items.push(...replies.slice(0, INLINE_REPLIES));
        if (replies.length > INLINE_REPLIES) pendingReplies.push({ commentId: c.id, after: String(INLINE_REPLIES) });
      }
      return { items, pendingReplies, next: offset + PAGE < all.length ? String(offset + PAGE) : null };
    },
    async listReplies(commentId, { after } = {}) {
      const n = Number(commentId.match(/^d(\d+)_/)?.[1]);
      const parent = demoComments(n).find((c) => c.id === commentId);
      const offset = Number(after) || 0;
      const replies = parent ? parent.replies : [];
      return { items: replies.slice(offset, offset + PAGE), next: offset + PAGE < replies.length ? String(offset + PAGE) : null };
    },
  };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export function demoThumbSvg(n) {
  const p = DEMO_POSTS.find((x) => x.n === n);
  if (!p) return null;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="400" height="400">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${esc(p.colors[0])}"/><stop offset="1" stop-color="${esc(p.colors[1])}"/></linearGradient></defs>
<rect width="400" height="400" fill="url(#g)"/>
<circle cx="330" cy="70" r="90" fill="#fff" opacity=".12"/><circle cx="60" cy="350" r="120" fill="#000" opacity=".08"/>
<text x="200" y="235" font-size="150" text-anchor="middle">${p.emoji}</text>
<rect x="16" y="350" width="86" height="34" rx="17" fill="#1D1B26"/>
<text x="59" y="373" font-family="system-ui,sans-serif" font-weight="800" font-size="16" fill="#fff" text-anchor="middle">DEMO</text>
</svg>`;
}
