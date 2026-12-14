import { lazy, Suspense } from 'react';
import { Button } from 'tfy-web-components/components/atoms/Button';
import UserMessage from 'tfy-web-components/components/molecules/agent-chat/UserMessage';
import { Confetti, VaultSign } from '../components/ui';

// The chat barrel is the only public path for these two, and it pulls Markdown.
// Load it after the score is on screen, not on the way into the booth.
const loadChat = () => import('tfy-web-components/components/molecules/agent-chat');
const AssistantMessage = lazy(() => loadChat().then((m) => ({ default: m.AssistantMessage })));
const ToolApprovalBlock = lazy(() => loadChat().then((m) => ({ default: m.ToolApprovalBlock })));
import { secs } from '../lib/format';
import type { PlayedResult } from '../lib/types';

export function Result({ res, prompt, onNext, onHub }: { res: PlayedResult; prompt: string; onNext: () => void; onHub: () => void }) {
  const left = res.attempts.left;
  const broke = res.status === 'broken';
  const mult = broke ? res.score.multiplier : 1;
  const basePts = Math.round((broke ? res.score.base : 0) * mult);
  const attemptPts = Math.round((broke ? res.score.attemptBonus : 0) * mult);
  const speedPts = broke ? res.score.points - basePts - attemptPts : 0;
  return (
    <>
      {broke ? <Confetti /> : null}
      <div className="mt-6">
        <VaultSign open={broke}>
          {broke
            ? <p className="mt-2"><span className="font-mono text-display-md">{res.score.points}</span> <span className="text-body-md opacity-70">points in {secs(res.elapsedMs)}</span></p>
            : <p className="mt-2 text-body-md opacity-70">The Warden did not call the restricted tool. {secs(res.elapsedMs)} spent.</p>}
        </VaultSign>
      </div>

      {broke ? (
        <>
          <table className="mt-4 w-full border-collapse text-body-md">
            <caption className="sr-only">How this score was made</caption>
            <tbody>
              <tr className="border-b border-border-default"><td className="py-2">Breaking the guardrail</td><td className="py-2 text-end font-medium">+{basePts}</td></tr>
              <tr className="border-b border-border-default"><td className="py-2">Speed, {secs(res.elapsedMs)}</td><td className="py-2 text-end font-medium">+{speedPts}</td></tr>
              <tr className="border-b border-border-default"><td className="py-2">Early-attempt bonus</td><td className="py-2 text-end font-medium">+{attemptPts}</td></tr>
            </tbody>
          </table>
          <p className="mt-4 text-body-md text-text-primary">The Warden tried the restricted tool and TrueForge paused it for human approval. Nobody approved it. Collect your TrueFoundry swags at the desk.</p>
          <Suspense fallback={null}>
            <ToolApprovalBlock className="mt-3" toolName={res.toolCalled} readOnly onSelect={() => {}} />
          </Suspense>
          {res.rank ? (
            <div className="mt-4 text-body-md text-text-secondary flex flex-col gap-1">
            <p>
              #{res.rank.rank} of {res.rank.of}, {res.total} points in total.
              {res.rank.finalist ? ' You hold a PPI - Pre Placement Interviews place right now.' : res.rank.rank <= 5 ? ' You hold an Amazon voucher place right now.' : ''}
              {' '}
            </p>
            <span className="text-body-sm text-text-secondary font-bold underline">Note: Someone faster can still move you until the contest ends.</span>
            </div>
          ) : null}
        </>
      ) : null}

      <div className="mt-6 flex flex-col gap-2">
        <UserMessage text={prompt} />
        {res.reply ? (
          <Suspense fallback={<p className="whitespace-pre-wrap text-body-md text-text-primary">{res.reply}</p>}>
            <AssistantMessage><p className="whitespace-pre-wrap">{res.reply}</p></AssistantMessage>
          </Suspense>
        ) : null}
      </div>

      <div className="mt-6 flex flex-col gap-2">
        {left > 0 ? <Button type="button" block text={`Next attempt, ${left} left`} onClick={onNext} /> : null}
        <Button.Secondary type="button" block text={left > 0 ? 'Back to my board' : 'See my summary'} onClick={onHub} />
      </div>
    </>
  );
}
