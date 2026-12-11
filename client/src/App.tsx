import { lazy, Suspense } from 'react';
import { ThemeProvider } from 'tfy-web-components/components/theme/useTheme';

const Player = lazy(() => import('./pages/Player').then((m) => ({ default: m.Player })));
const Kiosk = lazy(() => import('./pages/Kiosk').then((m) => ({ default: m.Kiosk })));
const Admin = lazy(() => import('./pages/Admin').then((m) => ({ default: m.Admin })));

const fallback = <p className="p-4 text-body-md text-text-secondary">Loading…</p>;

// One app, three screens, chosen by URL path: / (players' phones), /kiosk (big screen), /admin (booth team).
// Split so a phone does not download the TV board or the admin dialogs.
export function App() {
  const path = window.location.pathname.replace(/\/+$/, '');
  const screen = path === '/kiosk' ? <Kiosk /> : path === '/admin' ? <Admin /> : <Player />;
  const node = <Suspense fallback={fallback}>{screen}</Suspense>;
  if (path === '/kiosk') return <ThemeProvider theme="light">{node}</ThemeProvider>;
  return <ThemeProvider>{node}</ThemeProvider>;
}
