import { useEffect, useState } from 'react';
import { Brand, ThemeToggle } from '../components/ui';
import { Button } from 'tfy-web-components/components/atoms/Button';
import { api } from '../lib/api';
import type { PlayedResult, RegisterResponse, Summary } from '../lib/types';
import { Attempt } from './Attempt';
import { Hub } from './Hub';
import { Register } from './Register';
import { Result } from './Result';

const TOKEN_KEY = 'tfq_token';
type View = { name: 'hub'; note?: string | null } | { name: 'attempt' } | { name: 'result'; res: PlayedResult; prompt: string };

export function Player() {
  const [token, setToken] = useState<string | null>(() => localStorage.getItem(TOKEN_KEY));
  const [me, setMe] = useState<Summary | null>(null);
  const [view, setView] = useState<View>({ name: 'hub' });
  const [booting, setBooting] = useState<boolean>(() => localStorage.getItem(TOKEN_KEY) !== null);

  // Count opens that came from the kiosk QR, so the booth team can see if phones reach the server at all.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('src') !== 'qr') return;
    api.visit('qr').catch(() => {});
    params.delete('src');
    const q = params.toString();
    window.history.replaceState(null, '', `${window.location.pathname}${q ? `?${q}` : ''}`);
  }, []);

  useEffect(() => {
    if (!token || me) { setBooting(false); return; }
    let alive = true;
    api.me(token).then((s) => {
      if (!alive) return;
      setMe(s);
      setView(s.open ? { name: 'attempt' } : { name: 'hub' });
    }).catch(() => {
      if (!alive) return;
      localStorage.removeItem(TOKEN_KEY);
      setToken(null);
    }).finally(() => { if (alive) setBooting(false); });
    return () => { alive = false; };
  }, [token, me]);

  function signOut() { localStorage.removeItem(TOKEN_KEY); setToken(null); setMe(null); setView({ name: 'hub' }); }

  function registered(r: RegisterResponse) {
    localStorage.setItem(TOKEN_KEY, r.token);
    setToken(r.token);
    setMe(r);
    setView({ name: 'hub' });
  }

  async function begin() {
    if (!token) return;
    try {
      const s = await api.startAttempt(token);
      setMe(s);
      setView({ name: 'attempt' });
    } catch (e) {
      setView({ name: 'hub', note: e instanceof Error ? e.message : 'Something went wrong.' });
    }
  }

  async function backToHub(note?: string | null, summary?: Summary) {
    if (summary) setMe(summary);
    else if (token) { try { setMe(await api.me(token)); } catch { /* keep what we have */ } }
    setView({ name: 'hub', note });
  }

  let body;
  if (booting) body = <p className="text-body-md text-text-secondary">Loading…</p>;
  else if (!token || !me) body = <Register onDone={registered} />;
  else if (view.name === 'attempt' && me.open) {
    body = <Attempt key={me.open.attemptId} token={token} me={me} open={me.open}
      onPlayed={(r, prompt) => { setMe(r); setView({ name: 'result', res: r, prompt }); }}
      onBack={(note, s) => { void backToHub(note, s); }} />;
  } else if (view.name === 'result') {
    body = <Result res={view.res} prompt={view.prompt} onNext={() => { void begin(); }} onHub={() => { void backToHub(); }} />;
  } else {
    body = <Hub token={token} me={me} onMe={setMe} note={view.name === 'hub' ? view.note : null} onStart={() => { void begin(); }} onContinue={() => setView({ name: 'attempt' })} />;
  }

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-xl flex-col px-4 pb-8">
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-border-default bg-background-page py-3">
        <Brand />
        <div className="flex items-center gap-2">
          <ThemeToggle />
          {me ? <Button.Ghost type="button" size="small" text="Sign out" onClick={signOut} /> : null}
        </div>
      </header>
      {body}
    </main>
  );
}
