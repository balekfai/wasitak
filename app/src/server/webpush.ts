// Web Push بدون حزم خارجية (مثل بقية المشروع: scrypt وpgwire مدمجان). يعتمد فقط على node:crypto وfetch.
//  - تشفير الحمولة: RFC 8291 (aes128gcm) مع RFC 8188
//  - تعريف الخادم: VAPID (RFC 8292) بتوقيع ES256
// مفاتيح VAPID من متغيرات البيئة فقط؛ لا تُكتب ولا تُطبع في أي مكان.
import crypto from 'node:crypto';

const b64u = (b: Buffer | Uint8Array) => Buffer.from(b).toString('base64url');
const fromB64u = (s: string) => Buffer.from(s, 'base64url');

export interface PushSub { endpoint: string; keys: { p256dh: string; auth: string } }
export interface VapidConfig { publicKey: string; privateKey: string; subject: string }

export function vapidFromEnv(env: Record<string, string | undefined> = process.env): VapidConfig | null {
  const publicKey = (env.VAPID_PUBLIC_KEY || '').trim(), privateKey = (env.VAPID_PRIVATE_KEY || '').trim();
  if (!publicKey || !privateKey) return null;
  return { publicKey, privateKey, subject: (env.VAPID_SUBJECT || '').trim() || 'mailto:admin@wasitak.app' };
}

// ---------- تشفير الحمولة (RFC 8291) ----------
// asPrivate/salt اختياريان لأجل اختبار متجه RFC فقط؛ في الإنتاج يُولَّدان عشوائياً لكل رسالة.
export function encryptPayload(uaPublicB64: string, authB64: string, plaintext: Buffer, test?: { asPrivate?: Buffer; salt?: Buffer }): Buffer {
  const uaPublic = fromB64u(uaPublicB64), authSecret = fromB64u(authB64);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error('مفتاح الاشتراك غير صالح');
  if (authSecret.length !== 16) throw new Error('سر الاشتراك غير صالح');
  const ecdh = crypto.createECDH('prime256v1');
  if (test?.asPrivate) ecdh.setPrivateKey(test.asPrivate); else ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const salt = test?.salt ?? crypto.randomBytes(16);
  const shared = ecdh.computeSecret(uaPublic);
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', shared, authSecret, keyInfo, 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const rs = 4096;
  if (plaintext.length > rs - 17) throw new Error('الحمولة أكبر من سجل واحد'); // سجل واحد فقط: نص + فاصل 0x02 + وسم 16 بايت
  const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const header = Buffer.alloc(16 + 4 + 1); salt.copy(header, 0); header.writeUInt32BE(rs, 16); header.writeUInt8(asPublic.length, 20);
  return Buffer.concat([header, asPublic, body]);
}

// ---------- ترويسة VAPID ----------
export function vapidHeaders(endpoint: string, v: VapidConfig, nowSec = Math.floor(Date.now() / 1000)): string {
  const pub = fromB64u(v.publicKey);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error('VAPID_PUBLIC_KEY غير صالح');
  const key = crypto.createPrivateKey({ key: { kty: 'EC', crv: 'P-256', d: v.privateKey, x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33, 65)) }, format: 'jwk' });
  const head = b64u(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const claims = b64u(Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: nowSec + 12 * 3600, sub: v.subject })));
  const sig = crypto.sign('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${v.publicKey}`;
}

// ---------- الإرسال ----------
export interface SendResult { status: number; gone: boolean }
export async function sendWebPush(sub: PushSub, payload: object, v: VapidConfig, opts: { ttl?: number; urgency?: 'very-low' | 'low' | 'normal' | 'high'; topic?: string } = {}): Promise<SendResult> {
  const body = encryptPayload(sub.keys.p256dh, sub.keys.auth, Buffer.from(JSON.stringify(payload)));
  const headers: Record<string, string> = {
    authorization: vapidHeaders(sub.endpoint, v), 'content-encoding': 'aes128gcm', 'content-type': 'application/octet-stream',
    ttl: String(opts.ttl ?? 3600), urgency: opts.urgency ?? 'high',
  };
  if (opts.topic && /^[A-Za-z0-9_-]{1,32}$/.test(opts.topic)) headers.topic = opts.topic;
  const res = await fetch(sub.endpoint, { method: 'POST', headers, body: new Uint8Array(body), signal: AbortSignal.timeout(8000) });
  await res.arrayBuffer().catch(() => {});
  return { status: res.status, gone: res.status === 404 || res.status === 410 };
}

// ---------- توليد مفاتيح VAPID (يُستخدم من scripts/gen-vapid.mjs) ----------
export function generateVapidKeys() {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = privateKey.export({ format: 'jwk' }) as { d: string; x: string; y: string };
  return { publicKey: b64u(Buffer.concat([Buffer.from([4]), fromB64u(jwk.x), fromB64u(jwk.y)])), privateKey: jwk.d };
}
