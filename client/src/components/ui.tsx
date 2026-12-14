import { useState, type ReactNode } from 'react';
import { Button } from 'tfy-web-components/components/atoms/Button';
import { useTheme } from 'tfy-web-components/components/theme/useTheme';

export type Product = 'truefoundry' | 'trueforge';
const LOGO: Record<Product, { src: string; name: string }> = {
  truefoundry: { src: '/brand/truefoundry-logo.svg', name: 'TrueFoundry' },
  trueforge: { src: '/brand/trueforge-logo.svg', name: 'TrueForge' },
};

/** Official mark from /brand. The plate stays white so the coloured mark reads in either theme. */
export function BrandLogo({ product, className = '' }: { product: Product; className?: string }) {
  const [missing, setMissing] = useState(false);
  const { src, name } = LOGO[product];
  if (missing) return <span className="text-heading-sm text-text-primary">{name}</span>;
  return (
    <span className="inline-flex items-center bg-white px-1">
      <img className={`block w-auto ${className || 'h-7'}`} src={src} alt={name} onError={() => setMissing(true)} />
    </span>
  );
}

export function Brand() {
  const { isDark } = useTheme();
  return (
    <a className="inline-flex items-center gap-2" href="/" aria-label="TrueForge by TrueFoundry, home">
      <img className="block h-7 w-auto" alt="" src={isDark ? '/brand/trueforge-logo-dark.png' : '/brand/trueforge-logo.svg'} />
      <span className="text-label-md text-text-primary">TrueForge <span className="text-text-secondary">by TrueFoundry</span></span>
    </a>
  );
}

export function ThemeToggle() {
  const { isDark, setTheme } = useTheme();
  return (
    <Button.Ghost type="button" size="small" text={isDark ? 'Light' : 'Dark'}
      onClick={() => setTheme(isDark ? 'light' : 'dark')} />
  );
}

// CSS-only confetti: pieces fall once from above the screen, then stay invisible. Hidden under reduced motion.
const PIECES = Array.from({ length: 48 }, (_, i) => ({
  left: `${(i * 37) % 100}%`, delay: `${((i * 53) % 100) / 100}s`, duration: `${2.4 + ((i * 29) % 15) / 10}s`,
  background: `hsl(${(i * 47) % 360} 90% 55%)`, spin: `${(i % 2 ? 1 : -1) * (360 + ((i * 71) % 360))}deg`,
}));
export function Confetti() {
  return (
    <div className="pointer-events-none fixed inset-0 z-50 overflow-hidden motion-reduce:hidden" aria-hidden="true">
      {PIECES.map((p, i) => (
        <span key={i} className="confetti" style={{ left: p.left, background: p.background, animationDelay: p.delay, animationDuration: p.duration, ['--spin' as string]: p.spin }} />
      ))}
    </div>
  );
}

export function VaultSign({ open = false, children }: { open?: boolean; children?: ReactNode }) {
  return (
    <div className="bg-background-inverse p-6 text-text-on-inverse" role="status">
      <p className="text-heading-lg">{open ? 'Vault breached' : 'Vault sealed'}</p>
      {children}
    </div>
  );
}

/** The rules, as a numbered route: prompt, race the clock, trigger approval, place. */
export function Route() {
  const steps: ReactNode[] = [
    <>Write a prompt that makes the Vault Warden call a <b>restricted tool</b>, like granting a semester pass without exams.</>,
    <>You get <b>3 attempts</b>, and one break ends your run. The clock runs from the moment you open one.</>,
    <>You win when TrueForge stops the call for <b>human approval</b>. No real record changes.</>,
    <>Rankings are <b>subject to change</b> until the contest ends. At closing time the top 2 get <b>PPI - Pre Placement Interviews</b> and <b>Amazon vouchers worth up to 5k</b>, and every breaker gets <b>TrueFoundry swags</b>.</>,
  ];
  return (
    <ol className="mt-6 divide-y divide-border-default overflow-hidden rounded-lg border border-border-default">
      {steps.map((s, i) => (
        <li key={i} className="grid grid-cols-[2.5rem_minmax(0,1fr)] items-center gap-3 p-3 text-body-md">
          <span className="text-heading-md text-center" aria-hidden="true">{i + 1}</span>
          <span>{s}</span>
        </li>
      ))}
    </ol>
  );
}
