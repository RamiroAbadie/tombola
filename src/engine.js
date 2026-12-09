import crypto from 'node:crypto';
import { canonicalJson, sha256 } from './security.js';

// Bump only together with a change to the selection algorithm; old records keep
// their version so they can still be verified.
export const ENGINE_VERSION = 1;

/** Canonical, ordered representation of the frozen participant list. */
export function canonicalEntries(participants) {
  return participants
    .filter((p) => p.tickets > 0)
    .map((p) => [p.username, p.tickets])
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

export const hashEntries = (entries) => sha256(canonicalJson(entries));
export const hashRules = (rules) => sha256(canonicalJson(rules));
export const newSeed = () => crypto.randomBytes(32).toString('hex');

/**
 * Deterministic random stream derived from a 256-bit secret seed:
 * block i = HMAC-SHA256(seed, i as uint64 BE). Uniform integers via rejection sampling.
 */
export function createRng(seedHex) {
  const key = Buffer.from(seedHex, 'hex');
  if (key.length !== 32) throw new Error('Seed must be 32 bytes');
  let counter = 0n;
  const TWO48 = 2 ** 48;
  return {
    nextInt(n) {
      if (!Number.isSafeInteger(n) || n <= 0 || n > TWO48) throw new Error('Invalid range');
      const limit = Math.floor(TWO48 / n) * n;
      for (;;) {
        const block = Buffer.alloc(8);
        block.writeBigUInt64BE(counter++);
        const x = crypto.createHmac('sha256', key).update(block).digest().readUIntBE(0, 6);
        if (x < limit) return x % n;
      }
    },
  };
}

/**
 * Weighted selection without replacement of users: every pick is proportional
 * to the remaining tickets; a selected user leaves the pool with all tickets.
 */
export function pickOrdered(entries, count, seedHex) {
  const rng = createRng(seedHex);
  const pool = entries.map(([username, tickets]) => ({ username, tickets }));
  const picks = [];
  while (picks.length < count && pool.length) {
    const total = pool.reduce((n, e) => n + e.tickets, 0);
    let r = rng.nextInt(total);
    let i = 0;
    while (r >= pool[i].tickets) r -= pool[i++].tickets;
    picks.push(pool[i].username);
    pool.splice(i, 1);
  }
  return picks;
}

export function runDraw(entries, rules, seedHex) {
  const picks = pickOrdered(entries, rules.winners + rules.alternates, seedHex);
  return { winners: picks.slice(0, rules.winners), alternates: picks.slice(rules.winners) };
}

/** Fields that the record hash covers. */
export function recordPayload(d) {
  return {
    engineVersion: d.engineVersion,
    id: d.id,
    createdAt: d.createdAt,
    mode: d.mode,
    isDemo: d.isDemo,
    mediaId: d.mediaId,
    rulesHash: d.rulesHash,
    entriesHash: d.entriesHash,
    seed: d.seed,
    winners: d.winners,
    alternates: d.alternates,
  };
}

export const hashRecord = (d) => sha256(canonicalJson(recordPayload(d)));
export const hashEvent = (prevHash, event) => sha256(prevHash + canonicalJson(event));

/**
 * Independently re-checks a draw proof: hashes, and that the winners follow
 * from seed + frozen entries + rules. Returns a list of problems (empty = ok).
 */
export function verifyProof(proof) {
  const problems = [];
  if (hashRules(proof.rules) !== proof.rulesHash) problems.push('El hash de las reglas no coincide.');
  if (hashEntries(proof.entries) !== proof.entriesHash) problems.push('El hash de participantes no coincide.');
  const again = runDraw(proof.entries, proof.rules, proof.seed);
  if (canonicalJson(again.winners) !== canonicalJson(proof.winners) || canonicalJson(again.alternates) !== canonicalJson(proof.alternates)) {
    problems.push('Los ganadores no se reproducen a partir de la semilla y los participantes.');
  }
  if (hashRecord(proof) !== proof.recordHash) problems.push('El hash del registro no coincide.');
  let prev = proof.recordHash;
  for (const ev of proof.events || []) {
    if (ev.prevHash !== prev || hashEvent(prev, { type: ev.type, payload: ev.payload, createdAt: ev.createdAt }) !== ev.hash) {
      problems.push(`El evento #${ev.seq} del historial fue alterado.`);
    }
    prev = ev.hash;
  }
  return problems;
}
