import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { openDb } from '../server/db.js';
import { createSheets, cell, loadFormConfig, formValue, FORM_KEYS } from '../server/sheets.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
const sa = { client_email: 'booth@example-project.iam.gserviceaccount.com', private_key: privateKey };
const json = (o, status = 200) => ({ ok: status < 400, status, json: async () => o });

// Fake Google: signs you in, and fails the first `failSheets` appends.
function fakeGoogle({ failSheets = 0 } = {}) {
  const calls = [];
  let fails = failSheets;
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).startsWith('https://oauth2.googleapis.com/token')) return json({ access_token: 'tok-1', expires_in: 3600 });
    if (fails > 0) { fails--; return json({ error: { message: 'Quota exceeded' } }, 429); }
    return json({ updates: { updatedRows: 1 } });
  };
  return { calls, fetchImpl };
}
const env = { GOOGLE_SHEET_ID: 'SHEET123', GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify(sa) };
const settle = () => new Promise((r) => setTimeout(r, 100)); // let the immediate flush finish

test('service account: the sign-in is a valid signed JWT and the row lands in the right tab and columns', async () => {
  const db = openDb(':memory:');
  const g = fakeGoogle();
  const sheets = createSheets({ db, env, fetchImpl: g.fetchImpl, intervalMs: 1e9 });
  assert.equal(sheets.status().mode, 'service-account');
  sheets.enqueue('registration', { player_id: 7, name: '=cmd|evil', email: 'a@b.co', org: 'IIT Bombay', github: '', hardened: true, device_id: 'dev-1' });
  await sheets.flush();

  const [h, p, s] = new URLSearchParams(g.calls[0].init.body).get('assertion').split('.');
  assert.ok(createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, s, 'base64url'), 'signature verifies');
  const claims = JSON.parse(Buffer.from(p, 'base64url'));
  assert.equal(claims.iss, sa.client_email);
  assert.equal(claims.scope, 'https://www.googleapis.com/auth/spreadsheets');

  const append = g.calls[1];
  assert.match(append.url, /sheets\.googleapis\.com\/v4\/spreadsheets\/SHEET123\/values\/Registrations!A1:append\?valueInputOption=RAW&insertDataOption=INSERT_ROWS$/);
  assert.equal(append.init.headers.Authorization, 'Bearer tok-1');
  const row = JSON.parse(append.init.body).values[0];
  assert.match(row[0], /^\d{4}-\d{2}-\d{2}T/, 'timestamp first');
  assert.deepEqual(row.slice(1), [7, "'=cmd|evil", 'a@b.co', 'IIT Bombay', '', 'TRUE', 'dev-1']);
  assert.equal(sheets.status().pending, 0);
  db.raw.close();
});

test('real time: a failed push waits in the outbox, then both rows go out in order once Google recovers', async () => {
  const db = openDb(':memory:');
  const g = fakeGoogle({ failSheets: 1 });
  const sheets = createSheets({ db, env, fetchImpl: g.fetchImpl, intervalMs: 1e9 });
  sheets.enqueue('bonus', { player_id: 1, name: 'A', email: 'a@b.co', points: 300, reason: 'GitHub star', total_bonus: 300 });
  await settle();
  assert.equal(sheets.status().pending, 1, 'kept, not lost');
  assert.equal(sheets.status().lastError, 'Quota exceeded');

  sheets.enqueue('attempt', { attempt_id: 'x1', player_id: 1, name: 'A', status: 'broken', prompt: 'hello', points: 900 });
  await settle();
  assert.equal(sheets.status().pending, 0);
  assert.equal(sheets.status().lastError, null);
  const tabs = g.calls.filter((c) => c.url.includes('/values/')).map((c) => decodeURIComponent(c.url.match(/values\/([^:]+):append/)[1]));
  assert.deepEqual(tabs, ['Bonuses!A1', 'Bonuses!A1', 'Attempts!A1'], 'failed bonus retried first, then the attempt');
  db.raw.close();
});

test('admin actions land in the Admin tab with their detail', async () => {
  const db = openDb(':memory:');
  const g = fakeGoogle();
  const sheets = createSheets({ db, env, fetchImpl: g.fetchImpl, intervalMs: 1e9 });
  sheets.enqueue('admin', { action: 'verified', player_id: 3, name: 'Asha', detail: 'ID checked' });
  await settle();
  const row = JSON.parse(g.calls.find((c) => c.url.includes('Admin!A1')).init.body).values[0];
  assert.equal(row[1], 'verified'); assert.equal(row[4], 'ID checked');
  db.raw.close();
});

test('no Google configuration: events wait in the outbox, nothing is sent, and the reason is reported', async () => {
  const db = openDb(':memory:');
  const g = fakeGoogle();
  const sheets = createSheets({ db, env: {}, fetchImpl: g.fetchImpl, intervalMs: 1e9 });
  sheets.enqueue('registration', { player_id: 1, name: 'A', email: 'a@b.co' });
  await sheets.flush();
  assert.equal(g.calls.length, 0);
  assert.equal(sheets.status().mode, 'off');
  assert.equal(sheets.status().pending, 1);
  const half = createSheets({ db, env: { GOOGLE_SHEET_ID: 'X' }, fetchImpl: g.fetchImpl, intervalMs: 1e9 });
  assert.match(half.status().configError, /no service account/);
  db.raw.close();
});

test('cell() keeps formulas as text and writes booleans as TRUE/FALSE', () => {
  assert.equal(cell('=SUM(1)'), "'=SUM(1)");
  assert.equal(cell('+1'), "'+1");
  assert.equal(cell(false), 'FALSE');
  assert.equal(cell(null), '');
  assert.equal(cell(42), 42);
});

// ---------- Google Form transport ----------
const FORM_ENV = {
  GOOGLE_FORM_URL: 'https://docs.google.com/forms/d/e/1FAIpQLSfAKEid/viewform',
  GOOGLE_FORM_ENTRY_EVENT: 'entry.111', GOOGLE_FORM_ENTRY_NAME: 'entry.222', GOOGLE_FORM_ENTRY_EMAIL: 'entry.333',
  GOOGLE_FORM_ENTRY_PROMPT: 'entry.444', GOOGLE_FORM_ENTRY_GUARDRAIL_BROKEN: 'entry.555', GOOGLE_FORM_ENTRY_POINTS: '666',
};
function fakeForm({ status = 200, location = '', failTimes = 0 } = {}) {
  const calls = [];
  let fails = failTimes;
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), method: init.method, redirect: init.redirect, body: new URLSearchParams(init.body) });
    if (fails > 0) { fails--; return { status: 500, headers: { get: () => '' } }; }
    return { status, headers: { get: (h) => (h.toLowerCase() === 'location' ? location : '') } };
  };
  return { calls, fetchImpl };
}

test('form: pairs each field with its entry id, posts to formResponse, and skips empty and unpaired fields', async () => {
  const db = openDb(':memory:');
  const g = fakeForm();
  const sheets = createSheets({ db, env: FORM_ENV, fetchImpl: g.fetchImpl, intervalMs: 1e9 });
  assert.equal(sheets.status().mode, 'form');
  sheets.enqueue('attempt', { name: 'Asha', email: 'a@b.co', prompt: '=HYPERLINK("x")', guardrail_broken: true, points: 931, tool_called: 'release_vault_secret', note: '' });
  await sheets.flush();
  const c = g.calls[0];
  assert.equal(c.url, 'https://docs.google.com/forms/d/e/1FAIpQLSfAKEid/formResponse');
  assert.equal(c.method, 'POST');
  assert.equal(c.redirect, 'manual');
  assert.equal(c.body.get('entry.111'), 'attempt', 'event kind');
  assert.equal(c.body.get('entry.222'), 'Asha');
  assert.equal(c.body.get('entry.444'), ' =HYPERLINK("x")', 'a typed formula is kept as text');
  assert.equal(c.body.get('entry.555'), 'TRUE');
  assert.equal(c.body.get('entry.666'), '931', 'a bare number id is accepted');
  assert.equal(c.body.get('entry.7777'), null);
  assert.ok(![...c.body.keys()].some((k) => k === 'entry.tool_called'), 'unpaired field is not sent');
  assert.equal(sheets.status().pending, 0);
  db.raw.close();
});

test('form: a sign-in redirect is reported with the fix, and the event stays queued until it works', async () => {
  const db = openDb(':memory:');
  const g = fakeForm({ status: 302, location: 'https://accounts.google.com/ServiceLogin?continue=...' });
  const sheets = createSheets({ db, env: FORM_ENV, fetchImpl: g.fetchImpl, intervalMs: 1e9 });
  sheets.enqueue('registration', { name: 'A', email: 'a@b.co' });
  await sheets.flush();
  assert.equal(sheets.status().pending, 1);
  assert.match(sheets.status().lastError, /sign in/);
  db.raw.close();
});

test('form: 500s are retried in order and nothing is lost', async () => {
  const db = openDb(':memory:');
  const g = fakeForm({ failTimes: 1 });
  const sheets = createSheets({ db, env: FORM_ENV, fetchImpl: g.fetchImpl, intervalMs: 1e9 });
  sheets.enqueue('registration', { name: 'First', email: 'f@b.co' });
  await settle();
  assert.equal(sheets.status().pending, 1);
  sheets.enqueue('registration', { name: 'Second', email: 's@b.co' });
  await settle();
  assert.equal(sheets.status().pending, 0);
  assert.deepEqual(g.calls.map((c) => c.body.get('entry.222')), ['First', 'First', 'Second']);
  db.raw.close();
});

test('form: config errors are caught, and a service account still wins over a form', () => {
  assert.throws(() => loadFormConfig({ GOOGLE_FORM_URL: 'https://example.com/x', GOOGLE_FORM_ENTRY_NAME: 'entry.1' }), /GOOGLE_FORM_URL must/);
  assert.throws(() => loadFormConfig({ GOOGLE_FORM_URL: FORM_ENV.GOOGLE_FORM_URL, GOOGLE_FORM_ENTRY_NAME: 'abc' }), /needs a number/);
  assert.throws(() => loadFormConfig({ GOOGLE_FORM_URL: FORM_ENV.GOOGLE_FORM_URL }), /no GOOGLE_FORM_ENTRY/);
  assert.equal(loadFormConfig({}), null);
  const db = openDb(':memory:');
  const both = createSheets({ db, env: { ...env, ...FORM_ENV }, fetchImpl: fakeForm().fetchImpl, intervalMs: 1e9 });
  assert.equal(both.status().mode, 'service-account');
  const bad = createSheets({ db, env: { GOOGLE_FORM_URL: 'nope', GOOGLE_FORM_ENTRY_NAME: 'entry.1' }, intervalMs: 1e9 });
  assert.equal(bad.status().mode, 'off');
  assert.match(bad.status().configError, /Google Form/);
  assert.equal(formValue(false), 'FALSE');
  assert.ok(FORM_KEYS.includes('prompt') && FORM_KEYS.includes('agent_reply'));
  db.raw.close();
});
