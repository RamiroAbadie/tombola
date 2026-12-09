import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** Reads a .env file (KEY=VALUE per line) without overriding real env vars. */
function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || process.env[m[1]] !== undefined) continue;
    // Trailing spaces would silently break flags such as EPHEMERAL_STORAGE=1 or NODE_ENV=production.
    process.env[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2');
  }
}

function intEnv(env, name, fallback) {
  const n = Number.parseInt(env[name] ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/**
 * Resolves the 32-byte key used to encrypt Instagram tokens at rest.
 * In production it must come from TOKEN_ENCRYPTION_KEY; for local use a key
 * is generated once and kept inside the data directory.
 */
function resolveEncryptionKey(env, dataDir, required) {
  const raw = (env.TOKEN_ENCRYPTION_KEY || '').trim();
  if (raw) {
    // Hex (64 chars) or base64 / base64url, padded or not. Render's `generateValue`
    // produces a base64-encoded 256-bit value, which lands here.
    const isHex = /^[0-9a-f]{64}$/i.test(raw);
    if (!isHex && !/^[A-Za-z0-9+/_-]+={0,2}$/.test(raw)) throw new Error('TOKEN_ENCRYPTION_KEY debe tener 32 bytes (64 caracteres hex o base64).');
    const key = Buffer.from(raw, isHex ? 'hex' : 'base64');
    if (key.length !== 32) throw new Error('TOKEN_ENCRYPTION_KEY debe tener 32 bytes (64 caracteres hex o base64).');
    return key;
  }
  if (required) throw new Error('Falta TOKEN_ENCRYPTION_KEY: es obligatoria en producción cuando Instagram está habilitado.');
  if (dataDir === ':memory:') return crypto.randomBytes(32);
  const keyFile = path.join(dataDir, '.token-key');
  if (!fs.existsSync(keyFile)) {
    fs.writeFileSync(keyFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
    console.warn('[config] TOKEN_ENCRYPTION_KEY no definida: se generó una clave local en', keyFile);
  }
  return Buffer.from(fs.readFileSync(keyFile, 'utf8').trim(), 'hex');
}

export function loadConfig(overrides = {}) {
  if (!overrides.skipDotEnv) loadDotEnv(path.resolve('.env'));
  const env = { ...process.env, ...(overrides.env || {}) };
  const isProd = env.NODE_ENV === 'production';
  const port = intEnv(env, 'PORT', 3000);
  // On Render, RENDER_EXTERNAL_URL (e.g. https://tombola.onrender.com) is set automatically,
  // so the OAuth redirect URI works without configuring PUBLIC_BASE_URL.
  const baseUrl = (env.PUBLIC_BASE_URL || env.RENDER_EXTERNAL_URL || `http://localhost:${port}`).trim().replace(/\/+$/, '');
  const dataDir = overrides.dataDir || env.DATA_DIR || path.resolve('data');
  if (dataDir !== ':memory:') fs.mkdirSync(dataDir, { recursive: true });

  const igAppId = (env.INSTAGRAM_APP_ID || '').trim();
  const igAppSecret = (env.INSTAGRAM_APP_SECRET || '').trim();
  // With INSTAGRAM_CONFIG_ID the app uses "Instagram API with Unified login"
  // (facebook.com dialog + graph.facebook.com, Meta app ID/secret). Without it,
  // the classic "Instagram API with Instagram login" (Instagram app ID/secret).
  const igConfigId = (env.INSTAGRAM_CONFIG_ID || '').trim();
  const unified = Boolean(igConfigId);

  return {
    isProd,
    port,
    host: env.HOST || '0.0.0.0',
    baseUrl,
    secureCookies: baseUrl.startsWith('https://'),
    dataDir,
    dbFile: dataDir === ':memory:' ? ':memory:' : path.join(dataDir, 'tombola.db'),
    trustProxy: env.TRUST_PROXY === '1',
    // The data directory does not survive restarts (e.g. Render's free plan):
    // the UI warns, nudges users to save results and disables public links.
    ephemeralStorage: env.EPHEMERAL_STORAGE === '1' || env.EPHEMERAL_STORAGE === 'true',
    encryptionKey: resolveEncryptionKey(env, dataDir, isProd && Boolean(igAppId && igAppSecret)),
    instagram: {
      enabled: Boolean(igAppId && igAppSecret),
      appId: igAppId,
      appSecret: igAppSecret,
      login: unified ? 'unified' : 'instagram',
      configId: igConfigId,
      graphVersion: env.INSTAGRAM_GRAPH_VERSION || 'v27.0',
      redirectUri: `${baseUrl}/auth/instagram/callback`,
      // Unified login takes its permissions from the configuration (config_id), not from `scope`.
      scopes: unified ? ['instagram_basic', 'instagram_manage_comments'] : ['instagram_business_basic', 'instagram_business_manage_comments'],
    },
    retention: {
      commentsHours: intEnv(env, 'COMMENT_RETENTION_HOURS', 48),
      demoHours: intEnv(env, 'DEMO_RETENTION_HOURS', 24),
      sessionDays: intEnv(env, 'SESSION_DAYS', 30),
      drawDays: intEnv(env, 'DRAW_RETENTION_DAYS', 365),
    },
    contactEmail: env.CONTACT_EMAIL || '',
    operatorName: env.OPERATOR_NAME || '',
    ...overrides.extra,
  };
}
