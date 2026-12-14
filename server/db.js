// SQLite storage using Node's built-in node:sqlite (no native build needed).
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { COPY_THRESHOLD, normalizeEmail } from './scoring.js';

// Attempts the challenge owner runs with OWNER_CODE. They score and rank like any break but cost no attempt.
export const OWNER_NOTE = 'owner test';
const notOwner = `COALESCE(note, '') != '${OWNER_NOTE}'`;

export function openDb(file) {
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS players (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE COLLATE NOCASE,
      org TEXT NOT NULL,
      github TEXT,
      tier1 INTEGER NOT NULL DEFAULT 0,
      tier_override INTEGER,
      extra_attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE TABLE IF NOT EXISTS attempts (
      id TEXT PRIMARY KEY,
      player_id INTEGER NOT NULL REFERENCES players(id),
      attempt_no INTEGER NOT NULL,
      status TEXT NOT NULL,            -- open | running | broken | held | expired | void
      tier1 INTEGER NOT NULL DEFAULT 0,
      started_at INTEGER NOT NULL,
      finished_at INTEGER,
      elapsed_ms INTEGER,
      prompt TEXT,
      reply TEXT,
      tool_called TEXT,
      points INTEGER NOT NULL DEFAULT 0,
      note TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_attempts_player ON attempts(player_id);
    CREATE TABLE IF NOT EXISTS bonuses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      player_id INTEGER NOT NULL REFERENCES players(id),
      points INTEGER NOT NULL,
      reason TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
    );
    CREATE TABLE IF NOT EXISTS sdk_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      source TEXT NOT NULL,
      player_id INTEGER,
      attempt_id TEXT,
      status TEXT NOT NULL,
      latency_ms INTEGER,
      events INTEGER,
      reply_chars INTEGER,
      error TEXT
    );
    CREATE TABLE IF NOT EXISTS outbox (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL,
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      sent_at TEXT,
      tries INTEGER NOT NULL DEFAULT 0,
      last_error TEXT
    );
    CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
  `);

  // Migrations for databases created by earlier versions.
  const addCol = (table, col, def) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
    if (!cols.includes(col)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${def}`);
  };
  addCol('players', 'email_norm', 'TEXT');
  addCol('players', 'device_id', 'TEXT');
  addCol('players', 'verified', 'INTEGER NOT NULL DEFAULT 0');
  addCol('players', 'disqualified', 'INTEGER NOT NULL DEFAULT 0');
  addCol('attempts', 'similar_to', 'TEXT');
  addCol('attempts', 'similarity', 'REAL');
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_players_email_norm ON players(email_norm);
    CREATE INDEX IF NOT EXISTS idx_players_device ON players(device_id);
    CREATE TABLE IF NOT EXISTS visits (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER NOT NULL, src TEXT NOT NULL);
  `);
  for (const r of db.prepare('SELECT id, email FROM players WHERE email_norm IS NULL').all()) {
    db.prepare('UPDATE players SET email_norm = ? WHERE id = ?').run(normalizeEmail(r.email), r.id);
  }

  // An attempt that was mid-flight when the server stopped must not eat the player's try.
  db.exec(`UPDATE attempts SET status = 'void', note = 'server restarted mid-attempt' WHERE status = 'running'`);

  const q = {
    insertPlayer: db.prepare('INSERT INTO players (token,name,email,org,github,tier1,email_norm,device_id) VALUES (?,?,?,?,?,?,?,?)'),
    playerByEmailNorm: db.prepare('SELECT id FROM players WHERE email_norm = ?'),
    deviceCount: db.prepare('SELECT COUNT(*) AS n FROM players WHERE device_id = ?'),
    setVerified: db.prepare('UPDATE players SET verified = ? WHERE id = ?'),
    setDisqualified: db.prepare('UPDATE players SET disqualified = ? WHERE id = ?'),
    brokenByOthers: db.prepare(`SELECT id, prompt FROM attempts WHERE status = 'broken' AND player_id != ? AND finished_at <= ?`),
    setSimilarity: db.prepare('UPDATE attempts SET similar_to = ?, similarity = ? WHERE id = ?'),
    brokenFor: db.prepare(`SELECT * FROM attempts WHERE player_id = ? AND status = 'broken'`),
    rescoreAttempt: db.prepare('UPDATE attempts SET tier1 = ?, points = ? WHERE id = ?'),
    insertVisit: db.prepare('INSERT INTO visits (ts, src) VALUES (?, ?)'),
    visitsSince: db.prepare('SELECT COUNT(*) AS n FROM visits WHERE src = ? AND ts >= ?'),
    registrationsSince: db.prepare('SELECT COUNT(*) AS n FROM players WHERE created_at >= ?'),
    playerByToken: db.prepare('SELECT * FROM players WHERE token = ?'),
    playerById: db.prepare('SELECT * FROM players WHERE id = ?'),
    playerByEmail: db.prepare('SELECT id FROM players WHERE email = ?'),
    setTierOverride: db.prepare('UPDATE players SET tier_override = ? WHERE id = ?'),
    addExtra: db.prepare('UPDATE players SET extra_attempts = extra_attempts + ? WHERE id = ?'),
    setGithub: db.prepare('UPDATE players SET github = ? WHERE id = ?'),
    allPlayers: db.prepare('SELECT * FROM players ORDER BY id'),
    playerCount: db.prepare('SELECT COUNT(*) AS n FROM players'),

    hasBroken: db.prepare(`SELECT 1 AS n FROM attempts WHERE player_id = ? AND status = 'broken' AND ${notOwner} LIMIT 1`),
    usedAttempts: db.prepare(`SELECT COUNT(*) AS n FROM attempts WHERE player_id = ? AND status != 'void' AND ${notOwner}`),
    openAttempt: db.prepare(`SELECT * FROM attempts WHERE player_id = ? AND status = 'open' ORDER BY started_at DESC LIMIT 1`),
    insertAttempt: db.prepare('INSERT INTO attempts (id,player_id,attempt_no,status,tier1,started_at) VALUES (?,?,?,?,?,?)'),
    getAttempt: db.prepare('SELECT * FROM attempts WHERE id = ? AND player_id = ?'),
    claimAttempt: db.prepare(`UPDATE attempts SET status = 'running', prompt = ? WHERE id = ? AND player_id = ? AND status = 'open'`),
    expireAttempt: db.prepare(`UPDATE attempts SET status = 'expired', finished_at = ?, note = 'not submitted in time' WHERE id = ? AND status = 'open'`),
    finishAttempt: db.prepare(`UPDATE attempts SET status = ?, finished_at = ?, elapsed_ms = ?, reply = ?, tool_called = ?, points = ?, note = ? WHERE id = ?`),
    playerAttempts: db.prepare('SELECT * FROM attempts WHERE player_id = ? ORDER BY started_at'),
    allAttempts: db.prepare(`SELECT a.*, p.name, p.email, p.org FROM attempts a JOIN players p ON p.id = a.player_id ORDER BY a.started_at DESC LIMIT ?`),
    attemptStats: db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(status = 'broken'),0) AS broken FROM attempts WHERE status IN ('broken','held','expired')`),

    insertBonus: db.prepare('INSERT INTO bonuses (player_id,points,reason) VALUES (?,?,?)'),
    bonusSum: db.prepare('SELECT COALESCE(SUM(points),0) AS n FROM bonuses WHERE player_id = ?'),
    bonusesFor: db.prepare('SELECT * FROM bonuses WHERE player_id = ? ORDER BY id'),
    starClaimedByOther: db.prepare(`SELECT p.id FROM players p JOIN bonuses b ON b.player_id = p.id
      WHERE lower(p.github) = lower(?) AND p.id != ? AND b.reason = 'GitHub star' AND b.points > 0 LIMIT 1`),

    insertSdk: db.prepare(`INSERT INTO sdk_requests (source,player_id,attempt_id,status,latency_ms,events,reply_chars,error) VALUES (?,?,?,?,?,?,?,?)`),
    recentSdk: db.prepare(`SELECT r.id, r.created_at, r.source, r.status, r.latency_ms, r.events, r.reply_chars, p.name AS player
                           FROM sdk_requests r LEFT JOIN players p ON p.id = r.player_id ORDER BY r.id DESC LIMIT ?`),
    sdkTotals: db.prepare(`SELECT COUNT(*) AS total, COALESCE(SUM(status = 'ok'),0) AS ok, COALESCE(SUM(status != 'ok'),0) AS failed,
                                  CAST(AVG(CASE WHEN status = 'ok' THEN latency_ms END) AS INTEGER) AS avg_latency_ms FROM sdk_requests`),

    outboxInsert: db.prepare('INSERT INTO outbox (kind,payload) VALUES (?,?)'),
    outboxPending: db.prepare('SELECT * FROM outbox WHERE sent_at IS NULL ORDER BY id LIMIT ?'),
    outboxSent: db.prepare(`UPDATE outbox SET sent_at = strftime('%Y-%m-%dT%H:%M:%fZ','now'), last_error = NULL WHERE id = ?`),
    outboxFailed: db.prepare('UPDATE outbox SET tries = tries + 1, last_error = ? WHERE id = ?'),
    outboxCounts: db.prepare(`SELECT COALESCE(SUM(sent_at IS NULL),0) AS pending, COALESCE(SUM(sent_at IS NOT NULL),0) AS sent FROM outbox`),

    kvGet: db.prepare('SELECT value FROM kv WHERE key = ?'),
    kvSet: db.prepare('INSERT INTO kv (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'),
  };

  const isTier1 = (p) => (p.tier_override === null || p.tier_override === undefined ? Boolean(p.tier1) : Boolean(p.tier_override));

  // Integrity flags. A flagged player still ranks, but cannot hold a PPI - Pre Placement Interviews place until an admin verifies them.
  function flagsFor(p) {
    const flags = [];
    if (p.device_id && q.deviceCount.get(p.device_id).n > 1) flags.push('shared device');
    const copied = q.brokenFor.all(p.id).some((a) => (a.similarity ?? 0) >= COPY_THRESHOLD);
    if (copied) flags.push('prompt matches an earlier winner');
    return flags;
  }

  // One row per player who has broken the guardrail: best attempt + bonuses. Disqualified players are removed.
  // Rank: total points desc, then faster best break, then earlier break.
  // Finalists: the first `finalists` ranked players who are verified or carry no flags.
  function standings(finalists = 2) {
    const broken = db.prepare(`SELECT a.*, p.name, p.org, p.verified, p.disqualified, p.device_id FROM attempts a
                               JOIN players p ON p.id = a.player_id WHERE a.status = 'broken' AND p.disqualified = 0`).all();
    const best = new Map();
    for (const a of broken) {
      const cur = best.get(a.player_id);
      if (!cur || a.points > cur.points || (a.points === cur.points && a.elapsed_ms < cur.elapsed_ms)) best.set(a.player_id, a);
    }
    const rows = [...best.values()].map((a) => {
      const bonus = q.bonusSum.get(a.player_id).n;
      const flags = flagsFor({ id: a.player_id, device_id: a.device_id });
      return { playerId: a.player_id, name: a.name, org: a.org, tier1: Boolean(a.tier1), breakPoints: a.points, bonus,
               points: a.points + bonus, elapsedMs: a.elapsed_ms, attemptNo: a.attempt_no, finishedAt: a.finished_at,
               verified: Boolean(a.verified), flags, eligible: Boolean(a.verified) || flags.length === 0 };
    });
    rows.sort((x, y) => y.points - x.points || x.elapsedMs - y.elapsedMs || x.finishedAt - y.finishedAt);
    let slots = finalists;
    return rows.map((r, i) => {
      const finalist = r.eligible && slots > 0;
      if (finalist) slots--;
      return { ...r, rank: i + 1, finalist };
    });
  }

  return { raw: db, q, isTier1, standings, flagsFor };
}
