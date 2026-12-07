/**
 * POST /api/vibe/submit: accept one suggestion for /vibe-code-my-site.
 *
 * Gates, in order: method and shape, length, Turnstile, a per-IP daily limit
 * and a site-wide daily cap. Accepted text lands in KV under `pending:` with
 * the text in the key's metadata, so the daily run can list everything in one
 * call. Nothing here judges the content; scripts/vibe/start.mjs does that.
 *
 * IPs are never stored: the rate-limit key is a salted hash that also rotates
 * daily.
 */

interface KVNamespace {
  get(key: string): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number; metadata?: unknown }
  ): Promise<void>;
}

interface Env {
  VIBE_SUBMISSIONS: KVNamespace;
  TURNSTILE_SECRET?: string;
  IP_SALT?: string;
}

type Handler = (context: { request: Request; env: Env }) => Promise<Response>;

const MIN_LENGTH = 10;
const MAX_LENGTH = 500;
/** KV metadata holds at most 1024 bytes of JSON; leave room for the wrapper. */
const MAX_BYTES = 900;
const PER_IP_PER_DAY = 3;
const SITE_WIDE_PER_DAY = 200;
const TWO_DAYS = 60 * 60 * 48;
/** Pending suggestions nobody gets to within this window simply expire. */
const PENDING_TTL = 60 * 60 * 24 * 14;

function json(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}

function today(): string {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
}

async function sha256(input: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function verifyTurnstile(secret: string, token: string, ip: string): Promise<boolean> {
  const form = new FormData();
  form.append('secret', secret);
  form.append('response', token);
  if (ip) form.append('remoteip', ip);
  const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST',
    body: form,
  });
  const result = (await response.json().catch(() => ({}))) as { success?: boolean };
  return result.success === true;
}

async function increment(kv: KVNamespace, key: string): Promise<number> {
  // KV is eventually consistent, so a burst can slip a little past a limit.
  // That is acceptable here; Turnstile carries the real anti-bot weight.
  const count = Number((await kv.get(key)) ?? '0') + 1;
  await kv.put(key, String(count), { expirationTtl: TWO_DAYS });
  return count;
}

export const onRequestPost: Handler = async ({ request, env }) => {
  if (!env.TURNSTILE_SECRET || !env.IP_SALT) {
    return json(503, { error: 'Suggestions are closed right now.' });
  }

  let body: { text?: unknown; token?: unknown };
  try {
    body = await request.json();
  } catch {
    return json(400, { error: 'That didn’t look right. Try again.' });
  }

  const text = typeof body.text === 'string' ? body.text.trim() : '';
  const token = typeof body.token === 'string' ? body.token : '';
  if (text.length < MIN_LENGTH) return json(400, { error: 'Say a little more.' });
  if (text.length > MAX_LENGTH || new TextEncoder().encode(text).length > MAX_BYTES) {
    return json(400, { error: 'That’s a bit long. Try trimming it down.' });
  }
  if (!token) return json(400, { error: 'The spam check didn’t finish. Try again.' });

  const ip = request.headers.get('CF-Connecting-IP') ?? '';
  if (!(await verifyTurnstile(env.TURNSTILE_SECRET, token, ip))) {
    return json(403, { error: 'The spam check didn’t pass. Refresh and try again.' });
  }

  const day = today();
  const kv = env.VIBE_SUBMISSIONS;
  const ipHash = (await sha256(`${env.IP_SALT}:${day}:${ip}`)).slice(0, 24);

  if ((await increment(kv, `rl:${day}:${ipHash}`)) > PER_IP_PER_DAY) {
    return json(429, { error: 'That’s plenty for today. Come back tomorrow.' });
  }
  if ((await increment(kv, `cap:${day}`)) > SITE_WIDE_PER_DAY) {
    return json(429, { error: 'The suggestion box is full for today. Come back tomorrow.' });
  }

  await kv.put(`pending:${Date.now()}:${crypto.randomUUID()}`, '', {
    expirationTtl: PENDING_TTL,
    metadata: { text },
  });

  return json(200, { ok: true });
};

export const onRequest: Handler = async () => json(405, { error: 'Method not allowed.' });
