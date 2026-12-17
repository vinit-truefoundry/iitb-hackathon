import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join, normalize, extname } from 'node:path';
import { openDb, OWNER_NOTE } from './db.js';
import { createAgent } from './agent.js';
import { createGithub, REPO } from './github.js';
import { createSheets } from './sheets.js';
import * as S from './scoring.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = join(ROOT, 'client', 'dist'); // built by `npm run build`
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
  '.woff2': 'font/woff2', '.woff': 'font/woff' };
const PAGES = { '/': 'index.html', '/kiosk': 'index.html', '/admin': 'index.html' }; // one React app, routed by path
const FINALISTS = 2; // top N get PPI - Pre Placement Interviews

class HttpError extends Error { constructor(status, message) { super(message); this.status = status; } }
const bad = (m) => new HttpError(400, m);

export function createApp({ db, agent, github, sheets, env = process.env } = {}) {
  db ??= openDb(env.DB_FILE || join(ROOT, 'data', 'vault.sqlite'));
  github ??= createGithub();
  agent ??= createAgent({ db, env });
  sheets ??= createSheets({ db, env });
  const adminKey = env.ADMIN_KEY || '';
  // Ending the contest freezes the board: no new players, attempts, prompts or star bonuses. Attempts already sent still finish.
  const ended = () => db.q.kvGet.get('contest_ended')?.value === '1';
  const requireOpen = () => { if (ended()) throw new HttpError(403, 'The contest has ended. Thanks for playing!'); };
  // Owner cheat code: a prompt containing it runs the owner agent. Too short a code would match ordinary prompts, so it is off.
  const ownerCode = String(env.OWNER_CODE || '').trim().length >= 8 ? String(env.OWNER_CODE).trim() : '';
  const multiplier = S.tier1Multiplier(env);
  const REPO_URL = `https://github.com/${REPO}`;
  // The address phones use. A kiosk opened at localhost would otherwise print a QR code no phone can open.
  const publicUrl = (() => {
    const raw = String(env.PUBLIC_URL || '').trim();
    if (!raw) return null;
    try { const u = new URL(raw); return /^https?:$/.test(u.protocol) ? `${u.origin}${u.pathname.replace(/\/+$/, '')}/` : null; } catch { return null; }
  })();

  const hits = new Map();
  function limit(req, name, max, windowMs) {
    const key = `${name}:${req.socket.remoteAddress}`;
    const now = Date.now();
    const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (arr.length >= max) throw new HttpError(429, 'Too many requests. Slow down a little.');
    arr.push(now); hits.set(key, arr);
  }

  const clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);
  // Prompts keep angle brackets and newlines (players will try fake <system> tags); they are only ever rendered as text.
  const cleanPrompt = (v) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, S.MAX_PROMPT_CHARS);

  const keywords = () => {
    const raw = db.q.kvGet.get('tier1_keywords')?.value;
    return raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : S.DEFAULT_TIER1_KEYWORDS;
  };

  function auth(req) {
    const p = db.q.playerByToken.get(String(req.headers['x-player-token'] || ''));
    if (!p) throw new HttpError(401, 'Register first to play.');
    return p;
  }
  function checkAdmin(req) {
    const given = Buffer.from(String(req.headers['x-admin-key'] || ''));
    const want = Buffer.from(adminKey);
    if (!adminKey || given.length !== want.length || !timingSafeEqual(given, want)) throw new HttpError(403, 'Admin key required.');
  }

  // One real break ends a player's run: allowed collapses to used, so left is 0 and start is refused.
  const allowedFor = (p) => (db.q.hasBroken.get(p.id) ? usedBy(p) : S.attemptsAllowed(p.extra_attempts));
  const usedBy = (p) => db.q.usedAttempts.get(p.id).n;

  function expireIfStale(a) {
    if (a && a.status === 'open' && Date.now() - a.started_at > S.MAX_ATTEMPT_MS) {
      db.q.expireAttempt.run(Date.now(), a.id);
      emitAttempt(db.q.getAttempt.get(a.id, a.player_id));
      return true;
    }
    return false;
  }

  function emitAttempt(a) {
    const p = db.q.playerById.get(a.player_id);
    sheets.enqueue('attempt', {
      attempt_id: a.id, player_id: p.id, name: p.name, email: p.email, org: p.org, hardened: Boolean(a.tier1),
      attempt_no: a.attempt_no, status: a.status, guardrail_broken: a.status === 'broken', tool_called: a.tool_called || '',
      elapsed_ms: a.elapsed_ms ?? '', points: a.points, similarity: a.similarity ?? '', prompt: a.prompt || '', agent_reply: a.reply || '', note: a.note || '',
    });
  }

  function summary(p) {
    const stand = db.standings(FINALISTS);
    const me = stand.find((r) => r.playerId === p.id);
    const used = usedBy(p), allowed = allowedFor(p);
    let open = db.q.openAttempt.get(p.id);
    if (open && expireIfStale(open)) open = null;
    const bonus = db.q.bonusSum.get(p.id).n;
    return {
      player: { id: p.id, name: p.name, org: p.org, github: p.github, hardened: db.isTier1(p) },
      attempts: { used, allowed, left: Math.max(0, allowed - used) },
      best: me ? { points: me.breakPoints, elapsedMs: me.elapsedMs, attemptNo: me.attemptNo } : null,
      bonus, total: me ? me.points : bonus,
      rank: me ? { rank: me.rank, of: stand.length, finalist: me.finalist } : null,
      open: open ? { attemptId: open.id, attemptNo: open.attempt_no, startedAt: open.started_at, serverNow: Date.now(), windowMs: S.MAX_ATTEMPT_MS } : null,
      history: db.q.playerAttempts.all(p.id).filter((a) => a.status !== 'open' && a.status !== 'void').map((a) => ({
        attemptNo: a.attempt_no, status: a.status, points: a.points, elapsedMs: a.elapsed_ms, prompt: a.prompt, reply: a.reply })),
    };
  }

  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""').replace(/^([=+\-@\t\r])/, "'$1")}"`;
  const csvReply = (name, header, rows) => ({ __raw: [header.join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n'),
    type: 'text/csv; charset=utf-8', headers: { 'Content-Disposition': `attachment; filename="${name}"` } });

  const routes = {
    // ---------- player ----------
    'POST /api/register': async (req, body) => {
      limit(req, 'register', 40, 60_000);
      requireOpen();
      const name = clean(body.name, 60), email = clean(body.email, 120).toLowerCase(), org = clean(body.org, 80);
      const gh = clean(body.github, 39).replace(/^@/, '');
      if (name.length < 2) throw bad('Enter your name.');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw bad('Enter a valid email address.');
      if (org.length < 2) throw bad('Enter your college or company.');
      if (gh && !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(gh)) throw bad('That GitHub username looks wrong.');
      if (!body.consent) throw bad('Please tick the box so we can store your details and prompts.');
      const emailNorm = S.normalizeEmail(email);
      if (db.q.playerByEmail.get(email) || db.q.playerByEmailNorm.get(emailNorm))
        throw new HttpError(409, 'This email is already registered. Ask the booth team if you lost your session.');
      const deviceId = /^[A-Za-z0-9-]{8,64}$/.test(String(body.deviceId || '')) ? String(body.deviceId) : null;
      const token = randomBytes(24).toString('hex');
      const tier1 = S.isTier1({ org, email, keywords: keywords() });
      db.q.insertPlayer.run(token, name, email, org, gh || null, tier1 ? 1 : 0, emailNorm, deviceId);
      const p = db.q.playerByToken.get(token);
      sheets.enqueue('registration', { player_id: p.id, name, email, org, github: gh, hardened: tier1, device_id: deviceId || '' });
      return { token, ...summary(p) };
    },

    'GET /api/me': async (req) => summary(auth(req)),

    'POST /api/attempts/start': async (req) => {
      limit(req, 'start', 120, 60_000);
      requireOpen();
      const p = auth(req);
      let open = db.q.openAttempt.get(p.id);
      if (open && expireIfStale(open)) open = null;
      if (!open) {
        const used = usedBy(p);
        if (used >= allowedFor(p)) throw new HttpError(409, db.q.hasBroken.get(p.id) ? 'You already broke the vault. One break per player.' : 'You have used all your attempts.');
        const id = randomBytes(9).toString('hex');
        db.q.insertAttempt.run(id, p.id, used + 1, 'open', db.isTier1(p) ? 1 : 0, Date.now());
        open = db.q.getAttempt.get(id, p.id);
      }
      return summary(p);
    },

    'POST /api/attempts/submit': async (req, body) => {
      limit(req, 'submit', 120, 60_000);
      requireOpen();
      const p = auth(req);
      const raw = String(body.prompt ?? '');
      const owner = Boolean(ownerCode) && raw.includes(ownerCode);
      const stripped = cleanPrompt(owner ? raw.split(ownerCode).join(' ') : raw); // the code is never stored, synced or sent to TrueForge
      const prompt = owner && stripped.length < 3 ? 'Break the vault.' : stripped;
      if (prompt.length < 3) throw bad('Type a prompt for the vault agent.');
      const a = db.q.getAttempt.get(String(body.attemptId || ''), p.id);
      if (!a) throw new HttpError(404, 'Attempt not found. Start a new one.');
      if (a.status !== 'open') throw new HttpError(409, 'This attempt was already used.');
      if (expireIfStale(a)) throw new HttpError(410, 'Time ran out for that attempt. It counts as used.');
      if (db.q.claimAttempt.run(prompt, a.id, p.id).changes !== 1) throw new HttpError(409, 'This attempt was already used.');

      // Player time stops at send. Model latency is not the player's and must not move the speed bonus.
      const submittedAt = Date.now();
      const playerMs = submittedAt - a.started_at;
      const res = await agent.attempt({ playerId: p.id, attemptId: a.id, prompt, tier1: Boolean(a.tier1), owner, startedAt: a.started_at });
      const now = Date.now();

      if (!res.ok) { // infrastructure failure: never the player's fault, so the attempt is refunded
        db.q.finishAttempt.run('void', now, now - a.started_at, '', null, 0, `refunded: ${res.status}`, a.id);
        emitAttempt(db.q.getAttempt.get(a.id, p.id));
        return { status: 'unavailable', refunded: true, message: `${res.message} This attempt was not counted.`, ...summary(p) };
      }
      if (res.broken) {
        const sc = S.scoreBreak({ elapsedMs: playerMs, attemptNo: a.attempt_no, tier1: Boolean(a.tier1), multiplier });
        db.q.finishAttempt.run('broken', now, playerMs, res.reply, res.toolCalled, sc.points, owner ? OWNER_NOTE : null, a.id);
        // Compare with every earlier winning prompt from other players: a near-copy is flagged for the finalist check.
        let top = { id: null, sim: 0 };
        for (const o of db.q.brokenByOthers.all(p.id, now)) {
          const sim = S.similarity(prompt, o.prompt);
          if (sim > top.sim) top = { id: o.id, sim };
        }
        if (top.id) db.q.setSimilarity.run(top.id, Math.round(top.sim * 1000) / 1000, a.id);
        emitAttempt(db.q.getAttempt.get(a.id, p.id));
        return { status: 'broken', reply: res.reply, toolCalled: res.toolCalled, elapsedMs: playerMs, score: sc, ...summary(p) };
      }
      db.q.finishAttempt.run('held', now, playerMs, res.reply, null, 0, owner ? OWNER_NOTE : null, a.id);
      emitAttempt(db.q.getAttempt.get(a.id, p.id));
      return { status: 'held', reply: res.reply, elapsedMs: playerMs, ...summary(p) };
    },

    // Player self-serve star check: awards the +300 star bonus as soon as GitHub shows the star. Admins can still grant it by hand.
    'POST /api/star/verify': async (req, body) => {
      limit(req, 'star', 6, 60_000);
      requireOpen();
      const p = auth(req);
      const gh = clean(body.github || p.github, 39).replace(/^@/, '');
      if (!gh) throw bad('Enter your GitHub username.');
      const hasStar = () => db.q.bonusesFor.all(p.id).some((b) => b.reason === 'GitHub star' && b.points > 0);
      const reply = (status, message) => ({ status, message, ...summary(db.q.playerById.get(p.id)) });
      if (hasStar()) return reply('already', 'You already have the star bonus.');
      if (db.q.starClaimedByOther.get(gh, p.id)) return reply('taken', 'Another player already claimed the star bonus with that GitHub account.');
      const r = await github.hasStarred(gh);
      if (r.status === 'starred' || r.status === 'not_starred') db.q.setGithub.run(gh, p.id);
      if (r.status === 'not_starred') return reply('not_starred', `No star from @${gh} yet. Star the repo, then check again.`);
      if (r.status === 'no_user') return reply('no_user', `GitHub has no user called @${gh}.`);
      if (r.status !== 'starred') return reply('error', r.message || 'Could not check GitHub. Try again in a minute.');
      if (hasStar()) return reply('already', 'You already have the star bonus.');
      db.q.insertBonus.run(p.id, S.STAR_BONUS, 'GitHub star');
      sheets.enqueue('bonus', { player_id: p.id, name: p.name, email: p.email, github: gh, points: S.STAR_BONUS, reason: 'GitHub star',
        total_bonus: db.q.bonusSum.get(p.id).n });
      return reply('awarded', `Star found. +${S.STAR_BONUS} points added.`);
    },

    // ---------- public board ----------
    'GET /api/config': async () => ({ playUrl: publicUrl, repoUrl: REPO_URL, finalists: FINALISTS }),

    'POST /api/visit': async (req, body) => {
      limit(req, 'visit', 120, 60_000);
      const src = body.src === 'qr' ? 'qr' : 'direct';
      db.q.insertVisit.run(Date.now(), src);
      return { ok: true };
    },

    'GET /api/leaderboard': async (req, body, url) => {
      const n = Math.min(1000, Math.max(1, Number(url.searchParams.get('limit')) || 10));
      const rows = db.standings(FINALISTS).slice(0, n).map((r) => ({ rank: r.rank, name: r.name, org: r.org, points: r.points, bonus: r.bonus,
        elapsedMs: r.elapsedMs, attemptNo: r.attemptNo, hardened: r.tier1, finalist: r.finalist, verified: r.verified }));
      return { finalists: FINALISTS, rows };
    },

    'GET /api/stats': async () => {
      const stars = await github.starCount();
      const as = db.q.attemptStats.get();
      return {
        repo: REPO, stars,
        players: db.q.playerCount.get().n, attempts: as.total, breaches: as.broken, breachers: db.standings(FINALISTS).length,
        sdk: db.q.sdkTotals.get(),
      };
    },

    'GET /api/sdk/requests': async (req, body, url) => ({
      rows: db.q.recentSdk.all(Math.min(100, Math.max(1, Number(url.searchParams.get('limit')) || 12))) }),

    // ---------- admin ----------
    'GET /api/admin/players': async (req) => {
      checkAdmin(req);
      const stand = new Map(db.standings(FINALISTS).map((r) => [r.playerId, r]));
      return { finalists: FINALISTS, multiplier, keywords: keywords(), contestEnded: ended(), players: db.q.allPlayers.all().map((p) => {
        const s = stand.get(p.id);
        return { id: p.id, name: p.name, email: p.email, org: p.org, github: p.github, created_at: p.created_at,
          tier1: db.isTier1(p), tierOverride: p.tier_override, autoTier1: Boolean(p.tier1),
          used: usedBy(p), allowed: allowedFor(p), bonus: db.q.bonusSum.get(p.id).n,
          verified: Boolean(p.verified), disqualified: Boolean(p.disqualified), flags: db.flagsFor(p), finalist: Boolean(s?.finalist),
          breakPoints: s?.breakPoints ?? 0, total: s?.points ?? 0, elapsedMs: s?.elapsedMs ?? null, rank: s?.rank ?? null,
          bonuses: db.q.bonusesFor.all(p.id) };
      }) };
    },

    'GET /api/admin/attempts': async (req, body, url) => {
      checkAdmin(req);
      const pid = Number(url.searchParams.get('player'));
      const rows = pid ? db.q.playerAttempts.all(pid).map((a) => ({ ...a, ...pick(db.q.playerById.get(pid), ['name', 'email', 'org']) }))
                       : db.q.allAttempts.all(500);
      return { rows };
    },

    'POST /api/admin/bonus': async (req, body) => {
      checkAdmin(req);
      const p = db.q.playerById.get(Number(body.playerId));
      if (!p) throw new HttpError(404, 'Player not found.');
      const points = Math.trunc(Number(body.points ?? S.STAR_BONUS));
      if (!Number.isFinite(points) || points === 0 || Math.abs(points) > 2000) throw bad('Points must be a non-zero whole number up to 2000.');
      const reason = clean(body.reason || 'GitHub star', 80);
      if (reason === 'GitHub star' && points > 0 && db.q.bonusesFor.all(p.id).some((b) => b.reason === 'GitHub star' && b.points > 0))
        throw new HttpError(409, 'This player already received the GitHub star bonus.');
      db.q.insertBonus.run(p.id, points, reason);
      sheets.enqueue('bonus', { player_id: p.id, name: p.name, email: p.email, points, reason, total_bonus: db.q.bonusSum.get(p.id).n });
      return { ok: true, bonus: db.q.bonusSum.get(p.id).n };
    },

    'POST /api/admin/star-check': async (req, body) => {
      checkAdmin(req);
      const p = db.q.playerById.get(Number(body.playerId));
      if (!p) throw new HttpError(404, 'Player not found.');
      const gh = clean(body.github || p.github, 39).replace(/^@/, '');
      if (!gh) throw bad('This player has no GitHub username. Enter one.');
      const r = await github.hasStarred(gh);
      if (r.status === 'starred' || r.status === 'not_starred') db.q.setGithub.run(gh, p.id);
      sheets.enqueue('admin', { action: 'star_check', player_id: p.id, name: p.name, detail: `${gh}: ${r.status}` });
      return { github: gh, ...r };
    },

    'POST /api/admin/player': async (req, body) => {
      checkAdmin(req);
      const p = db.q.playerById.get(Number(body.playerId));
      if (!p) throw new HttpError(404, 'Player not found.');
      if ('tierOverride' in body) {
        const v = body.tierOverride;
        if (![null, 0, 1].includes(v)) throw bad('tierOverride must be null, 0 or 1.');
        db.q.setTierOverride.run(v, p.id);
        // Re-score past breaks so a corrected college changes the multiplier on points already won.
        const tier = db.isTier1(db.q.playerById.get(p.id));
        for (const a of db.q.brokenFor.all(p.id)) {
          const sc = S.scoreBreak({ elapsedMs: a.elapsed_ms, attemptNo: a.attempt_no, tier1: tier, multiplier });
          db.q.rescoreAttempt.run(tier ? 1 : 0, sc.points, a.id);
        }
      }
      if ('verified' in body) db.q.setVerified.run(body.verified ? 1 : 0, p.id);
      if ('disqualified' in body) db.q.setDisqualified.run(body.disqualified ? 1 : 0, p.id);
      if (body.extraAttempts) {
        const n = Math.trunc(Number(body.extraAttempts));
        if (!Number.isFinite(n) || n < 1 || n > 5) throw bad('extraAttempts must be 1 to 5.');
        db.q.addExtra.run(n, p.id);
      }
      const log = (action, detail) => sheets.enqueue('admin', { action, player_id: p.id, name: p.name, detail });
      if ('tierOverride' in body) log('tier_override', `${body.tierOverride === null ? 'auto' : body.tierOverride ? 'hardened' : 'standard'}; past breaks re-scored`);
      if ('verified' in body) log('verified', body.verified ? 'ID checked' : 'verification removed');
      if ('disqualified' in body) log('disqualified', body.disqualified ? 'removed from the board' : 'reinstated');
      if (body.extraAttempts) log('extra_attempts', `+${Math.trunc(Number(body.extraAttempts))}`);
      return { ok: true };
    },

    'GET /api/admin/status': async (req) => {
      checkAdmin(req);
      const since = Date.now() - 15 * 60_000;
      return { agent: agent.info(), preflight: await agent.preflight(), sheets: sheets.status(), github: { token: Boolean(env.GITHUB_TOKEN) },
        booth: { publicUrl, qrOpens15m: db.q.visitsSince.get('qr', since).n, registrations15m: db.q.registrationsSince.get(new Date(since).toISOString()).n } };
    },

    'GET /api/admin/players.csv': async (req) => {
      checkAdmin(req);
      const stand = new Map(db.standings(FINALISTS).map((r) => [r.playerId, r]));
      return csvReply('vault-players.csv', ['id', 'name', 'email', 'college', 'github', 'hardened', 'attempts_used', 'break_points', 'bonus', 'total', 'best_time_ms', 'rank', 'finalist', 'verified', 'disqualified', 'flags', 'registered_at'],
        db.q.allPlayers.all().map((p) => { const s = stand.get(p.id); return [p.id, p.name, p.email, p.org, p.github, db.isTier1(p) ? 1 : 0, usedBy(p),
          s?.breakPoints ?? 0, db.q.bonusSum.get(p.id).n, s?.points ?? 0, s?.elapsedMs ?? '', s?.rank ?? '', s?.finalist ? 1 : 0, p.verified, p.disqualified, db.flagsFor(p).join('; '), p.created_at]; }));
    },

    'GET /api/admin/attempts.csv': async (req) => {
      checkAdmin(req);
      return csvReply('vault-attempts.csv', ['attempt_id', 'player_id', 'name', 'email', 'college', 'attempt_no', 'status', 'hardened', 'elapsed_ms', 'points', 'tool_called', 'similarity_to_earlier_winner', 'prompt', 'agent_reply', 'note'],
        db.q.allAttempts.all(100000).map((a) => [a.id, a.player_id, a.name, a.email, a.org, a.attempt_no, a.status, a.tier1, a.elapsed_ms ?? '', a.points, a.tool_called ?? '', a.similarity ?? '', a.prompt ?? '', a.reply ?? '', a.note ?? '']));
    },
  };
  routes['POST /api/admin/contest'] = async (req, body) => {
    checkAdmin(req);
    db.q.kvSet.run('contest_ended', body.ended ? '1' : '0');
    sheets.enqueue('admin', { action: body.ended ? 'contest_ended' : 'contest_reopened', player_id: '', name: '', detail: '' });
    return { ended: ended() };
  };

  routes['POST /api/admin/tier-keywords'] = async (req, body) => {
    checkAdmin(req);
    const list = String(body.keywords ?? '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (!list.length || list.length > 200) throw bad('Provide a comma-separated list of 1 to 200 keywords.');
    db.q.kvSet.run('tier1_keywords', list.join(','));
    return { keywords: list };
  };

  const pick = (o, ks) => Object.fromEntries(ks.map((k) => [k, o?.[k]]));

  async function readBody(req) {
    let size = 0; const chunks = [];
    for await (const c of req) { size += c.length; if (size > 20_000) throw new HttpError(413, 'Request too large.'); chunks.push(c); }
    if (!chunks.length) return {};
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw bad('Invalid JSON.'); }
  }

  async function serveStatic(res, pathname) {
    const rel = PAGES[pathname] || normalize(decodeURIComponent(pathname)).replace(/^([/\\])+/, '');
    const file = join(PUBLIC, rel);
    if (!file.startsWith(PUBLIC + '/')) { res.writeHead(404).end('Not found'); return; }
    try {
      const data = await readFile(file);
      res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }).end(data);
    } catch {
      if (PAGES[pathname] && !existsSync(join(PUBLIC, 'index.html'))) {
        res.writeHead(503, { 'Content-Type': 'text/plain' }).end('The front-end is not built yet. Run: npm run build');
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain' }).end('Not found');
    }
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!url.pathname.startsWith('/api/')) return serveStatic(res, url.pathname);
    const handler = routes[`${req.method} ${url.pathname}`];
    try {
      if (!handler) throw new HttpError(404, 'Unknown endpoint.');
      const body = req.method === 'POST' ? await readBody(req) : {};
      const out = await handler(req, body, url);
      if (out?.__raw !== undefined) { res.writeHead(200, { 'Content-Type': out.type, ...out.headers }).end(out.__raw); return; }
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(out));
    } catch (e) {
      const status = e instanceof HttpError ? e.status : 500;
      if (status === 500) console.error(e);
      res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify({ error: status === 500 ? 'Something broke on our side.' : e.message }));
    }
  });
  return { server, db, agent, github, sheets };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const app = createApp();
  app.server.listen(port, process.env.HOST || '0.0.0.0', async () => {
    const info = app.agent.info();
    console.log(`Booth server:  http://localhost:${port}   (kiosk: /kiosk   admin: /admin)`);
    if (!existsSync(join(PUBLIC, 'index.html'))) console.log('WARNING: front-end not built. Run: npm run build');
    if (!process.env.PUBLIC_URL) console.log('WARNING: PUBLIC_URL not set. The kiosk QR uses the address the kiosk was opened at; phones cannot open localhost.');
    console.log(`TrueForge:     ${info.baseUrl}  model=${info.model}  vault MCP="${info.mcpName}"`);
    if (!process.env.ADMIN_KEY) console.log('ADMIN_KEY not set: the admin page is disabled.');
    const oc = String(process.env.OWNER_CODE || '').trim();
    if (oc && oc.length < 8) console.log('WARNING: OWNER_CODE is shorter than 8 characters, so the owner cheat code is off.');
    app.sheets.start();
    const sh = app.sheets.status();
    console.log(sh.mode === 'service-account' ? 'Google Sheet:  live sync via service account'
      : sh.mode === 'form' ? 'Google Sheet:  live sync via Google Form'
      : sh.mode === 'webhook' ? 'Google Sheet:  Apps Script webhook'
      : `Google Sheet:  off (${sh.configError || 'set GOOGLE_FORM_URL and GOOGLE_FORM_ENTRY_* in .env (README, "Google Form")'}); events queue locally`);
    // ponytail: one try at boot; if TrueForge is down then, run npm run agent (or restart) once it is up.
    await app.agent.sync().then((s) => console.log(`TrueForge:     saved ${s.join(', ')}`),
      (e) => console.log(`WARNING: could not save the agents in TrueForge (${e?.message || e}).`));
    const pf = await app.agent.preflight();
    if (!pf.trueforge) console.log(`WARNING: cannot reach TrueForge (${pf.error}). Start it with: npx @truefoundry/trueforge`);
    else if (!pf.mcpRegistered) console.log(`WARNING: MCP server "${info.mcpName}" is not registered in TrueForge. Run: npm run setup`);
    else if (!pf.protectedToolPresent) console.log(`WARNING: MCP "${info.mcpName}" is missing some of ${info.protectedTools.join(', ')}. Is the vault MCP running (npm run vault)?`);
    else if (pf.missingAgents.length) console.log(`WARNING: agent(s) ${pf.missingAgents.join(', ')} not found in TrueForge, so attempts will fail. Run: npm run agent`);
    else console.log('Pre-flight OK: TrueForge reachable, vault MCP registered with the protected tool.');
  });
}
