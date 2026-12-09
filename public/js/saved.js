// Copies of draw results kept in this browser (localStorage), so a result stays
// visible even if the server loses its data (ephemeral hosting, restarts).
// Only what is needed to *show* a result is kept: never the participant list,
// the animation names, the comments or the full rules object.

const KEY = 'tb_saved_draws';
const MAX = 100;

function readAll() {
  try {
    const data = JSON.parse(localStorage.getItem(KEY) || 'null');
    return data && data.v === 1 && data.draws && typeof data.draws === 'object' ? data.draws : {};
  } catch {
    return {};
  }
}

function writeAll(draws) {
  const ids = Object.keys(draws).sort((a, b) => (draws[b].savedAt || 0) - (draws[a].savedAt || 0));
  for (const id of ids.slice(MAX)) delete draws[id];
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ v: 1, draws }));
      return true;
    } catch {
      // Storage full: drop the oldest copy and retry.
      const oldest = Object.keys(draws).sort((a, b) => (draws[a].savedAt || 0) - (draws[b].savedAt || 0))[0];
      if (!oldest) return false;
      delete draws[oldest];
    }
  }
  return false;
}

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : v ?? null);

/** The subset of GET /api/draws/:id kept on the device. */
export function compact(d, account) {
  return {
    id: d.id,
    mode: d.mode,
    isDemo: Boolean(d.isDemo),
    createdAt: d.createdAt,
    title: d.title || '',
    prize: d.prize || '',
    rulesSummary: d.rulesSummary || [],
    manualChecks: d.manualChecks || [],
    stats: {
      participants: d.stats?.participants ?? null,
      totalEntries: d.stats?.totalEntries ?? null,
      comments: d.stats?.comments ?? null,
      uniqueUsers: d.stats?.uniqueUsers ?? null,
    },
    winners: d.winners || [],
    alternates: d.alternates || [],
    original: d.original || null,
    disqualified: (d.disqualified || []).map((x) => ({ username: x.username, role: x.role, promoted: x.promoted ?? null, reason: str(x.reason, 200), at: x.at })),
    integrity: d.integrity || {},
    finalDrawsForMedia: d.finalDrawsForMedia ?? null,
    media: {
      id: d.media?.id ?? null,
      type: d.media?.type ?? null,
      permalink: d.media?.permalink ?? null,
      timestamp: d.media?.timestamp ?? null,
      caption: str(d.media?.caption, 300),
      thumbnail: d.media?.thumbnail ?? null,
    },
    account: account || null,
    savedAt: Date.now(),
  };
}

export function save(d, account) {
  if (!d?.id) return false;
  const draws = readAll();
  draws[d.id] = compact(d, account ?? draws[d.id]?.account);
  return writeAll(draws);
}

export const get = (id) => readAll()[id] || null;
export const has = (id) => Boolean(readAll()[id]);
export const count = () => Object.keys(readAll()).length;

/** All saved copies, most recent draw first. */
export const list = () => Object.values(readAll()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

export function remove(id) {
  const draws = readAll();
  delete draws[id];
  writeAll(draws);
}

export function clear() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}
