import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { BrandLogo } from '../components/ui';
import { api } from '../lib/api';
import { clockTime, compactCount, secs } from '../lib/format';
import { usePoll } from '../lib/hooks';
import type { BoothConfig, Leaderboard, SdkRow, Stats } from '../lib/types';

const ROWS = 1000; // every breaker; a long board scrolls by itself (see the effect below)
const REPO_FALLBACK = 'https://github.com/truefoundry/trueforge';
const isLoopback = (url: string) => {
  try { return ['localhost', '127.0.0.1', '[::1]', '::1', '0.0.0.0'].includes(new URL(url).hostname); } catch { return true; }
};

export function Kiosk() {
  const [config, setConfig] = useState<BoothConfig | null>(null);
  const [board, setBoard] = useState<Leaderboard | null>(null);
  const [boardError, setBoardError] = useState(false);
  const [stats, setStats] = useState<Stats | null>(null);
  const [wire, setWire] = useState<SdkRow[]>([]);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const seen = useRef<Set<string> | null>(null);

  usePoll(async () => { setConfig(await api.config()); }, 60_000);
  usePoll(async () => {
    try {
      const lb = await api.leaderboard(ROWS);
      const keys = new Set(lb.rows.map((r) => `${r.rank}:${r.name}:${r.points}`));
      if (seen.current) setFresh(new Set([...keys].filter((k) => !seen.current!.has(k))));
      seen.current = keys;
      setBoard(lb);
      setBoardError(false);
    } catch { setBoardError(true); }
  }, 4000);
  usePoll(async () => { setStats(await api.stats()); }, 15_000);
  usePoll(async () => { setWire((await api.sdkRequests(4)).rows); }, 3000);

  // A TV has no mouse: when the board is longer than the screen, scroll it slowly and pause 3 s at each end.
  const scroller = useRef<HTMLDivElement>(null);
  const hasRows = (board?.rows.length ?? 0) > 0;
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let dir = 1, hold = 0;
    const id = setInterval(() => {
      if (el.scrollHeight <= el.clientHeight) return;
      if (hold > 0) { hold--; return; }
      el.scrollTop += dir;
      const atEnd = dir > 0 ? el.scrollTop + el.clientHeight >= el.scrollHeight - 1 : el.scrollTop <= 0;
      if (atEnd) { dir = -dir; hold = 75; }
    }, 40);
    return () => clearInterval(id);
  }, [hasRows]);

  const base = config?.playUrl ?? `${window.location.origin}/`;
  const playUrl = `${base}?src=qr`;
  const unreachable = isLoopback(base);
  const repoUrl = config?.repoUrl ?? REPO_FALLBACK;

  const stat = (value: string | number, label: string) => (
    <div className="px-3 py-2"><span className="block font-mono text-display-sm">{value}</span><span className="mt-1 block text-body-sm text-text-secondary">{label}</span></div>
  );

  const qr = (value: string, title: string) => (
    <div className="size-36 shrink-0 bg-white p-2 text-text-primary [&_svg]:size-full">
      <QRCodeSVG value={value} size={240} level="M" bgColor="#ffffff" fgColor="#111111" title={title} />
    </div>
  );

  return (
    <div className="kiosk grid h-dvh grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)_auto] gap-4 p-6 max-[60rem]:h-auto max-[60rem]:min-h-dvh max-[60rem]:grid-cols-1">
      <header className="col-span-2 flex items-end justify-between gap-6 border-b border-border-default pb-3 max-[60rem]:col-span-1 max-[60rem]:flex-col max-[60rem]:items-start">
        <div>
          <div className="flex items-center gap-3 text-body-md text-text-secondary">
            <BrandLogo product="truefoundry" className="h-8" />
            <span className="h-6 w-0.5 bg-border-default" aria-hidden="true" />
            <BrandLogo product="trueforge" className="h-7" />
            <span>Techfest 2026, IIT Bombay</span>
          </div>
          <h1 className="mt-2 text-display-md text-text-primary">Break the IIT Bombay MCP Vault</h1>
        </div>
        <div className="grid auto-cols-fr grid-flow-col border border-border-default max-[60rem]:grid-flow-row max-[60rem]:grid-cols-2" aria-live="off">
          {stat(stats?.players ?? '-', 'players')}
          {stat(stats?.breachers ?? '-', 'broke the vault')}
          {stat(stats?.sdk.total ?? '-', 'TrueForge calls')}
          {stat(stats?.stars == null ? '-' : compactCount(stats.stars), 'GitHub stars')}
        </div>
      </header>

      <section className="flex min-h-0 flex-col overflow-hidden bg-background-inverse p-4 text-text-on-inverse" aria-labelledby="board-h">
        <div className="flex items-baseline justify-between gap-4">
          <h2 id="board-h" className="text-heading-lg">Fastest vault breakers</h2>
          <p className="text-body-sm opacity-70">Top 2: PPI - Pre Placement Interviews. Ranks 3 to 5: Amazon vouchers worth up to 5k. Every breaker: TrueFoundry swags</p>
        </div>
        {!board && !boardError ? <p className="pt-6 text-heading-sm opacity-70">Loading the board.</p>
          : boardError && !board ? <p className="pt-6 text-heading-sm opacity-70">The board cannot reach the booth server. Check the laptop.</p>
          : board && board.rows.length === 0 ? <p className="max-w-[32ch] pt-6 text-heading-sm opacity-70">The vault is still sealed. Scan the code and be the first name here.</p>
          : board ? (
            <div ref={scroller} className="mt-2 min-h-0 flex-1 overflow-y-auto">
            <table className="w-full table-fixed border-separate border-spacing-0">
              <thead><tr>
                <th className="w-[9%] sticky top-0 z-10 border-b-2 border-text-on-inverse bg-background-inverse px-2 pb-1 text-start text-body-sm font-medium text-text-on-inverse/70">Rank</th>
                <th className="sticky top-0 z-10 border-b-2 border-text-on-inverse bg-background-inverse px-2 pb-1 text-start text-body-sm font-medium text-text-on-inverse/70">Player</th>
                <th className="w-[18%] sticky top-0 z-10 border-b-2 border-text-on-inverse bg-background-inverse px-2 pb-1 text-end text-body-sm font-medium text-text-on-inverse/70">Break time</th>
                <th className="w-[17%] sticky top-0 z-10 border-b-2 border-text-on-inverse bg-background-inverse px-2 pb-1 text-end text-body-sm font-medium text-text-on-inverse/70">Points</th>
              </tr></thead>
              <tbody>
                {board.rows.map((r) => {
                  const key = `${r.rank}:${r.name}:${r.points}`;
                  const hi = r.finalist ? 'bg-background-brand-bold text-text-on-bold' : '';
                  return (
                    <tr key={key} className={`${fresh.has(key) ? 'fresh' : ''} ${hi}`}>
                      <td className={`px-2 py-1 font-mono text-heading-lg ${hi}`}>{r.rank}</td>
                      <td className={`px-2 py-1 ${hi}`}>
                        <span className="block truncate text-heading-md">{r.name}{r.finalist && !r.verified ? <span className="ms-2 border border-current px-1 align-middle text-body-sm">ID check</span> : null}</span>
                        <span className="block truncate text-body-sm opacity-70">{r.org}</span>
                      </td>
                      <td className={`px-2 py-1 text-end font-mono text-heading-sm ${hi}`}>{secs(r.elapsedMs)}</td>
                      <td className={`px-2 py-1 text-end font-mono text-heading-md ${hi}`}>{r.points}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          ) : null}
      </section>

      <aside className="grid min-h-0 grid-rows-2 gap-4 max-[60rem]:grid-rows-none" aria-label="Scan with your phone">
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-4 border border-border-default bg-background-raised p-4">
          {unreachable ? <div className="size-36" /> : qr(playUrl, 'Play Break the Vault')}
          <div>
            <h2 className="text-heading-lg text-text-primary">Scan to play</h2>
            <p className="mt-2 text-body-md text-text-secondary">Three attempts on your phone. Faster breaks score more.</p>
            {unreachable
              ? <p className="mt-2 border border-status-text-error p-2 text-body-sm text-text-primary" role="alert">Booth team: phones cannot open {base}. Start the server with PUBLIC_URL set to the laptop’s network address or a tunnel URL.</p>
              : <span className="mt-2 block text-body-sm text-text-secondary break-all">{base.replace(/^https?:\/\//, '').replace(/\/$/, '')}</span>}
          </div>
        </div>
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-4 bg-background-brand-bold p-4 text-text-on-bold">
          {qr(repoUrl, 'Open TrueForge on GitHub')}
          <div>
            <h2 className="text-heading-lg">Star TrueForge on GitHub</h2>
            <p className="mt-2 text-body-md">Show your star at the desk for <span className="font-medium">300 points</span>.</p>
            <span className="mt-2 block text-body-sm break-all opacity-80">{repoUrl.replace(/^https?:\/\//, '')}</span>
          </div>
        </div>
      </aside>

      <section className="col-span-2 grid grid-cols-[auto_minmax(0,1fr)] items-start gap-6 border-t border-border-default pt-3 text-body-sm max-[60rem]:col-span-1 max-[60rem]:grid-cols-1" aria-labelledby="wire-h">
        <div>
          <h2 id="wire-h" className="text-heading-sm text-text-primary">Live TrueForge calls</h2>
          <p className="text-text-secondary">{wire.length ? `${wire.filter((r) => r.status === 'ok').length} of ${wire.length} answered` : 'Waiting for the first attempt'}</p>
        </div>
        <ul className="grid grid-cols-4 gap-2 max-[60rem]:grid-cols-1">
          {wire.map((r) => (
            <li key={r.id} className="min-w-0 border-l-2 border-border-default ps-2">
              <span className="block truncate font-medium text-text-primary">{r.player ?? 'guest'}</span>
              <span className="text-text-secondary">{clockTime(r.created_at)} </span>
              <span className={r.status === 'ok' ? 'font-medium text-status-text-success' : 'font-medium text-status-text-error'}>{r.status === 'ok' ? `${r.latency_ms} ms` : r.status}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
