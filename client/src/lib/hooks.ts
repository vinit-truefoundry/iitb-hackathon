import { useEffect, useRef, useState } from 'react';

/** Calls `fn` now and then every `ms`. Errors are ignored so a flaky network keeps the last good data on screen. */
export function usePoll(fn: () => Promise<void>, ms: number): void {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    let alive = true;
    const run = () => { if (alive) ref.current().catch(() => {}); };
    run();
    const id = setInterval(run, ms);
    return () => { alive = false; clearInterval(id); };
  }, [ms]);
}

/**
 * Milliseconds since `startedAt`, in the server's time, re-rendered every 100 ms.
 * The offset between this phone's clock and the server's is measured once, from `serverNow` as it arrived.
 * (Measuring it on every render cancels the passing time out and freezes the clock at zero.)
 */
export function useElapsed(startedAt: number, serverNow: number): number {
  const [skew] = useState(() => serverNow - Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, []);
  return Math.max(0, now + skew - startedAt);
}

const DEVICE_KEY = 'tf_device';
/** A random id kept on this phone. Two registrations from one phone are flagged for the booth team, never blocked. */
export function deviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}
