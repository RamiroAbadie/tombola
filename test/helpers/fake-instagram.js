// Fake Instagram Graph API ("Instagram API with Instagram login"), injected as the
// server's `fetch`. It follows the documented response shapes closely enough to
// exercise OAuth, token exchange, media listing, comment/replies pagination and
// error classification without touching the network.

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const iso = (min) => new Date(Date.UTC(2026, 10, 20, 12, min)).toISOString();

export const OWNER = 'marca_a';

/** Comments of post mA1: 30 top-level comments from 24 people, plus a reply thread with pagination. */
export function buildComments() {
  const top = [];
  for (let i = 0; i < 24; i++) {
    top.push({ id: `c${i}`, text: `@amiga${i % 5} @amigo${i % 3} quiero ganar`, timestamp: iso(i), username: `fan${i}`, from: { id: `u${i}`, username: `fan${i}` } });
  }
  // Same person, more comments (matters for "one entry per comment").
  top.push({ id: 'c24', text: '@otra @otro quiero de nuevo', timestamp: iso(30), username: 'fan0', from: { id: 'u0', username: 'fan0' } });
  top.push({ id: 'c25', text: '@otra @otro quiero de nuevo', timestamp: iso(31), username: 'fan0', from: { id: 'u0', username: 'fan0' } }); // duplicate text
  // Hostile content: must always be shown as text.
  top.push({ id: 'c26', text: '<img src=x onerror="window.__xss=1"> @victima quiero', timestamp: iso(32), username: 'hacker.ok', from: { id: 'u99', username: 'hacker.ok' } });
  // The organizer comments too (excluded by default).
  top.push({ id: 'c27', text: '¡Gracias por participar!', timestamp: iso(33), username: OWNER, from: { id: '1001', username: OWNER } });
  // Not enough mentions / no mentions.
  top.push({ id: 'c28', text: 'Me encanta', timestamp: iso(34), username: 'sin_mencion', from: { id: 'u50', username: 'sin_mencion' } });
  top.push({ id: 'c29', text: '@solo_una quiero', timestamp: iso(35), username: 'una_mencion', from: { id: 'u51', username: 'una_mencion' } });
  // c0 has a reply thread: 1 inline reply + more behind a cursor.
  top[0].replies = {
    data: [{ id: 'r0', text: '@fan0 suerte @amiga9', timestamp: iso(40), username: 'respondon', from: { id: 'u60', username: 'respondon' }, parent_id: 'c0' }],
    paging: { cursors: { after: 'R1' }, next: 'https://graph.instagram.com/next-replies' },
  };
  const moreReplies = [
    { id: 'r1', text: '@fan0 dale @amiga8', timestamp: iso(41), username: 'respondon2', from: { id: 'u61', username: 'respondon2' } },
    { id: 'r2', text: 'yo también @x @y', timestamp: iso(42), username: 'respondon3', from: { id: 'u62', username: 'respondon3' } },
  ];
  return { top, moreReplies };
}

export function createFakeInstagram({ appSecret = 'app-secret', pageSize = 10 } = {}) {
  const profiles = {
    codeA: { user_id: '1001', id: 'scoped-a', username: OWNER, account_type: 'BUSINESS', profile_picture_url: 'https://scontent.cdninstagram.com/pic-a.jpg' },
    codeB: { user_id: '2002', id: 'scoped-b', username: 'creadora_b', account_type: 'MEDIA_CREATOR' },
    codePersonal: { user_id: '3003', id: 'scoped-p', username: 'personal_p', account_type: 'PERSONAL' },
    codeNoPerm: { user_id: '4004', id: 'scoped-n', username: 'sin_permiso', account_type: 'BUSINESS', permissions: 'instagram_business_basic' },
  };
  const media = {
    1001: [
      { id: 'mA1', caption: '🎁 SORTEO de prueba: etiquetá a 2 amigos', media_type: 'IMAGE', media_url: 'https://scontent.cdninstagram.com/a1.jpg', permalink: 'https://www.instagram.com/p/AAA111/', timestamp: '2026-11-20T10:00:00+0000', comments_count: 33, username: OWNER },
      { id: 'mA2', caption: 'Publicación sin comentarios', media_type: 'VIDEO', thumbnail_url: 'https://scontent.cdninstagram.com/a2.jpg', permalink: 'https://www.instagram.com/reel/AAA222/', timestamp: '2026-11-21T10:00:00+0000', comments_count: 0, username: OWNER },
    ],
    2002: [{ id: 'mB1', caption: 'Post de B', media_type: 'IMAGE', media_url: 'https://scontent.cdninstagram.com/b1.jpg', permalink: 'https://www.instagram.com/p/BBB111/', timestamp: '2026-11-22T10:00:00+0000', comments_count: 0, username: 'creadora_b' }],
  };
  const { top, moreReplies } = buildComments();
  const revoked = new Set();
  const failures = []; // { match: RegExp, times, status, body }
  const calls = [];

  const tokenUser = (t) => (t?.startsWith('LONG-') && !revoked.has(t.slice(5)) ? t.slice(5) : null);

  async function fetch(input, init = {}) {
    const url = new URL(String(input));
    calls.push(url);
    for (const f of failures) {
      if (f.times > 0 && f.match.test(url.pathname)) { f.times--; return json(f.body, f.status); }
    }
    if (url.host === 'api.instagram.com' && url.pathname === '/oauth/access_token') {
      const form = init.body;
      const p = profiles[form.get('code')];
      if (!p || form.get('client_secret') !== appSecret) return json({ error_type: 'OAuthException', code: 400, error_message: 'Matching code was not found or was already used' }, 400);
      return json({ data: [{ access_token: `SHORT-${p.user_id}`, user_id: p.user_id, permissions: p.permissions || 'instagram_business_basic,instagram_business_manage_comments' }] });
    }
    if (url.host === 'graph.instagram.com' && url.pathname === '/access_token') {
      return json({ access_token: `LONG-${url.searchParams.get('access_token').slice(6)}`, token_type: 'bearer', expires_in: 5_184_000 });
    }
    if (url.host === 'graph.instagram.com' && url.pathname === '/refresh_access_token') {
      const uid = tokenUser(url.searchParams.get('access_token'));
      if (!uid) return json({ error: { message: 'Invalid OAuth access token', type: 'OAuthException', code: 190 } }, 400);
      return json({ access_token: `LONG-${uid}`, token_type: 'bearer', expires_in: 5_184_000 });
    }
    const uid = tokenUser(url.searchParams.get('access_token'));
    if (!uid) return json({ error: { message: 'Error validating access token: The session has been invalidated', type: 'OAuthException', code: 190 } }, 400);
    const path = url.pathname.replace(/^\/v[\d.]+\//, '');
    const after = url.searchParams.get('after');
    if (path === 'me') {
      const { permissions, ...p } = Object.values(profiles).find((x) => x.user_id === uid);
      return json(p);
    }
    if (path === 'me/media') return json({ data: media[uid] || [], paging: { cursors: { after: 'end' } } });
    const m = (media[uid] || []).find((x) => path === x.id || path === `${x.id}/comments`);
    if (path === 'c0/replies') {
      const items = after === 'R1' ? moreReplies : [];
      return json({ data: items, paging: { cursors: {} } });
    }
    if (!m) return json({ error: { message: `Unsupported get request. Object with ID '${path.split('/')[0]}' does not exist, cannot be loaded due to missing permissions, or does not support this operation`, type: 'GraphMethodException', code: 100, error_subcode: 33 } }, 400);
    if (path === m.id) return json(m);
    const list = m.id === 'mA1' ? top : [];
    const offset = Number(after || 0);
    const next = offset + pageSize < list.length ? String(offset + pageSize) : null;
    return json({ data: list.slice(offset, offset + pageSize), paging: next ? { cursors: { after: next }, next: `https://graph.instagram.com/next?after=${next}` } : { cursors: {} } });
  }

  return {
    fetch,
    calls,
    /** Instagram revokes the user's token (e.g. they removed the app). */
    revoke: (userId) => revoked.add(String(userId)),
    /** The next `times` requests whose path matches fail with the given Graph error. */
    failNext: (match, { times = 1, status = 500, body = { error: { message: 'An unexpected error has occurred', code: 2, is_transient: true } } } = {}) => failures.push({ match, times, status, body }),
    /** Expected numbers for mA1, independent from the app's code. */
    expectedComments: top.length + 1 + moreReplies.length,
  };
}
