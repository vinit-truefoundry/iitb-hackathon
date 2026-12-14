import type {
  AdminAttempt, AdminPlayers, AdminStatus, BoothConfig, Leaderboard, RegisterInput, RegisterResponse, SdkRow, StarCheck,
  StarVerify, Stats, SubmitResponse, Summary,
} from './types';

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) { super(message); this.name = 'ApiError'; this.status = status; }
}

interface Opts { body?: unknown; token?: string | null; adminKey?: string }

async function send(method: string, path: string, opts: Opts): Promise<Response> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (opts.token) headers['x-player-token'] = opts.token;
  if (opts.adminKey) headers['x-admin-key'] = opts.adminKey;
  let res: Response;
  try {
    res = await fetch(path, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
  } catch {
    throw new ApiError('Could not reach the booth server. Check the Wi-Fi and try again.', 0);
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ApiError(data.error || 'Something went wrong.', res.status);
  }
  return res;
}
async function json<T>(method: string, path: string, opts: Opts = {}): Promise<T> {
  return (await send(method, path, opts)).json() as Promise<T>;
}

export const api = {
  register: (input: RegisterInput) => json<RegisterResponse>('POST', '/api/register', { body: input }),
  me: (token: string) => json<Summary>('GET', '/api/me', { token }),
  startAttempt: (token: string) => json<Summary>('POST', '/api/attempts/start', { token, body: {} }),
  submitAttempt: (token: string, attemptId: string, prompt: string) =>
    json<SubmitResponse>('POST', '/api/attempts/submit', { token, body: { attemptId, prompt } }),
  starVerify: (token: string, github: string) => json<StarVerify>('POST', '/api/star/verify', { token, body: { github } }),

  config: () => json<BoothConfig>('GET', '/api/config'),
  visit: (src: 'qr' | 'direct') => json<{ ok: boolean }>('POST', '/api/visit', { body: { src } }),
  leaderboard: (limit = 10) => json<Leaderboard>('GET', `/api/leaderboard?limit=${limit}`),
  stats: () => json<Stats>('GET', '/api/stats'),
  sdkRequests: (limit = 10) => json<{ rows: SdkRow[] }>('GET', `/api/sdk/requests?limit=${limit}`),

  admin: {
    players: (k: string) => json<AdminPlayers>('GET', '/api/admin/players', { adminKey: k }),
    attempts: (k: string, playerId?: number) =>
      json<{ rows: AdminAttempt[] }>('GET', `/api/admin/attempts${playerId ? `?player=${playerId}` : ''}`, { adminKey: k }),
    status: (k: string) => json<AdminStatus>('GET', '/api/admin/status', { adminKey: k }),
    bonus: (k: string, playerId: number, points: number, reason: string) =>
      json<{ ok: boolean; bonus: number }>('POST', '/api/admin/bonus', { adminKey: k, body: { playerId, points, reason } }),
    starCheck: (k: string, playerId: number, github: string) =>
      json<StarCheck>('POST', '/api/admin/star-check', { adminKey: k, body: { playerId, github } }),
    player: (k: string, body: { playerId: number; extraAttempts?: number; tierOverride?: 0 | 1 | null; verified?: boolean; disqualified?: boolean }) =>
      json<{ ok: boolean }>('POST', '/api/admin/player', { adminKey: k, body }),
    contest: (k: string, ended: boolean) => json<{ ended: boolean }>('POST', '/api/admin/contest', { adminKey: k, body: { ended } }),
    keywords: (k: string, keywords: string) =>
      json<{ keywords: string[] }>('POST', '/api/admin/tier-keywords', { adminKey: k, body: { keywords } }),
    csv: async (k: string, path: string) => (await send('GET', path, { adminKey: k })).text(),
  },
};
