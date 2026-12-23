// Minimal Telegram Bot API client. Docs: https://core.telegram.org/bots/api
export class TelegramError extends Error {
  constructor(message, status = 0, retryAfter = 0) {
    super(message);
    this.status = status;
    this.retryAfter = retryAfter;
  }
}

export async function tg(token, method, body = {}, timeoutMs = 20000) {
  if (!token) throw new TelegramError('No bot token is set.');
  let res;
  try {
    res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    throw new TelegramError(`Could not reach Telegram: ${err.name === 'TimeoutError' ? 'timed out' : err.message}`);
  }
  const data = await res.json().catch(() => null);
  if (!data?.ok) {
    const msg = data?.description || `HTTP ${res.status}`;
    throw new TelegramError(res.status === 401 || res.status === 404 ? `Telegram rejected the bot token (${msg}).` : `Telegram: ${msg}`, res.status, data?.parameters?.retry_after || 0);
  }
  return data.result;
}

// A method that uploads a file (multipart/form-data), e.g. setMyProfilePhoto.
// fields: plain values (objects are sent as JSON); files: { name: { data: Buffer, filename, type } },
// referred to from a field as "attach://name".
export async function tgUpload(token, method, fields = {}, files = {}, timeoutMs = 60000) {
  if (!token) throw new TelegramError('No bot token is set.');
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) form.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  for (const [k, f] of Object.entries(files)) form.append(k, new Blob([f.data], { type: f.type || 'application/octet-stream' }), f.filename || k);
  let res;
  try {
    res = await fetch(`https://api.telegram.org/bot${token}/${method}`, { method: 'POST', body: form, signal: AbortSignal.timeout(timeoutMs) });
  } catch (err) {
    throw new TelegramError(`Could not reach Telegram: ${err.name === 'TimeoutError' ? 'timed out' : err.message}`);
  }
  const data = await res.json().catch(() => null);
  if (!data?.ok) throw new TelegramError(`Telegram: ${data?.description || `HTTP ${res.status}`}`, res.status, data?.parameters?.retry_after || 0);
  return data.result;
}

// Text for parse_mode HTML.
export const tgEscape = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
