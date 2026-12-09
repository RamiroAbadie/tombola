import { normalizeWord } from './rules.js';

const MENTION_RE = /(^|[^\p{L}\p{N}_.@])@([A-Za-z0-9._]{1,30})/gu;
const HASHTAG_RE = /#([\p{L}\p{N}_]+)/gu;

/** Mentioned usernames in order of appearance (lowercase, duplicates kept). Emails are ignored. */
export function extractMentions(text) {
  const out = [];
  for (const m of String(text).matchAll(MENTION_RE)) {
    const name = m[2].replace(/^\.+|\.+$/g, '').toLowerCase();
    if (name) out.push(name);
  }
  return out;
}

export function extractHashtags(text) {
  return [...String(text).matchAll(HASHTAG_RE)].map((m) => normalizeWord(m[1]));
}

/**
 * Applies the rules to a list of comments.
 * comments: [{ id, parentId, username, text, ts }]
 * Returns participants (with tickets), per-comment exclusions and summary stats.
 */
export function evaluate(comments, rules, { ownerUsername = '' } = {}) {
  const owner = ownerUsername.toLowerCase();
  const excludedUsers = new Set(rules.excludedUsers);
  const sorted = [...comments].sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const users = new Map(); // username -> { validComments, mentionTickets, excluded: [] }
  const seenTexts = new Set();
  const usedMentions = new Map();
  let validCount = 0;
  let replies = 0;
  let withMentions = 0;

  const userState = (u) => {
    let s = users.get(u);
    if (!s) users.set(u, (s = { username: u, validComments: 0, mentionTickets: 0, excluded: [] }));
    return s;
  };

  for (const c of sorted) {
    const u = String(c.username).toLowerCase();
    const state = userState(u);
    const norm = normalizeWord(c.text);
    const mentions = extractMentions(c.text);
    if (c.parentId) replies++;
    if (mentions.length) withMentions++;

    const reject = (reason, detail) => state.excluded.push({ id: c.id, reason, detail, text: c.text.slice(0, 280), ts: c.ts });

    if (c.parentId && !rules.includeReplies) { reject('reply'); continue; }
    if (rules.excludeOwner && owner && u === owner) { reject('owner'); continue; }
    if (excludedUsers.has(u)) { reject('excluded_user'); continue; }
    if (rules.startAt && c.ts < rules.startAt) { reject('too_early'); continue; }
    if (rules.endAt && c.ts > rules.endAt) { reject('too_late'); continue; }
    const missingWord = rules.requiredWords.find((w) => !norm.includes(w));
    if (missingWord) { reject('missing_word', missingWord); continue; }
    const forbidden = rules.excludedWords.find((w) => norm.includes(w));
    if (forbidden) { reject('forbidden_word', forbidden); continue; }
    if (rules.requiredHashtags.length) {
      const tags = new Set(extractHashtags(c.text));
      const missingTag = rules.requiredHashtags.find((t) => !tags.has(t));
      if (missingTag) { reject('missing_hashtag', `#${missingTag}`); continue; }
    }
    if (rules.excludeDuplicates) {
      const key = `${u}\u0000${norm}`;
      if (seenTexts.has(key)) { reject('duplicate'); continue; }
      seenTexts.add(key);
    }

    let valid = rules.excludeSelfMentions ? mentions.filter((m) => m !== u) : mentions;
    if (rules.distinctMentions) valid = [...new Set(valid)];
    if (!rules.allowRepeatedMentions) {
      const used = usedMentions.get(u) || new Set();
      valid = valid.filter((m) => !used.has(m));
    }
    if (valid.length < rules.minMentions) { reject('not_enough_mentions', `${valid.length} de ${rules.minMentions}`); continue; }
    if (rules.entryMode === 'mention' && valid.length === 0) { reject('no_mentions'); continue; }
    if (!rules.allowRepeatedMentions) {
      const used = usedMentions.get(u) || new Set();
      valid.forEach((m) => used.add(m));
      usedMentions.set(u, used);
    }

    state.validComments++;
    state.mentionTickets += valid.length;
    validCount++;
  }

  const participants = [];
  const excludedParticipants = [];
  for (const s of users.values()) {
    if (s.validComments === 0) {
      excludedParticipants.push({ username: s.username, reasons: [...new Set(s.excluded.map((e) => e.reason))], comments: s.excluded });
      continue;
    }
    let tickets = rules.entryMode === 'user' ? 1 : rules.entryMode === 'comment' ? s.validComments : s.mentionTickets;
    if (rules.maxEntriesPerUser > 0) tickets = Math.min(tickets, rules.maxEntriesPerUser);
    participants.push({ username: s.username, tickets, validComments: s.validComments, excludedComments: s.excluded });
  }
  participants.sort((a, b) => (a.username < b.username ? -1 : 1));
  excludedParticipants.sort((a, b) => (a.username < b.username ? -1 : 1));

  return {
    participants,
    excludedParticipants,
    stats: {
      comments: comments.length,
      topLevelComments: comments.length - replies,
      replies,
      withMentions,
      uniqueUsers: users.size,
      validComments: validCount,
      excludedComments: comments.length - validCount,
      participants: participants.length,
      excludedParticipants: excludedParticipants.length,
      totalEntries: participants.reduce((n, p) => n + p.tickets, 0),
    },
  };
}
