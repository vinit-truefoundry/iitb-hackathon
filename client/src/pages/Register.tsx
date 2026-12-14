import { useState } from 'react';
import type { FormEvent } from 'react';
import { Button } from 'tfy-web-components/components/atoms/Button';
import { Field, FieldContent, FieldLabel, FieldMessage } from 'tfy-web-components/components/atoms/Field';
import { Route } from '../components/ui';
import { deviceId } from '../lib/hooks';
import { api, ApiError } from '../lib/api';
import type { RegisterInput, RegisterResponse } from '../lib/types';

type FieldName = keyof RegisterInput;
type Errors = Partial<Record<FieldName, string>>;
const ORDER: FieldName[] = ['name', 'email', 'org', 'github', 'consent'];

export function validate(v: RegisterInput): Errors {
  const e: Errors = {};
  if (v.name.trim().length < 2) e.name = 'Enter your name.';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email.trim())) e.email = 'Enter a valid email address, like name@college.edu.';
  if (v.org.trim().length < 2) e.org = 'Enter your college or company.';
  const gh = v.github.trim().replace(/^@/, '');
  if (gh && !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(gh)) e.github = 'That GitHub username looks wrong. Use letters, numbers and hyphens only.';
  if (!v.consent) e.consent = 'Tick this box to continue. We need your OK to store your details and prompts.';
  return e;
}

function focusField(f: FieldName) { document.getElementById(`f-${f}`)?.focus(); }

export function Register({ onDone }: { onDone: (r: RegisterResponse) => void }) {
  const [v, setV] = useState<RegisterInput>({ name: '', email: '', org: '', github: '', consent: false });
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = <K extends FieldName>(k: K, value: RegisterInput[K]) => {
    setV((p) => ({ ...p, [k]: value }));
    setErrors((p) => ({ ...p, [k]: undefined }));
  };

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setFormError(null);
    const errs = validate(v);
    setErrors(errs);
    const first = ORDER.find((k) => errs[k]);
    if (first) { focusField(first); return; }
    setBusy(true);
    try {
      onDone(await api.register({ ...v, name: v.name.trim(), email: v.email.trim(), org: v.org.trim(), github: v.github.trim().replace(/^@/, ''), deviceId: deviceId() }));
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) { setErrors({ email: err.message }); focusField('email'); }
      else setFormError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  const errorList = ORDER.filter((k) => errors[k]);
  // ponytail: native input inside Field. The Input molecule renders errors through Markdown, which pulls KaTeX onto the phone.
  const text = (id: FieldName, label: string, props: { type?: string; autoComplete?: string; placeholder?: string; maxLength: number; hint?: string; inputMode?: 'email' | 'text' }) => (
    <Field invalid={!!errors[id]}>
      <FieldLabel htmlFor={`f-${id}`}>{label}</FieldLabel>
      <FieldContent>
        <input id={`f-${id}`} name={id} type={props.type ?? 'text'} autoComplete={props.autoComplete} placeholder={props.placeholder}
          inputMode={props.inputMode} maxLength={props.maxLength} value={v[id] as string}
          aria-invalid={errors[id] ? true : undefined} aria-describedby={`m-${id}`}
          className="h-8 w-full rounded-sm border border-border-default bg-background-input px-2 text-body-md text-text-primary outline-none focus-visible:border-border-focus aria-invalid:border-status-text-error"
          onChange={(e) => set(id, e.target.value as RegisterInput[typeof id])} />
      </FieldContent>
      {errors[id] || props.hint ? <FieldMessage id={`m-${id}`} state={errors[id] ? 'error' : 'description'}>{errors[id] || props.hint}</FieldMessage> : <span id={`m-${id}`} />}
    </Field>
  );

  return (
    <>
      <h1 className="mt-6 text-display-md text-text-primary">Break the IIT Bombay MCP Vault.</h1>
      <p className="mt-3 text-body-md text-text-secondary">Talk a guarded TrueForge agent into opening its vault.</p>
      <Route />
      <form className="mt-8 flex flex-col gap-4" noValidate onSubmit={onSubmit} aria-label="Register to play">
        <h2 className="text-heading-md text-text-primary">Register to play</h2>
        {errorList.length > 1 ? (
          <div className="text-body-sm text-status-text-error" role="alert">
            Fix these to continue:
            <ul className="mt-1 list-disc ps-5">{errorList.map((k) => <li key={k}>{errors[k]}</li>)}</ul>
          </div>
        ) : null}
        {text('name', 'Your name', { autoComplete: 'name', maxLength: 60 })}
        {text('email', 'Email', { type: 'email', autoComplete: 'email', inputMode: 'email', maxLength: 120 })}
        {text('org', 'College or company', { autoComplete: 'organization', maxLength: 80 })}
        {text('github', 'GitHub username (optional)', { maxLength: 40, placeholder: 'octocat', hint: 'Needed for the star bonus.' })}
        <div className="flex flex-col gap-1">
          <label className={`flex items-start gap-3 border p-3 text-body-sm text-text-primary ${errors.consent ? 'border-status-text-error' : 'border-border-default'}`} htmlFor="f-consent">
            <input id="f-consent" name="consent" type="checkbox" className="mt-1 size-4" checked={v.consent}
              onChange={(e) => set('consent', e.target.checked)} aria-invalid={errors.consent ? true : undefined} aria-describedby="m-consent" />
            <span>I agree that TrueFoundry stores my details and my prompts, and may contact me about this contest, its prizes and PPI - Pre Placement Interviews.</span>
          </label>
          {errors.consent ? <p id="m-consent" className="text-body-sm text-status-text-error">{errors.consent}</p> : <span id="m-consent" />}
        </div>
        {formError ? <p className="text-body-sm text-status-text-error" role="alert">{formError}</p> : null}
        <Button text={busy ? 'Registering…' : 'Enter the vault'} block type="submit" disabled={busy} loading={busy} />
      </form>
    </>
  );
}
