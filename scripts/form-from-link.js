// Prints the .env lines for a form you made by hand, from its pre-filled link. Paste them into .env.
//
// In the form editor: make one short-answer (or paragraph) question per field you want, titled with the field's name
// (for example "name", "email", "prompt"). Then use the three-dot menu > Get pre-filled link, type the field's own name
// into each question (name into "name", email into "email"), press Get link, and run:
//
//     npm run form-fields -- "<the pre-filled link>"
import { FORM_KEYS, formEnvName } from '../server/sheets.js';

const link = process.argv[2];
if (!link) { console.error('Usage: npm run form-fields -- "<pre-filled link>"'); process.exit(1); }
let url;
try { url = new URL(link); } catch { console.error('That is not a link. Wrap it in double quotes.'); process.exit(1); }
const m = url.pathname.match(/^\/forms\/d\/(e\/)?([\w-]+)\/viewform$/);
if (!m) { console.error('Expected a link like https://docs.google.com/forms/d/e/<ID>/viewform?usp=pp_url&entry.123=name'); process.exit(1); }

const fields = {};
const unknown = [];
for (const [param, value] of url.searchParams) {
  if (!/^entry\.\d+$/.test(param)) continue;
  if (FORM_KEYS.includes(value)) fields[value] = param; else unknown.push(value);
}
if (!Object.keys(fields).length) {
  console.error('No question was filled with one of the field names. Type each field name into its own question before getting the link.');
  console.error(`Field names: ${FORM_KEYS.join(', ')}`);
  process.exit(1);
}
console.log(`# Paste into .env (${Object.keys(fields).length} paired fields)`);
console.log(`GOOGLE_FORM_URL=https://docs.google.com/forms/d/${m[1] || ''}${m[2]}/formResponse`);
for (const [key, entry] of Object.entries(fields)) console.log(`${formEnvName(key)}=${entry}`);
if (unknown.length) console.log(`Ignored (not a booth field name): ${unknown.join(', ')}`);
const missing = ['name', 'email', 'prompt'].filter((k) => !fields[k]);
if (missing.length) console.log(`Note: these useful fields are not paired, so they will not be recorded: ${missing.join(', ')}`);
