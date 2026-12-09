// Configuration: .env loading, defaults, local key file and validation.
// node --test runs every file in its own process, so chdir/env changes stay here.
import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig } from '../src/config.js';
import { CLEAN_ENV } from './helpers/server.js';

const KEYS = ['TOMBOLA_TEST_A', 'TOMBOLA_TEST_B', 'TOMBOLA_TEST_C', 'TOMBOLA_TEST_D', 'TOMBOLA_TEST_F', 'CONTACT_EMAIL'];
let dir;
let cwd;
before(() => {
  cwd = process.cwd();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tombola-config-'));
  process.chdir(dir);
});
after(() => { process.chdir(cwd); for (const k of KEYS) delete process.env[k]; });

describe('archivo .env', () => {
  test('lee KEY=VALUE, quita comillas y no pisa variables reales', () => {
    fs.writeFileSync(path.join(dir, '.env'), [
      '# comentario', 'TOMBOLA_TEST_A=uno', 'TOMBOLA_TEST_B="dos dos"', "TOMBOLA_TEST_C='tres'", '  TOMBOLA_TEST_D = cuatro  ',
      'minusculas=ignorado', 'CONTACT_EMAIL=archivo@example.com', 'TOMBOLA_TEST_F="con espacios"   ', '',
    ].join('\r\n'));
    process.env.CONTACT_EMAIL = 'real@example.com';
    const c = loadConfig({ dataDir: ':memory:', env: CLEAN_ENV });
    assert.equal(process.env.TOMBOLA_TEST_A, 'uno');
    assert.equal(process.env.TOMBOLA_TEST_B, 'dos dos');
    assert.equal(process.env.TOMBOLA_TEST_C, 'tres');
    assert.equal(process.env.TOMBOLA_TEST_D, 'cuatro', 'sin espacios finales (EPHEMERAL_STORAGE=1␠ debe seguir valiendo 1)');
    assert.equal(process.env.TOMBOLA_TEST_F, 'con espacios', 'comillas aunque haya espacios después');
    assert.equal(process.env.minusculas, undefined);
    assert.equal(c.contactEmail, 'real@example.com', 'la variable real tiene prioridad');
  });

  test('skipDotEnv no lee el archivo', () => {
    fs.writeFileSync(path.join(dir, '.env'), 'TOMBOLA_TEST_E=x\n');
    loadConfig({ skipDotEnv: true, dataDir: ':memory:', env: CLEAN_ENV });
    assert.equal(process.env.TOMBOLA_TEST_E, undefined);
  });
});

describe('valores', () => {
  const cfg = (env = {}, extra = {}) => loadConfig({ skipDotEnv: true, dataDir: ':memory:', env: { ...CLEAN_ENV, ...env }, ...extra });

  test('valores por defecto', () => {
    const c = cfg();
    assert.equal(c.port, 3000);
    assert.equal(c.host, '0.0.0.0');
    assert.equal(c.isProd, false);
    assert.equal(c.secureCookies, false);
    assert.equal(c.trustProxy, false);
    assert.equal(c.ephemeralStorage, false);
    assert.equal(c.instagram.enabled, false);
    assert.equal(c.instagram.graphVersion, 'v27.0');
    assert.deepEqual(c.retention, { commentsHours: 48, demoHours: 24, sessionDays: 30, drawDays: 365 });
  });

  test('enteros: valores inválidos, cero o negativos usan el valor por defecto', () => {
    for (const v of ['abc', '0', '-5', '']) assert.equal(cfg({ PORT: v }).port, 3000, v);
    assert.equal(cfg({ PORT: '8080' }).port, 8080);
    assert.equal(cfg({ PORT: '8080' }).baseUrl, 'http://localhost:8080');
    assert.equal(cfg({ COMMENT_RETENTION_HOURS: '1' }).retention.commentsHours, 1);
  });

  test('EPHEMERAL_STORAGE acepta 1 y true; TRUST_PROXY solo 1', () => {
    assert.equal(cfg({ EPHEMERAL_STORAGE: 'true' }).ephemeralStorage, true);
    assert.equal(cfg({ EPHEMERAL_STORAGE: '1' }).ephemeralStorage, true);
    assert.equal(cfg({ EPHEMERAL_STORAGE: 'yes' }).ephemeralStorage, false);
    assert.equal(cfg({ TRUST_PROXY: '1' }).trustProxy, true);
    assert.equal(cfg({ TRUST_PROXY: 'true' }).trustProxy, false);
  });

  test('Instagram solo se habilita con app id y secreto; se recortan espacios', () => {
    assert.equal(cfg({ INSTAGRAM_APP_ID: 'x' }).instagram.enabled, false);
    const c = cfg({ INSTAGRAM_APP_ID: ' x ', INSTAGRAM_APP_SECRET: ' y\n', PUBLIC_BASE_URL: 'https://a.example///' });
    assert.equal(c.instagram.enabled, true);
    assert.equal(c.instagram.appId, 'x');
    assert.equal(c.instagram.appSecret, 'y');
    assert.equal(c.instagram.redirectUri, 'https://a.example/auth/instagram/callback');
    assert.equal(c.secureCookies, true);
  });

  test('en producción sin Instagram la clave no es obligatoria', () => {
    assert.doesNotThrow(() => cfg({ NODE_ENV: 'production' }));
  });

  test('extra permite sobreescribir valores en tests', () => {
    assert.equal(cfg({}, { extra: { port: 1234 } }).port, 1234);
  });
});

describe('clave local de cifrado (sin TOKEN_ENCRYPTION_KEY, fuera de producción)', () => {
  test('se genera una vez con permisos 0600 y se reutiliza', () => {
    const dataDir = path.join(dir, 'data');
    const a = loadConfig({ skipDotEnv: true, dataDir, env: CLEAN_ENV });
    const keyFile = path.join(dataDir, '.token-key');
    assert.ok(fs.existsSync(keyFile));
    assert.equal(fs.statSync(keyFile).mode & 0o777, 0o600);
    assert.equal(a.encryptionKey.length, 32);
    assert.equal(a.dbFile, path.join(dataDir, 'tombola.db'));
    const b = loadConfig({ skipDotEnv: true, dataDir, env: CLEAN_ENV });
    assert.ok(a.encryptionKey.equals(b.encryptionKey), 'misma clave tras reiniciar');
  });

  test('con :memory: la clave es aleatoria y no se escribe nada', () => {
    const a = loadConfig({ skipDotEnv: true, dataDir: ':memory:', env: CLEAN_ENV });
    const b = loadConfig({ skipDotEnv: true, dataDir: ':memory:', env: CLEAN_ENV });
    assert.ok(!a.encryptionKey.equals(b.encryptionKey));
    assert.equal(a.dbFile, ':memory:');
  });
});
