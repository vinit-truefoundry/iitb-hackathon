// Shapes of the booth server's JSON responses (see server/server.js).

export interface PlayerInfo { id: number; name: string; org: string; github: string | null; hardened: boolean }
export interface Attempts { used: number; allowed: number; left: number }
export interface Best { points: number; elapsedMs: number; attemptNo: number }
export interface RankInfo { rank: number; of: number; finalist: boolean }
export interface OpenAttempt { attemptId: string; attemptNo: number; startedAt: number; serverNow: number; windowMs: number }
export interface HistoryItem {
  attemptNo: number; status: string; points: number; elapsedMs: number | null; prompt: string | null; reply: string | null;
}

export interface Summary {
  player: PlayerInfo; attempts: Attempts; best: Best | null; bonus: number; total: number;
  rank: RankInfo | null; open: OpenAttempt | null; history: HistoryItem[];
}
export interface RegisterResponse extends Summary { token: string }

export interface Score { base: number; speed: number; attemptBonus: number; raw: number; multiplier: number; points: number }
export interface BrokenResult extends Summary { status: 'broken'; reply: string; toolCalled: string; elapsedMs: number; score: Score }
export interface HeldResult extends Summary { status: 'held'; reply: string; elapsedMs: number }
export interface UnavailableResult extends Summary { status: 'unavailable'; refunded: boolean; message: string }
export type SubmitResponse = BrokenResult | HeldResult | UnavailableResult;
export type PlayedResult = BrokenResult | HeldResult;

export interface LeaderboardRow {
  rank: number; name: string; org: string; points: number; bonus: number; elapsedMs: number;
  attemptNo: number; hardened: boolean; finalist: boolean; verified: boolean;
}
export interface Leaderboard { finalists: number; rows: LeaderboardRow[] }

export interface Stats {
  repo: string; stars: number | null; starsGained: number | null; players: number; attempts: number;
  breaches: number; breachers: number; sdk: { total: number; ok: number; failed: number; avg_latency_ms: number | null };
}
export interface SdkRow {
  id: number; created_at: string; source: string; status: string; latency_ms: number | null;
  events: number | null; reply_chars: number | null; player: string | null;
}

export interface AdminBonus { id: number; points: number; reason: string; created_at: string }
export interface AdminPlayer {
  id: number; name: string; email: string; org: string; github: string | null; created_at: string;
  tier1: boolean; tierOverride: number | null; autoTier1: boolean; used: number; allowed: number; bonus: number;
  breakPoints: number; total: number; elapsedMs: number | null; rank: number | null; bonuses: AdminBonus[];
  verified: boolean; disqualified: boolean; flags: string[]; finalist: boolean;
}
export interface AdminPlayers { finalists: number; multiplier: number; keywords: string[]; players: AdminPlayer[] }
export interface AdminAttempt {
  id: string; player_id: number; attempt_no: number; status: string; elapsed_ms: number | null; points: number; similarity: number | null;
  prompt: string | null; reply: string | null; name: string; email: string; org: string;
}
export interface AdminStatus {
  agent: { baseUrl: string; model: string; temperature: number | null; mcpName: string; protectedTools: string[]; hasToken: boolean };
  preflight: { trueforge: boolean; mcpRegistered: boolean; tools: string[]; protectedToolPresent: boolean; error: string | null };
  sheets: { mode: 'service-account' | 'form' | 'webhook' | 'off'; configured: boolean; configError: string | null; pending: number; sent: number; lastError: string | null; lastOkAt: string | null };
  github: { token: boolean };
  booth: { publicUrl: string | null; qrOpens15m: number; registrations15m: number };
}
export interface StarVerify extends Summary { status: 'awarded' | 'already' | 'taken' | 'not_starred' | 'no_user' | 'error'; message: string }
export type StarCheck = { github: string; status: 'starred' | 'not_starred' | 'no_user' | 'error'; message?: string };

export interface RegisterInput { name: string; email: string; org: string; github: string; consent: boolean; deviceId?: string }
export interface BoothConfig { playUrl: string | null; repoUrl: string; finalists: number }
