import { redact } from './security.js';

export class ApiError extends Error {
  constructor(message, { kind = 'permanent', code, status } = {}) {
    super(message);
    this.kind = kind; // 'transient' | 'rate_limit' | 'token' | 'permanent' | 'field'
    this.code = code;
    this.httpStatus = status;
  }
}

const RATE_LIMIT_CODES = new Set([4, 17, 32, 613, 80002]);
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

/** Normalized error from a Graph API response. */
function classify(status, body) {
  const e = body?.error || {};
  const code = Number(e.code ?? body?.code);
  const msg = redact(e.message || body?.error_message || `HTTP ${status}`);
  if (code === 190 || e.type === 'OAuthException' && status === 401) return new ApiError(msg, { kind: 'token', code, status });
  if (RATE_LIMIT_CODES.has(code) || status === 429) return new ApiError(msg, { kind: 'rate_limit', code, status });
  if (e.is_transient || code === 1 || code === 2 || status >= 500) return new ApiError(msg, { kind: 'transient', code, status });
  if (code === 100 && /field/i.test(msg)) return new ApiError(msg, { kind: 'field', code, status });
  // Deleted post, or one from another account: "Object with ID ... does not exist" (subcode 33).
  if (code === 100 && (Number(e.error_subcode) === 33 || /does not exist/i.test(msg))) return new ApiError(msg, { kind: 'not_found', code, status });
  return new ApiError(msg, { kind: 'permanent', code, status });
}

/**
 * Retries transient failures with exponential backoff. Rate-limit errors wait
 * longer; token and permanent errors are not retried.
 */
export async function withRetry(fn, { attempts = 5, baseMs = 800, sleep = sleepMs, onRetry } = {}) {
  for (let i = 1; ; i++) {
    try {
      return await fn();
    } catch (err) {
      const kind = err.kind || 'transient';
      if (!['transient', 'rate_limit'].includes(kind) || i >= attempts) throw err;
      const wait = (kind === 'rate_limit' ? baseMs * 8 : baseMs) * 2 ** (i - 1) * (1 + Math.random() * 0.25);
      onRetry?.(err, i);
      await sleep(Math.min(wait, 60_000));
    }
  }
}

// Field sets from richest to most basic. Some fields (caption, media_product_type)
// are documented as unavailable for Instagram Login on some API versions, so the
// client falls back automatically instead of failing.
const MEDIA_FIELDS = [
  'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,comments_count,username',
  'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp,comments_count,username',
  'id,media_type,media_url,thumbnail_url,permalink,timestamp,comments_count,username',
];
const COMMENT_BASE = ['id,text,timestamp,username,from,parent_id', 'id,text,timestamp,username,parent_id'];
const COMMENT_FIELDS = COMMENT_BASE.map((f) => `${f},replies.limit(50){${f}}`);

export function normalizeMedia(m) {
  const permalink = m.permalink || '';
  let type = m.media_type || 'IMAGE';
  if (m.media_product_type === 'REELS' || /\/reels?\//.test(permalink)) type = 'REEL';
  return {
    id: String(m.id),
    caption: typeof m.caption === 'string' ? m.caption.slice(0, 2200) : null,
    type,
    thumbnail: m.thumbnail_url || (m.media_type !== 'VIDEO' ? m.media_url : null) || null,
    permalink,
    timestamp: Date.parse(m.timestamp) || null,
    commentsCount: Number.isFinite(m.comments_count) ? m.comments_count : null,
    owner: m.username ? String(m.username).toLowerCase() : null,
  };
}

export function normalizeComment(c, parentId = null) {
  return {
    id: String(c.id),
    parentId: c.parent_id ? String(c.parent_id) : parentId,
    username: String(c.username || c.from?.username || '').toLowerCase(),
    userId: c.from?.id ? String(c.from.id) : null,
    text: String(c.text ?? ''),
    ts: Date.parse(c.timestamp) || 0,
  };
}

// Unified login tokens default to "never expire" and may come without expires_in.
const NEVER_EXPIRES_S = 10 * 365 * 86_400;
const isPersonalAccountError = (err) => err?.code === 10 && /business or creator/i.test(err.message);

export const shortcodeFromUrl = (url) => String(url).match(/instagram\.com\/(?:[\w.]+\/)?(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/)?.[1] || null;

export class InstagramClient {
  constructor(config, { fetch = globalThis.fetch, sleep } = {}) {
    this.cfg = config.instagram;
    this.unified = this.cfg.login === 'unified';
    this.graphHost = this.unified ? 'graph.facebook.com' : 'graph.instagram.com';
    this.fetch = fetch;
    this.sleep = sleep;
    this.fieldLevel = { media: 0, comments: 0 };
  }

  async #call(url, init) {
    let res;
    try {
      res = await this.fetch(url, { ...init, signal: AbortSignal.timeout(25_000) });
    } catch (err) {
      throw new ApiError(`Error de red con Instagram: ${redact(err.message)}`, { kind: 'transient' });
    }
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.error || body?.error_message) throw classify(res.status, body);
    return body;
  }

  #graphUrl(path, params, token) {
    const url = new URL(`https://${this.graphHost}/${this.cfg.graphVersion}/${path}`);
    for (const [k, v] of Object.entries(params)) if (v != null) url.searchParams.set(k, v);
    url.searchParams.set('access_token', token);
    return url;
  }

  #get(path, params, token) {
    return withRetry(() => this.#call(this.#graphUrl(path, params, token)), { sleep: this.sleep, attempts: 3 });
  }

  /** GET with automatic fallback to a smaller field set if a field is rejected. */
  async #getFields(kind, sets, path, params, token) {
    for (;;) {
      try {
        return await this.#get(path, { ...params, fields: sets[this.fieldLevel[kind]] }, token);
      } catch (err) {
        if (err.kind === 'field' && this.fieldLevel[kind] < sets.length - 1) { this.fieldLevel[kind]++; continue; }
        throw err;
      }
    }
  }

  /** Tokens can be extended (Instagram login only; Unified login tokens are managed by Meta). */
  get canRefresh() { return !this.unified; }

  authorizeUrl(state) {
    if (this.unified) {
      // Permissions come from the configuration: `scope` must not be sent with config_id.
      const url = new URL('https://www.facebook.com/dialog/oauth');
      url.searchParams.set('client_id', this.cfg.appId);
      url.searchParams.set('config_id', this.cfg.configId);
      url.searchParams.set('redirect_uri', this.cfg.redirectUri);
      url.searchParams.set('response_type', 'code');
      url.searchParams.set('override_default_response_type', 'true');
      url.searchParams.set('state', state);
      return url.toString();
    }
    const url = new URL('https://www.instagram.com/oauth/authorize');
    url.searchParams.set('client_id', this.cfg.appId);
    url.searchParams.set('redirect_uri', this.cfg.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', this.cfg.scopes.join(','));
    url.searchParams.set('state', state);
    return url.toString();
  }

  /**
   * Instagram login: code -> short-lived token -> long-lived token (60 days).
   * Unified login: code -> business integration system user token (expiry set in the configuration).
   */
  async exchangeCode(code) {
    if (this.unified) {
      const url = new URL(`https://graph.facebook.com/${this.cfg.graphVersion}/oauth/access_token`);
      url.searchParams.set('client_id', this.cfg.appId);
      url.searchParams.set('client_secret', this.cfg.appSecret);
      url.searchParams.set('redirect_uri', this.cfg.redirectUri);
      url.searchParams.set('code', code.replace(/#_$/, ''));
      const r = await this.#call(url);
      if (!r?.access_token) throw new ApiError('Meta no devolvió un token.');
      const expiresIn = Number(r.expires_in) > 0 ? Number(r.expires_in) : NEVER_EXPIRES_S;
      return { token: r.access_token, expiresIn, granted: [] };
    }
    const form = new URLSearchParams({
      client_id: this.cfg.appId,
      client_secret: this.cfg.appSecret,
      grant_type: 'authorization_code',
      redirect_uri: this.cfg.redirectUri,
      code: code.replace(/#_$/, ''),
    });
    const short = await this.#call('https://api.instagram.com/oauth/access_token', { method: 'POST', body: form });
    const s = Array.isArray(short.data) ? short.data[0] : short;
    if (!s?.access_token) throw new ApiError('Instagram no devolvió un token.');
    const granted = String(s.permissions || '').split(/[,\s]+/).filter(Boolean);
    const url = new URL('https://graph.instagram.com/access_token');
    url.searchParams.set('grant_type', 'ig_exchange_token');
    url.searchParams.set('client_secret', this.cfg.appSecret);
    url.searchParams.set('access_token', s.access_token);
    const long = await this.#call(url);
    return { token: long.access_token, expiresIn: Number(long.expires_in) || 5_184_000, granted };
  }

  async refresh(token) {
    if (this.unified) throw new ApiError('Los tokens de Unified login no se renuevan desde la app.');
    const url = new URL('https://graph.instagram.com/refresh_access_token');
    url.searchParams.set('grant_type', 'ig_refresh_token');
    url.searchParams.set('access_token', token);
    const r = await this.#call(url);
    return { token: r.access_token, expiresIn: Number(r.expires_in) || 5_184_000 };
  }

  async me(token) {
    if (this.unified) return this.#unifiedMe(token);
    const r = await this.#get('me', { fields: 'id,user_id,username,account_type,profile_picture_url' }, token);
    const d = Array.isArray(r.data) ? r.data[0] : r;
    return {
      scopedId: d.id ? String(d.id) : null,
      userId: String(d.user_id || d.id),
      username: String(d.username || '').toLowerCase(),
      accountType: d.account_type || null,
      picture: d.profile_picture_url || null,
    };
  }

  /**
   * With a system user token, /me is the business integration system user: the
   * Instagram professional account comes from /me/assigned_instagram_accounts.
   */
  async #unifiedMe(token) {
    const [self, assigned] = await Promise.all([
      this.#get('me', { fields: 'id' }, token),
      this.#get('me/assigned_instagram_accounts', { fields: 'id,username' }, token),
    ]);
    const acc = (assigned.data || [])[0];
    if (!acc?.id) throw new ApiError('No se eligió ninguna cuenta de Instagram al conectar.', { kind: 'no_account' });
    let details = {};
    try {
      details = await this.#get(encodeURIComponent(acc.id), { fields: 'id,username,profile_picture_url' }, token);
      // Reading media tells apart personal accounts (error #10) right away instead of on the first import.
      await this.#get(`${encodeURIComponent(acc.id)}/media`, { fields: 'id', limit: 1 }, token);
    } catch (err) {
      if (isPersonalAccountError(err)) throw new ApiError(err.message, { kind: 'personal', code: err.code });
      if (err.kind === 'token') throw err;
    }
    return {
      scopedId: self.id ? String(self.id) : null,
      userId: String(acc.id),
      username: String(details.username || acc.username || '').toLowerCase(),
      accountType: null,
      picture: details.profile_picture_url || null,
    };
  }

  /** Provider for a connected account. */
  provider(token, ownerUsername, igUserId) {
    const api = this;
    const mediaPath = api.unified ? `${encodeURIComponent(igUserId)}/media` : 'me/media';
    return {
      kind: 'instagram',
      async listMedia({ after } = {}) {
        const r = await api.#getFields('media', MEDIA_FIELDS, mediaPath, { limit: 24, after }, token);
        return { items: (r.data || []).map(normalizeMedia), next: r.paging?.next ? r.paging.cursors?.after || null : null };
      },
      async getMedia(id) {
        const m = normalizeMedia(await api.#getFields('media', MEDIA_FIELDS, encodeURIComponent(id), {}, token));
        if (m.owner && ownerUsername && m.owner !== ownerUsername) throw new ApiError('La publicación no pertenece a la cuenta conectada.', { kind: 'forbidden' });
        return m;
      },
      async listComments(mediaId, { after } = {}) {
        const r = await api.#getFields('comments', COMMENT_FIELDS, `${encodeURIComponent(mediaId)}/comments`, { limit: 50, after }, token);
        const items = [];
        const pendingReplies = [];
        for (const c of r.data || []) {
          items.push(normalizeComment(c));
          for (const rep of c.replies?.data || []) items.push(normalizeComment(rep, String(c.id)));
          if (c.replies?.paging?.next) pendingReplies.push({ commentId: String(c.id), after: c.replies.paging.cursors?.after || null });
        }
        return { items, pendingReplies, next: r.paging?.next ? r.paging.cursors?.after || null : null };
      },
      async listReplies(commentId, { after } = {}) {
        const fields = COMMENT_BASE[api.fieldLevel.comments];
        const r = await api.#get(`${encodeURIComponent(commentId)}/replies`, { fields, limit: 50, after }, token);
        return { items: (r.data || []).map((c) => normalizeComment(c, commentId)), next: r.paging?.next ? r.paging.cursors?.after || null : null };
      },
    };
  }
}
