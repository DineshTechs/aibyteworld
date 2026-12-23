import crypto from 'node:crypto';

// Telegram Mini App sign-in. Telegram gives the app a signed string
// (Telegram.WebApp.initData). It is checked here with the bot token, as
// described at https://core.telegram.org/bots/webapps#validating-data-received-via-the-web-app:
//   secret = HMAC_SHA256(key "WebAppData", bot token)
//   hash   = hex(HMAC_SHA256(key secret, every field except hash, sorted, "key=value" lines))

export const MAX_AGE_SECONDS = 24 * 3600; // an app session older than a day must be reopened

/** Returns { user, authDate } when initData was signed by this bot and is recent, otherwise null. */
export function checkInitData(initData, token, { now = Date.now(), maxAgeSeconds = MAX_AGE_SECONDS } = {}) {
  if (!initData || !token || typeof initData !== 'string' || initData.length > 8192) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash') || '';
  if (!/^[a-f0-9]{64}$/.test(hash)) return null;
  const pairs = [];
  for (const [k, v] of params) if (k !== 'hash') pairs.push(`${k}=${v}`);
  pairs.sort();
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const expected = crypto.createHmac('sha256', secret).update(pairs.join('\n')).digest();
  const given = Buffer.from(hash, 'hex');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate) || authDate <= 0) return null;
  const age = now / 1000 - authDate;
  if (age > maxAgeSeconds || age < -300) return null;
  let user;
  try {
    user = JSON.parse(params.get('user') || 'null');
  } catch {
    return null;
  }
  if (!user?.id) return null;
  return { user, authDate };
}

/** Builds signed initData (used by the tests). */
export function signInitData(fields, token) {
  const pairs = Object.entries(fields).map(([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`);
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = crypto.createHmac('sha256', secret).update([...pairs].sort().join('\n')).digest('hex');
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(fields)) qs.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  qs.set('hash', hash);
  return qs.toString();
}
