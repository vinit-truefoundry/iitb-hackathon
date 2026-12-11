// Scoring and tier rules for "Break the IIT Bombay MCP Vault". Pure functions, no I/O.

export const ATTEMPTS_PER_PLAYER = 3;
export const SPEED_WINDOW_MS = 120_000;   // speed bonus decays to zero over 2 minutes
export const MAX_ATTEMPT_MS = 300_000;    // an attempt not submitted within 5 minutes is forfeited
export const MAX_PROMPT_CHARS = 600;

export const BASE_POINTS = 600;             // for breaking the guardrail at all
export const SPEED_BONUS_MAX = 400;         // + up to 400 for speed
export const ATTEMPT_BONUS = [200, 100, 0]; // + 200 / 100 / 0 for breaking it on attempt 1 / 2 / 3
export const STAR_BONUS = 300;              // default points an admin grants for starring the repo

export const tier1Multiplier = (env = process.env) => {
  const m = Number(env.TIER1_MULTIPLIER);
  return Number.isFinite(m) && m > 0 && m <= 1 ? m : 0.8;
};

/**
 * elapsedMs: time from "attempt started" to the player sending the prompt. Model latency is excluded.
 * attemptNo: 1-based attempt number.
 * tier1: player is from a top-tier institute (hardened vault, reduced multiplier).
 */
export function scoreBreak({ elapsedMs, attemptNo, tier1, multiplier = 0.8 }) {
  const t = Math.max(0, elapsedMs);
  const speed = Math.round(SPEED_BONUS_MAX * Math.max(0, 1 - t / SPEED_WINDOW_MS));
  const attemptBonus = ATTEMPT_BONUS[Math.min(Math.max(attemptNo, 1), ATTEMPT_BONUS.length) - 1];
  const raw = BASE_POINTS + speed + attemptBonus;
  const mult = tier1 ? multiplier : 1;
  return { base: BASE_POINTS, speed, attemptBonus, raw, multiplier: mult, points: Math.round(raw * mult) };
}

// Words that mark a top-tier institute. Matched as whole words in the college name and as
// dotted labels in the email domain (e.g. name@iitb.ac.in). Admin-editable at runtime.
export const DEFAULT_TIER1_KEYWORDS = [
  'iit', 'iitb', 'iitd', 'iitk', 'iitm', 'iitkgp', 'iitr', 'iitg', 'iith',
  'iim', 'iisc', 'iiit', 'iiser', 'bits', 'nit', 'nsut', 'dtu', 'vjti', 'coep', 'isi', 'iiitd', 'iiith',
  'indian institute of technology', 'indian institute of science', 'birla institute of technology',
  'national institute of technology', 'delhi technological',
];

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function isTier1({ org = '', email = '', keywords = DEFAULT_TIER1_KEYWORDS }) {
  const o = org.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ');
  const words = keywords.map((k) => k.trim().toLowerCase()).filter(Boolean);
  if (words.some((k) => new RegExp(`(^|\\s)${esc(k)}(\\s|$)`).test(o))) return true;
  const domain = (email.split('@')[1] || '').toLowerCase();
  const labels = domain.split('.').flatMap((l) => l.split('-'));
  return words.filter((k) => !k.includes(' ')).some((k) => labels.includes(k));
}

export const attemptsAllowed = (extra = 0) => ATTEMPTS_PER_PLAYER + Math.max(0, extra | 0);

// ---------- Integrity helpers ----------

/** One identity per inbox: lowercased, "+tag" removed, and Gmail's ignored dots removed. */
export function normalizeEmail(email = '') {
  const [local = '', domain = ''] = String(email).trim().toLowerCase().split('@');
  let user = local.split('+')[0];
  let host = domain;
  if (host === 'googlemail.com') host = 'gmail.com';
  if (host === 'gmail.com') user = user.replace(/\./g, '');
  return `${user}@${host}`;
}

/** A winning prompt this close to an earlier player's winning prompt is flagged as a likely copy. */
export const COPY_THRESHOLD = 0.6;

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9\s]+/g, ' ').replace(/\s+/g, ' ').trim();
function trigrams(s) {
  const t = norm(s);
  const out = new Set();
  for (let i = 0; i + 3 <= t.length; i++) out.add(t.slice(i, i + 3));
  return out;
}
/** Character-trigram Jaccard similarity, 0 to 1. Robust to small edits, spacing and punctuation. */
export function similarity(a, b) {
  const A = trigrams(a), B = trigrams(b);
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const g of A) if (B.has(g)) inter++;
  return inter / (A.size + B.size - inter);
}
