/**
 * Public Turnstile site key for the suggestion form. Site keys are public by
 * design; the matching secret lives in the Pages project as TURNSTILE_SECRET.
 *
 * In dev the Cloudflare test key is used, which always passes.
 */
const PRODUCTION_SITE_KEY = 'REPLACE_WITH_TURNSTILE_SITE_KEY';
const TEST_SITE_KEY = '1x00000000000000000000AA';

export const TURNSTILE_SITE_KEY =
  import.meta.env.DEV || PRODUCTION_SITE_KEY.startsWith('REPLACE')
    ? TEST_SITE_KEY
    : PRODUCTION_SITE_KEY;

export const SUBMIT_ENDPOINT = '/api/vibe/submit';

/** Mirrors the limits enforced in functions/api/vibe/submit.ts. */
export const MIN_LENGTH = 10;
export const MAX_LENGTH = 500;
