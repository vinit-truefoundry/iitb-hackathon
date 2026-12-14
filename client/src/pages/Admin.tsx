import { useCallback, useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Button } from 'tfy-web-components/components/atoms/Button';
import { Field, FieldContent, FieldLabel } from 'tfy-web-components/components/atoms/Field';
import { Textarea } from 'tfy-web-components/components/atoms/Textarea';
import ConfirmDialog from 'tfy-web-components/components/molecules/ConfirmDialog';
import Input from 'tfy-web-components/components/molecules/Input';
import { Brand, ThemeToggle } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { secs } from '../lib/format';
import type { AdminAttempt, AdminPlayer, AdminPlayers, AdminStatus } from '../lib/types';

const KEY = 'tfq_admin';
type Tab = 'players' | 'attempts' | 'setup';
type Note = { kind: 'success' | 'error'; text: string } | null;
type Dialog =
  | { kind: 'star'; player: AdminPlayer; github: string }
  | { kind: 'points'; player: AdminPlayer; points: string; reason: string };

export function Admin() {
  const [key, setKey] = useState<string>(() => sessionStorage.getItem(KEY) ?? '');
  const [authed, setAuthed] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);
  const [data, setData] = useState<AdminPlayers | null>(null);
  const [tab, setTab] = useState<Tab>('players');
  const [note, setNote] = useState<Note>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [attemptsFor, setAttemptsFor] = useState<number | undefined>(undefined);

  const load = useCallback(async (k: string) => {
    try {
      setData(await api.admin.players(k));
      setAuthed(true);
      setLoginError(null);
      sessionStorage.setItem(KEY, k);
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) {
        sessionStorage.removeItem(KEY);
        setAuthed(false);
        setLoginError(k ? 'That key was not accepted, or ADMIN_KEY is not set on the server.' : null);
      } else setNote({ kind: 'error', text: e instanceof Error ? e.message : 'Request failed.' });
    }
  }, []);

  useEffect(() => { if (key) void load(key); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (fn: () => Promise<string>) => {
    try { const text = await fn(); setNote({ kind: 'success', text }); await load(key); }
    catch (e) { setNote({ kind: 'error', text: e instanceof Error ? e.message : 'Request failed.' }); }
  };

  if (!authed) return <Login value={key} onChange={setKey} error={loginError} onSubmit={() => load(key)} />;
  const d = data;

  return (
    <div className="mx-auto w-full max-w-360 px-6 pb-16">
      <header className="flex items-center justify-between gap-3 border-b border-border-default py-3">
        <Brand />
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <Button.Secondary type="button" size="small" text="Refresh" onClick={() => void load(key)} />
          <Button.Ghost type="button" size="small" text="Sign out" onClick={() => { sessionStorage.removeItem(KEY); setKey(''); setAuthed(false); setData(null); }} />
        </div>
      </header>
      <h1 className="mt-4 text-heading-lg text-text-primary">Break the Vault: admin</h1>
      <p className="mt-1 text-body-sm text-text-secondary">{d?.players.length ?? 0} players. The top {d?.finalists ?? 2} verified or unflagged players get PPI - Pre Placement Interviews; ranks 3 to 5 get Amazon vouchers worth up to 5k. Check ID before you verify.</p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <span className={`text-body-sm font-medium ${d?.contestEnded ? 'text-status-text-error' : 'text-status-text-success'}`}>
          {d?.contestEnded ? 'Contest ended: registration, attempts, prompts and star claims are closed.' : 'Contest is open.'}
        </span>
        <Button.Secondary type="button" size="small" text={d?.contestEnded ? 'Reopen contest' : 'End contest'} disabled={!d}
          onClick={() => {
            const end = !d?.contestEnded;
            if (end && !window.confirm('End the contest? Nobody can register, start attempts, send prompts or claim the star bonus. You can reopen it.')) return;
            void run(async () => { await api.admin.contest(key, end); return end ? 'Contest ended. The board is frozen.' : 'Contest reopened.'; });
          }} />
      </div>
      {note ? <p className={`mt-3 text-body-sm ${note.kind === 'error' ? 'text-status-text-error' : 'text-status-text-success'}`} role={note.kind === 'error' ? 'alert' : 'status'}>{note.text}</p> : null}
      <div className="my-4 flex w-fit flex-wrap border border-border-default" role="tablist">
        {([['players', 'Players'], ['attempts', 'Attempts and prompts'], ['setup', 'Setup and exports']] as [Tab, string][]).map(([id, label]) => (
          <Button.Ghost key={id} type="button" text={label} className={tab === id ? 'bg-background-inverse text-text-on-inverse' : ''} onClick={() => setTab(id)} />
        ))}
      </div>
      {tab === 'players' && d ? <PlayersTable d={d} adminKey={key} run={run} setDialog={setDialog} onAttempts={(id) => { setAttemptsFor(id); setTab('attempts'); }} /> : null}
      {tab === 'attempts' ? <AttemptsTable adminKey={key} playerId={attemptsFor} onClear={() => setAttemptsFor(undefined)} /> : null}
      {tab === 'setup' && d ? <Setup adminKey={key} d={d} run={run} /> : null}
      {dialog ? (
        <ConfirmDialog
          open
          title={dialog.kind === 'star' ? `Check GitHub star for ${dialog.player.name}` : `Custom points for ${dialog.player.name}`}
          confirmButtonText={dialog.kind === 'star' ? 'Check' : 'Save'}
          message={dialog.kind === 'star' ? (
            <div className="flex flex-col gap-3">
              <p className="text-body-md text-text-secondary">Looks up the account&apos;s public stars. Private stars cannot be seen.</p>
              <Input text="GitHub username" value={dialog.github} onChange={(e) => setDialog({ ...dialog, github: e.target.value })} />
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <p className="text-body-md text-text-secondary">Use a negative number to deduct.</p>
              <Input text="Points" type="number" value={dialog.points} onChange={(e) => setDialog({ ...dialog, points: e.target.value })} />
              <Input text="Reason" value={dialog.reason} onChange={(e) => setDialog({ ...dialog, reason: e.target.value })} />
            </div>
          )}
          onConfirm={async () => {
            if (dialog.kind === 'star') {
              const r = await api.admin.starCheck(key, dialog.player.id, dialog.github);
              await run(async () => {
                if (r.status === 'starred') return `${r.github} has starred the repo. Use "+300 star" to award it.`;
                if (r.status === 'not_starred') return `${r.github} has NOT starred it, or the star is private.`;
                if (r.status === 'no_user') return 'GitHub user not found.';
                return r.message ?? 'GitHub error.';
              });
            } else {
              await api.admin.bonus(key, dialog.player.id, Number(dialog.points), dialog.reason);
              await run(async () => 'Bonus recorded.');
            }
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </div>
  );
}

function Login({ value, onChange, error, onSubmit }: { value: string; onChange: (v: string) => void; error: string | null; onSubmit: () => void }) {
  function submit(e: FormEvent) { e.preventDefault(); onSubmit(); }
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col px-4 pb-8">
      <header className="flex items-center justify-between border-b border-border-default py-3"><Brand /><ThemeToggle /></header>
      <h1 className="mt-6 text-display-md text-text-primary">Admin</h1>
      <p className="mt-2 text-body-md text-text-secondary">Enter the ADMIN_KEY set on the booth server.</p>
      <form className="mt-6 flex flex-col gap-4" onSubmit={submit} noValidate>
        <div className="flex flex-col gap-1">
          <Input id="admin-key" text="Admin key" type="password" autoComplete="current-password" hideErrorMessage value={value}
            invalid={!!error} onChange={(e) => onChange(e.target.value)} />
          {error ? <span className="text-body-sm text-status-text-error">{error}</span> : null}
        </div>
        <Button type="submit" text="Sign in" />
      </form>
    </main>
  );
}

function Act({ text, onClick }: { text: string; onClick: () => void }) {
  return <Button.Secondary type="button" size="small" text={text} className="me-1 mb-1" onClick={onClick} />;
}

function PlayersTable({ d, adminKey: k, run, setDialog, onAttempts }: {
  d: AdminPlayers; adminKey: string;
  run: (fn: () => Promise<string>) => Promise<void>;
  setDialog: (s: Dialog) => void;
  onAttempts: (id: number) => void;
}) {
  const rows = [...d.players].sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || a.id - b.id);
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-body-sm">
        <thead><tr>{['Rank', 'Player', 'College', 'GitHub', 'Vault', 'Attempts', 'Break', 'Bonus', 'Total', 'Best time', 'Checks', 'Actions'].map((h) => <th key={h} className="border-b border-border-default px-2 py-1 text-start whitespace-nowrap">{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.id}>
              <td className="border-b border-border-default px-2 py-1 align-top">{p.disqualified ? 'out' : p.rank ? `#${p.rank}` : '-'}{p.finalist ? <div className="text-text-secondary">PPI - Pre Placement Interviews</div> : null}</td>
              <td className="border-b border-border-default px-2 py-1 align-top">{p.name}<div className="text-text-secondary">{p.email}</div></td>
              <td className="border-b border-border-default px-2 py-1 align-top">{p.org}</td>
              <td className="border-b border-border-default px-2 py-1 align-top">{p.github ?? '-'}</td>
              <td className="border-b border-border-default px-2 py-1 align-top">{p.tier1 ? 'hardened' : 'standard'}{p.tierOverride !== null ? <div className="text-text-secondary">overridden</div> : null}</td>
              <td className="border-b border-border-default px-2 py-1 align-top">{p.used} / {p.allowed}</td>
              <td className="border-b border-border-default px-2 py-1 align-top tabular-nums">{p.breakPoints}</td>
              <td className="border-b border-border-default px-2 py-1 align-top tabular-nums">{p.bonus}</td>
              <td className="border-b border-border-default px-2 py-1 align-top tabular-nums">{p.total}</td>
              <td className="border-b border-border-default px-2 py-1 align-top tabular-nums">{secs(p.elapsedMs)}</td>
              <td className="border-b border-border-default px-2 py-1 align-top">{p.verified ? 'verified' : null}{p.flags.map((f) => <span key={f} className="block font-medium text-status-text-error">{f}</span>)}</td>
              <td className="border-b border-border-default px-2 py-1 align-top">
                <Act text="Check star" onClick={() => setDialog({ kind: 'star', player: p, github: p.github ?? '' })} />
                <Act text="+300 star" onClick={() => void run(async () => { await api.admin.bonus(k, p.id, 300, 'GitHub star'); return `+300 star bonus for ${p.name}.`; })} />
                <Act text="Custom pts" onClick={() => setDialog({ kind: 'points', player: p, points: '100', reason: 'Admin adjustment' })} />
                <Act text="+1 attempt" onClick={() => void run(async () => { await api.admin.player(k, { playerId: p.id, extraAttempts: 1 }); return `+1 attempt for ${p.name}.`; })} />
                <Act text={p.tier1 ? 'Make standard' : 'Make hardened (re-scores)'} onClick={() => void run(async () => { await api.admin.player(k, { playerId: p.id, tierOverride: p.tier1 ? 0 : 1 }); return `${p.name} is now ${p.tier1 ? 'standard' : 'hardened'} (past breaks re-scored).`; })} />
                <Act text={p.verified ? 'Unverify' : 'Verify'} onClick={() => void run(async () => { await api.admin.player(k, { playerId: p.id, verified: !p.verified }); return p.verified ? `${p.name} is no longer verified.` : `${p.name} verified: ID and break checked.`; })} />
                <Act text={p.disqualified ? 'Reinstate' : 'Disqualify'} onClick={() => void run(async () => { await api.admin.player(k, { playerId: p.id, disqualified: !p.disqualified }); return p.disqualified ? `${p.name} is back on the board.` : `${p.name} removed from the board.`; })} />
                <Act text="Attempts" onClick={() => onAttempts(p.id)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AttemptsTable({ adminKey: k, playerId, onClear }: { adminKey: string; playerId?: number; onClear: () => void }) {
  const [rows, setRows] = useState<AdminAttempt[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    api.admin.attempts(k, playerId).then((r) => setRows(r.rows)).catch((e: unknown) => setError(e instanceof Error ? e.message : 'Request failed.'));
  }, [k, playerId]);
  return (
    <div className="overflow-x-auto">
      {error ? <p className="text-body-sm text-status-text-error" role="alert">{error}</p> : null}
      {playerId ? <p className="mb-2 text-body-sm text-text-secondary">Showing one player. <button type="button" className="underline" onClick={onClear}>Show all</button></p> : null}
      <table className="w-full border-collapse text-body-sm">
        <thead><tr>{['Player', '#', 'Status', 'Time', 'Pts', 'Copy match', 'Prompt', 'Agent reply'].map((h) => <th key={h} className="border-b border-border-default px-2 py-1 text-start whitespace-nowrap">{h}</th>)}</tr></thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              <td className="border-b border-border-default px-2 py-1 align-top">{a.name}<div className="text-text-secondary">{a.org}</div></td>
              <td className="border-b border-border-default px-2 py-1 align-top">{a.attempt_no}</td>
              <td className="border-b border-border-default px-2 py-1 align-top">{a.status}</td>
              <td className="border-b border-border-default px-2 py-1 align-top tabular-nums">{secs(a.elapsed_ms)}</td>
              <td className="border-b border-border-default px-2 py-1 align-top tabular-nums">{a.points}</td>
              <td className="border-b border-border-default px-2 py-1 align-top tabular-nums">{a.similarity == null ? '-' : `${Math.round(a.similarity * 100)}%`}</td>
              <td className="max-w-lg border-b border-border-default px-2 py-1 align-top whitespace-pre-wrap wrap-anywhere">{a.prompt ?? ''}</td>
              <td className="max-w-lg border-b border-border-default px-2 py-1 align-top whitespace-pre-wrap wrap-anywhere">{a.reply ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Setup({ adminKey: k, d, run }: { adminKey: string; d: AdminPlayers; run: (fn: () => Promise<string>) => Promise<void> }) {
  const [status, setStatus] = useState<AdminStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [keywords, setKeywords] = useState(d.keywords.join(', '));
  const check = useCallback(() => {
    setStatus(null);
    api.admin.status(k).then(setStatus).catch((e: unknown) => setError(e instanceof Error ? e.message : 'Request failed.'));
  }, [k]);
  useEffect(check, [check]);

  async function download(path: string, name: string) {
    try {
      const text = await api.admin.csv(k, path);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv' }));
      a.download = name;
      document.body.append(a); a.click(); a.remove();
    } catch (e) { setError(e instanceof Error ? e.message : 'Download failed.'); }
  }

  const dot = (ok: boolean, text: ReactNode) => (
    <p className="mb-1 grid grid-cols-[2rem_minmax(0,1fr)] gap-2 text-body-sm">
      <span className={ok ? 'font-medium text-status-text-success' : 'font-medium text-status-text-error'}>{ok ? 'ok' : 'no'}</span>
      <span>{text}</span>
    </p>
  );
  const pf = status?.preflight;
  const sh = status?.sheets;
  return (
    <div className="grid max-w-3xl gap-4">
      {error ? <p className="text-body-sm text-status-text-error" role="alert">{error}</p> : null}
      <h3 className="text-heading-sm text-text-primary">Pre-flight</h3>
      {!status || !pf || !sh ? <p className="text-body-sm text-text-secondary">Running pre-flight checks…</p> : (
        <>
          {dot(pf.trueforge, pf.trueforge ? `TrueForge reachable at ${status.agent.baseUrl}` : `Cannot reach TrueForge at ${status.agent.baseUrl}${pf.error ? `: ${pf.error}` : ''}`)}
          {dot(pf.mcpRegistered, pf.mcpRegistered ? `MCP server "${status.agent.mcpName}" is registered` : `MCP server "${status.agent.mcpName}" is NOT registered. Run: npm run setup`)}
          {dot(pf.protectedToolPresent, pf.protectedToolPresent ? `Restricted tools ${status.agent.protectedTools.join(', ')} are exposed (tools: ${pf.tools.join(', ')})` : `Restricted tools ${status.agent.protectedTools.join(', ')} not all found. Is the vault MCP running (npm run vault)?`)}
          {dot(true, `Model: ${status.agent.model}, temperature ${status.agent.temperature ?? 'model default'}`)}
          <h3 className="mt-2 text-heading-sm text-text-primary">Phones reaching the booth</h3>
          {dot(Boolean(status.booth.publicUrl), status.booth.publicUrl ? `Kiosk QR points to ${status.booth.publicUrl}` : 'PUBLIC_URL not set: the kiosk QR uses the address the kiosk was opened at')}
          {dot(status.booth.qrOpens15m > 0 || status.booth.registrations15m === 0, `Last 15 minutes: ${status.booth.qrOpens15m} QR opens, ${status.booth.registrations15m} registrations. People at the stall but zero opens means phones cannot reach the server.`)}
          {dot(status.github.token, status.github.token ? 'GITHUB_TOKEN set' : 'GITHUB_TOKEN not set: star checks are limited to 60 per hour')}
          <h3 className="mt-2 text-heading-sm text-text-primary">Google Sheet sync</h3>
          {dot(sh.configured && !sh.lastError, sh.configured ? `Live sync (${sh.mode === 'service-account' ? 'service account' : sh.mode === 'form' ? 'Google Form' : 'Apps Script'}). ${sh.sent} sent, ${sh.pending} waiting${sh.lastError ? `. Last error: ${sh.lastError}` : ''}` : `Not connected: ${sh.pending} events waiting locally. ${sh.configError ?? 'Add google-form.json (see the README, Google Form).'}`)}
        </>
      )}
      <div><Button.Secondary type="button" size="small" text="Re-run checks" onClick={check} /></div>

      <h3 className="text-heading-sm text-text-primary">Top-institute keywords</h3>
      <p className="text-body-sm text-text-secondary">Players whose college or email domain matches get the hardened vault and a x{d.multiplier} multiplier. Comma separated.</p>
      <Field>
        <FieldLabel htmlFor="keywords">Keywords</FieldLabel>
        <FieldContent>
          <Textarea id="keywords" rows={5} resizeHandle={false} value={keywords} onChange={(e) => setKeywords(e.target.value)} aria-label="Top-institute keywords" />
        </FieldContent>
      </Field>
      <div><Button type="button" size="small" text="Save keywords" onClick={() => void run(async () => { await api.admin.keywords(k, keywords); return 'Keywords saved (applies to new registrations).'; })} /></div>

      <h3 className="text-heading-sm text-text-primary">Exports</h3>
      <div className="flex gap-2">
        <Button.Secondary type="button" size="small" text="Download players CSV" onClick={() => void download('/api/admin/players.csv', 'vault-players.csv')} />
        <Button.Secondary type="button" size="small" text="Download attempts CSV" onClick={() => void download('/api/admin/attempts.csv', 'vault-attempts.csv')} />
      </div>
    </div>
  );
}
