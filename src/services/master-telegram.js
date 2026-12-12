import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { one } from '../db.js';
import { config } from '../config.js';
import { badRequest } from '../errors.js';

const keyName = id => `master_telegram_${id}`;
// Dedicated server secret may be rotated independently; JWT_SECRET keeps existing deployments usable.
const encryptionKey = () => createHash('sha256').update(process.env.MASTER_TELEGRAM_KEY || config.jwtSecret).digest();
const aad = id => Buffer.from(`master-telegram:${id}`, 'utf8');

function encrypt(token, masterId) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
  cipher.setAAD(aad(masterId));
  const ciphertext = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), ciphertext: ciphertext.toString('base64') };
}
function decrypt(data, masterId) {
  const cipher = createDecipheriv('aes-256-gcm', encryptionKey(), Buffer.from(data.iv, 'base64'));
  cipher.setAAD(aad(masterId));
  cipher.setAuthTag(Buffer.from(data.tag, 'base64'));
  return Buffer.concat([cipher.update(Buffer.from(data.ciphertext, 'base64')), cipher.final()]).toString('utf8');
}

async function stored(client, masterId) {
  const row = await one(client, 'SELECT value FROM settings WHERE key=?', [keyName(masterId)]);
  return row ? JSON.parse(row.value) : null;
}

export async function masterTelegramStatus(client, masterId) {
  const value = await stored(client, masterId);
  return { configured: Boolean(value?.token && value?.group_id), group_id: value?.group_id ?? '' };
}

export async function masterTelegramCredentials(client, masterId) {
  const value = await stored(client, masterId);
  if (!value?.token || !value.group_id) return null;
  return { token: decrypt(value.token, masterId), groupId: value.group_id, effectiveFromMs: value.effective_from_ms ?? 0 };
}

// A group chat ID is negative. The token is only accepted on write and is never returned by API.
export async function saveMasterTelegram(client, masterId, { token, groupId, now = Date.now() }) {
  if (!/^-\d{1,20}$/.test(groupId)) throw badRequest('Telegram group Chat ID သည် အနုတ်ဂဏန်း ဖြစ်ရမည်');
  if (token && !/^\d{5,20}:[A-Za-z0-9_-]{20,100}$/.test(token)) throw badRequest('Telegram bot token ပုံစံ မမှန်ပါ');
  const old = await stored(client, masterId);
  if (!token && !old?.token) throw badRequest('Telegram bot token ထည့်ပါ');
  const value = { group_id: groupId, token: token ? encrypt(token, masterId) : old.token,
    effective_from_ms: old?.effective_from_ms ?? now };
  await client.execute({ sql: `INSERT INTO settings(key,value,updated_at) VALUES (?,?,datetime('now'))
    ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at`, args: [keyName(masterId), JSON.stringify(value)] });
  return { configured: true, group_id: groupId };
}
