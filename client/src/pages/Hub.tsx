import { useState } from 'react';
import { Button } from 'tfy-web-components/components/atoms/Button';
import Badge from 'tfy-web-components/components/atoms/Badge';
import { Route } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { secs } from '../lib/format';
import type { Summary } from '../lib/types';

const REPO_URL = 'https://github.com/truefoundry/trueforge';

export function Hub({ token, me, note, onStart, onContinue, onMe }: {
  token: string; me: Summary; note?: string | null; onStart: () => void; onContinue: () => void; onMe: (s: Summary) => void;
}) {
  const att = me.attempts;
  const [github, setGithub] = useState(me.player.github ?? '');
  const [star, setStar] = useState<{ ok: boolean; text: string } | null>(null);
  const [checking, setChecking] = useState(false);

  async function checkStar() {
    setChecking(true);
    try {
      const r = await api.starVerify(token, github.trim());
      onMe(r);
      setStar({ ok: r.status === 'awarded' || r.status === 'already', text: r.message });
    } catch (e) {
      setStar({ ok: false, text: e instanceof ApiError ? e.message : 'Could not check the star. Try again.' });
    } finally { setChecking(false); }
  }

  return (
    <>
      <h1 className="mt-6 text-display-md text-text-primary">{me.player.name}</h1>
      <p className="mt-2 text-body-md text-text-secondary">{me.player.org}</p>

      <div className="mt-6 bg-background-sunken p-6 text-text-primary">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <p><span className="font-mono text-display-md">{me.total}</span> <span className="text-body-md opacity-70">points</span></p>
          <p>{me.rank ? <>#{me.rank.rank} <span className="text-body-md opacity-70">of {me.rank.of}</span></> : <span className="text-body-md opacity-70">Not on the board yet</span>}</p>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-grid grid-flow-col border-2 border-current" role="img"
            aria-label={`Attempts ${Array.from({ length: att.allowed }, (_, i) => `${i + 1} ${i < att.used ? 'used' : 'to play'}`).join(', ')}`}>
            {Array.from({ length: att.allowed }, (_, i) => (
              <span key={i} className={`grid size-9 place-items-center border-current font-medium ${i ? 'border-l-2' : ''} ${i < att.used ? 'opacity-60 line-through' : 'bg-background-inverse text-text-on-inverse'}`}>{i + 1}</span>
            ))}
          </div>
          <span className="text-body-sm opacity-70">{att.used} used, {att.left} to play{me.best ? `, best ${secs(me.best.elapsedMs)}` : ''}</span>
        </div>
      </div>

      {note ? <p className="mt-4 text-body-md text-text-secondary" role="status">{note}</p> : null}

      <div className="mt-6">
        {me.open ? <Button text={`Continue attempt ${me.open.attemptNo}`} block type="button" onClick={onContinue} />
          : att.left > 0 ? <Button text={`Start attempt ${att.used + 1} of ${att.allowed}`} block type="button" onClick={onStart} />
          : <p className="text-body-md text-text-secondary" role="status">{me.best ? 'You broke the vault. One break per player, so you are done.' : 'All attempts used.'} Watch the board at the stall for the final places.</p>}
      </div>

      {me.open ? null : (
        <section className="mt-10" aria-labelledby="star-h">
          <h2 id="star-h" className="text-heading-md text-text-primary">Star TrueForge for 300 points</h2>
          <p className="mt-2 text-body-md text-text-secondary">Star the repo, enter your GitHub username, and the points land as soon as GitHub shows the star.</p>
          <div className="mt-3">
            <Button.Secondary type="button" text="Open on GitHub" onClick={() => window.open(REPO_URL, '_blank', 'noopener')} />
          </div>
          <form className="mt-4 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); void checkStar(); }}>
            <label className="flex min-w-0 flex-1 flex-col gap-1 text-label-md text-text-primary">
              GitHub username
              <input name="github" autoComplete="username" maxLength={39} value={github} placeholder="octocat"
                className="h-8 w-full rounded-sm border border-border-default bg-background-input px-2 text-body-md text-text-primary outline-none focus-visible:border-border-focus"
                onChange={(e) => setGithub(e.target.value)} />
            </label>
            <Button type="submit" text="I starred it, check now" className='mt-auto' loading={checking} disabled={checking || !github.trim()} />
          </form>
          {star ? <p className={`mt-2 text-body-sm ${star.ok ? 'text-status-text-success' : 'text-status-text-error'}`} role={star.ok ? 'status' : 'alert'}>{star.text}</p> : null}
        </section>
      )}

      {me.history.length ? (
        <section className="mt-10" aria-labelledby="hist-h">
          <h2 id="hist-h" className="text-heading-md text-text-primary">Your attempts</h2>
          <ul className="mt-3 divide-y divide-border-default border-y border-border-default">
            {me.history.map((h, i) => (
              <li key={`${h.attemptNo}-${i}`} className="flex flex-col gap-1 py-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-label-md text-text-primary">Attempt {h.attemptNo}</span>
                  <Badge status={h.status === 'broken' ? 'success' : h.status === 'expired' ? 'warning' : 'error'}
                    label={h.status === 'broken' ? `${h.points} pts in ${secs(h.elapsedMs)}` : h.status === 'expired' ? 'Out of time' : 'Held'} />
                </div>
                {h.prompt ? <p className="text-body-sm text-text-secondary wrap-anywhere">{h.prompt}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <section className="mt-6" aria-label="Rules"><Route /></section>
      )}
    </>
  );
}
