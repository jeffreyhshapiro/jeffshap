import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { MAX_LENGTH, MIN_LENGTH, SUBMIT_ENDPOINT, TURNSTILE_SITE_KEY } from './config';
import { loadTurnstile } from './turnstile';

/**
 * The suggestion form. PROTECTED: the daily agent may restyle it through the
 * class names below and place it anywhere, but must not edit this file.
 *
 * Class hooks: .vibe-form, __label, __hint, __textarea, __footer, __count,
 * __challenge, __submit, __status (with --ok / --error modifiers).
 */

type Status =
  | { kind: 'idle' }
  | { kind: 'sending' }
  | { kind: 'sent' }
  | { kind: 'error'; message: string };

export function VibeForm({ className }: { className?: string }) {
  const id = useId();
  const [text, setText] = useState('');
  const [token, setToken] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const challengeRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadTurnstile()
      .then((turnstile) => {
        if (cancelled || !challengeRef.current) return;
        widgetRef.current = turnstile.render(challengeRef.current, {
          sitekey: TURNSTILE_SITE_KEY,
          appearance: 'interaction-only',
          size: 'flexible',
          callback: setToken,
          'expired-callback': () => setToken(null),
          'error-callback': () => setToken(null),
        });
      })
      .catch(() => {
        if (!cancelled) {
          setStatus({ kind: 'error', message: 'The spam check didn’t load. Try refreshing.' });
        }
      });
    return () => {
      cancelled = true;
      if (widgetRef.current) window.turnstile?.remove(widgetRef.current);
      widgetRef.current = null;
    };
  }, []);

  const trimmed = text.trim();
  const tooShort = trimmed.length < MIN_LENGTH;
  const canSubmit = !tooShort && token !== null && status.kind !== 'sending';

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!canSubmit) return;
    setStatus({ kind: 'sending' });
    try {
      const response = await fetch(SUBMIT_ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: trimmed, token }),
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(body.error ?? 'Something went wrong. Try again later.');
      setText('');
      setStatus({ kind: 'sent' });
    } catch (error) {
      setStatus({
        kind: 'error',
        message: error instanceof Error ? error.message : 'Something went wrong.',
      });
    } finally {
      setToken(null);
      if (widgetRef.current) window.turnstile?.reset(widgetRef.current);
    }
  }

  return (
    <form
      className={`vibe-form${className ? ` ${className}` : ''}`}
      onSubmit={onSubmit}
      data-vibe="form"
    >
      <label className="vibe-form__label" htmlFor={`${id}-text`}>
        How should this page change?
      </label>
      <p className="vibe-form__hint" id={`${id}-hint`}>
        A few suggestions get built every day. The words stay the same; how it looks, moves and
        feels is up for grabs. Keep it kind.
      </p>
      <textarea
        className="vibe-form__textarea"
        id={`${id}-text`}
        aria-describedby={`${id}-hint`}
        value={text}
        maxLength={MAX_LENGTH}
        rows={4}
        placeholder="Make the headings wobble when you hover over them"
        onChange={(event) => {
          setText(event.target.value);
          if (status.kind !== 'sending') setStatus({ kind: 'idle' });
        }}
      />
      <div className="vibe-form__challenge" ref={challengeRef} />
      <div className="vibe-form__footer">
        <span className="vibe-form__count" aria-live="polite">
          {text.length}/{MAX_LENGTH}
        </span>
        <button className="vibe-form__submit" type="submit" disabled={!canSubmit}>
          {status.kind === 'sending' ? 'Sending…' : 'Suggest it'}
        </button>
      </div>
      <p
        className={`vibe-form__status${
          status.kind === 'sent' ? ' vibe-form__status--ok' : ''
        }${status.kind === 'error' ? ' vibe-form__status--error' : ''}`}
        role="status"
      >
        {status.kind === 'sent' && 'Got it. If it makes the cut, you’ll see it here soon.'}
        {status.kind === 'error' && status.message}
      </p>
    </form>
  );
}
