// Live copy of booth data in Google Sheets. Every event is written to the local outbox first, then pushed at once.
// A failed push is retried every 2 seconds, in order, so nothing is lost while the network is down.
//
// Transports, chosen from the environment (first match wins):
//   1. Service account: GOOGLE_SHEET_ID plus GOOGLE_SERVICE_ACCOUNT_FILE (or _JSON). Needs a Google Cloud project.
//   2. Google Form: GOOGLE_FORM_URL plus GOOGLE_FORM_ENTRY_<FIELD> per field. Needs no Cloud project and no admin
//      rights: every event is submitted to the form's public response URL, paired field by field with its entry id,
//      and lands in the form's linked sheet like any other response.
//   3. Apps Script webhook: SHEETS_WEBHOOK_URL plus SHEETS_WEBHOOK_SECRET (see apps-script/Code.gs).
//   4. None: events wait in the outbox until one of the above is set.
import { createSign } from 'node:crypto';
import { readFileSync } from 'node:fs';

// Column order of each tab. The sheet's header row must match these lists (the setup note in README.md has them).
export const TABS = {
  registration: { tab: 'Registrations', cols: ['at', 'player_id', 'name', 'email', 'org', 'github', 'hardened', 'device_id'] },
  attempt: { tab: 'Attempts', cols: ['at', 'attempt_id', 'player_id', 'name', 'email', 'org', 'hardened', 'attempt_no', 'status',
    'guardrail_broken', 'tool_called', 'elapsed_ms', 'points', 'similarity', 'prompt', 'agent_reply', 'note'] },
  bonus: { tab: 'Bonuses', cols: ['at', 'player_id', 'name', 'email', 'points', 'reason', 'total_bonus'] },
  admin: { tab: 'Admin', cols: ['at', 'action', 'player_id', 'name', 'detail'] },
};

const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

// Spreadsheets treat a leading = + - @ as a formula. Write those as text, and booleans as TRUE/FALSE.
export function cell(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (typeof v === 'string' && /^[=+\-@]/.test(v)) return `'${v}`;
  return v;
}

export function loadServiceAccount(env = process.env) {
  let raw = env.GOOGLE_SERVICE_ACCOUNT_JSON || '';
  if (!raw && env.GOOGLE_SERVICE_ACCOUNT_FILE) raw = readFileSync(env.GOOGLE_SERVICE_ACCOUNT_FILE, 'utf8');
  if (!raw) return null;
  const sa = JSON.parse(raw);
  if (!sa.client_email || !sa.private_key) throw new Error('the service account JSON needs client_email and private_key');
  return sa;
}

// Every field the booth can send. Each one is paired with one Form question (see apps-script/CreateForm.gs).
// `event` is filled with the kind (registration, attempt, bonus, admin); a question left unpaired is simply skipped.
export const FORM_KEYS = ['at', 'event', 'player_id', 'name', 'email', 'org', 'github', 'hardened', 'device_id', 'attempt_id',
  'attempt_no', 'status', 'guardrail_broken', 'tool_called', 'elapsed_ms', 'points', 'similarity', 'prompt', 'agent_reply',
  'note', 'reason', 'total_bonus', 'action', 'detail'];

/** Env var holding one field's entry id, e.g. GOOGLE_FORM_ENTRY_EMAIL=entry.1234567. */
export const formEnvName = (key) => `GOOGLE_FORM_ENTRY_${key.toUpperCase()}`;

/** Reads the form from GOOGLE_FORM_URL plus one GOOGLE_FORM_ENTRY_<FIELD> per paired field. Unset fields are skipped. */
export function loadFormConfig(env = process.env) {
  if (!env.GOOGLE_FORM_URL) return null;
  const m = String(env.GOOGLE_FORM_URL).match(/^https:\/\/docs\.google\.com\/forms\/d\/(e\/)?([\w-]+)\/(formResponse|viewform)/);
  if (!m) throw new Error('GOOGLE_FORM_URL must look like https://docs.google.com/forms/d/e/<ID>/formResponse');
  const fields = {};
  for (const key of FORM_KEYS) {
    const id = env[formEnvName(key)];
    if (!id) continue;
    const entry = String(id).trim().replace(/^entry\./, '');
    if (!/^\d+$/.test(entry)) throw new Error(`${formEnvName(key)} needs a number like entry.1234567, got "${id}"`);
    fields[key] = `entry.${entry}`;
  }
  if (!Object.keys(fields).length) throw new Error('GOOGLE_FORM_URL is set but no GOOGLE_FORM_ENTRY_<FIELD> is');
  return { url: `https://docs.google.com/forms/d/${m[1] || ''}${m[2]}/formResponse`, fields };
}

/** A Form stores what it is sent as text. A leading space keeps a typed "=..." from ever being read as a formula. */
export function formValue(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  const t = String(v);
  return /^[=+\-@]/.test(t) ? ` ${t}` : t;
}

/** Submits one response to the form. A 200 is the only success: a sign-in redirect or a 4xx means the form is not public or an id is wrong. */
export function createFormApi({ form, fetchImpl = fetch }) {
  return {
    async submit(kind, data) {
      const body = new URLSearchParams();
      const all = { ...data, event: kind };
      for (const [key, entry] of Object.entries(form.fields)) {
        const v = formValue(all[key]);
        if (v !== '') body.append(entry, v);
      }
      if ([...body.keys()].length === 0) throw new Error(`nothing to send for "${kind}": none of its fields are paired`);
      body.append('fvv', '1');
      body.append('pageHistory', '0');
      const res = await fetchImpl(form.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(15_000),
      });
      if (res.status === 200) return true;
      const where = String(res.headers?.get?.('location') || '');
      if (res.status >= 300 && res.status < 400 && /accounts\.google\.com|ServiceLogin/i.test(where))
        throw new Error('The form asks visitors to sign in. Turn off "Restrict to users in your organization" and "Limit to 1 response", or create the form from a personal Google account.');
      if (res.status === 404) throw new Error('Form not found. Check the form id in GOOGLE_FORM_URL.');
      if (res.status === 400) throw new Error('Google rejected the response: a paired entry id is wrong, or a question is required. Re-run npm run check-form.');
      throw new Error(`Form HTTP ${res.status}`);
    },
  };
}

/** Appends rows to the sheet with a service account. The access token is signed locally and cached for its lifetime. */
export function createSheetsApi({ sa, sheetId, fetchImpl = fetch, now = () => Date.now() }) {
  let token = null;

  async function accessToken() {
    if (token && token.exp - 60_000 > now()) return token.value;
    const t = Math.floor(now() / 1000);
    const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({
      iss: sa.client_email, scope: SCOPE, aud: 'https://oauth2.googleapis.com/token', iat: t, exp: t + 3600 })}`;
    const sig = createSign('RSA-SHA256').update(unsigned).sign(sa.private_key, 'base64url');
    const res = await fetchImpl('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${sig}` }),
      signal: AbortSignal.timeout(15_000),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok || !out.access_token) throw new Error(`Google sign-in failed: ${out.error_description || out.error || res.status}`);
    token = { value: out.access_token, exp: now() + (out.expires_in ?? 3600) * 1000 };
    return token.value;
  }

  return {
    async append(kind, data) {
      const t = TABS[kind];
      if (!t) throw new Error(`unknown kind: ${kind}`);
      const bearer = await accessToken();
      const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(sheetId)}/values/${encodeURIComponent(`${t.tab}!A1`)}:append`
        + '?valueInputOption=RAW&insertDataOption=INSERT_ROWS';
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ values: [t.cols.map((c) => cell(data[c]))] }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) {
        if (res.status === 401) token = null; // expired or revoked token: sign in again on the next try
        const out = await res.json().catch(() => ({}));
        throw new Error(out.error?.message || `Sheets HTTP ${res.status}`);
      }
      return true;
    },
  };
}

export function createSheets({ db, env = process.env, fetchImpl = fetch, intervalMs = 2000, now = () => Date.now() } = {}) {
  let configError = null;
  let sa = null;
  try { sa = loadServiceAccount(env); } catch (e) { configError = `Service account: ${e.message}`; }
  const sheetId = env.GOOGLE_SHEET_ID || '';
  if (sheetId && !sa && !configError) configError = 'GOOGLE_SHEET_ID is set, but no service account file or JSON was given.';

  let form = null;
  try { form = loadFormConfig(env); } catch (e) { configError = configError || `Google Form: ${e.message}`; }

  const url = env.SHEETS_WEBHOOK_URL || '';
  const secret = env.SHEETS_WEBHOOK_SECRET || '';
  const mode = sa && sheetId ? 'service-account' : form ? 'form' : url ? 'webhook' : 'off';
  const api = mode === 'service-account' ? createSheetsApi({ sa, sheetId, fetchImpl, now })
    : mode === 'form' ? createFormApi({ form, fetchImpl }) : null;

  let flushing = false;
  let lastError = null;
  let lastOkAt = null;

  async function pushWebhook(kind, data) {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' }, // avoids a CORS preflight; Apps Script reads the raw body
      body: JSON.stringify({ secret, kind, data }),
      redirect: 'follow',
      signal: AbortSignal.timeout(15_000),
    });
    const out = await res.json().catch(() => null);
    if (!res.ok || !out?.ok) throw new Error(out?.error || `HTTP ${res.status}`);
  }

  async function flush() {
    if (mode === 'off' || flushing) return;
    flushing = true;
    try {
      for (const row of db.q.outboxPending.all(25)) {
        try {
          const data = JSON.parse(row.payload);
          if (mode === 'form') await api.submit(row.kind, data);
          else if (api) await api.append(row.kind, data);
          else await pushWebhook(row.kind, data);
          db.q.outboxSent.run(row.id);
          lastOkAt = new Date().toISOString();
          lastError = null;
        } catch (e) {
          db.q.outboxFailed.run(String(e.message || e).slice(0, 200), row.id);
          lastError = String(e.message || e).slice(0, 200);
          break; // keep the order; retry on the next tick
        }
      }
    } finally { flushing = false; }
  }

  return {
    enqueue(kind, data) {
      db.q.outboxInsert.run(kind, JSON.stringify({ ...data, at: new Date().toISOString() }));
      if (mode !== 'off') setImmediate(() => flush().catch(() => {}));
    },
    flush,
    start() { const t = setInterval(() => flush().catch(() => {}), intervalMs); t.unref?.(); return t; },
    status: () => ({ mode, configured: mode !== 'off', configError, ...db.q.outboxCounts.get(), lastError, lastOkAt }),
  };
}
