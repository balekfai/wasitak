import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { encryptPayload, vapidHeaders, generateVapidKeys, vapidFromEnv } from '../src/server/webpush';

const b = (s: string) => Buffer.from(s, 'base64url');

// متجه الاختبار الرسمي من RFC 8291 (الملحق A): نفس المدخلات يجب أن تنتج نفس البايتات بالضبط.
test('تشفير Web Push يطابق متجه RFC 8291', () => {
  const out = encryptPayload(
    'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    'BTBZMqHH6r4Tts7J_aSIgg',
    Buffer.from('When I grow up, I want to be a watermelon'),
    { asPrivate: b('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'), salt: b('DGv6ra1nlYgDCS1FRnbzlw') });
  assert.equal(out.toString('base64url'),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

// استقبال مستقل (من جهة المتصفح): يفك التشفير بمفتاح المستقبل الخاص ويتأكد من رجوع النص الأصلي.
function decrypt(body: Buffer, uaPriv: Buffer, uaPub: Buffer, auth: Buffer) {
  const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), rec = body.subarray(21 + idlen);
  const ecdh = crypto.createECDH('prime256v1'); ecdh.setPrivateKey(uaPriv);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', ecdh.computeSecret(asPub), auth, Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const d = crypto.createDecipheriv('aes-128-gcm', cek, nonce); d.setAuthTag(rec.subarray(rec.length - 16));
  const plain = Buffer.concat([d.update(rec.subarray(0, rec.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2, 'فاصل السجل الأخير');
  return plain.subarray(0, plain.length - 1);
}

test('تشفير ثم فك بمفاتيح عشوائية (عربي + حدود الحجم)', () => {
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys(); const auth = crypto.randomBytes(16);
  const msg = Buffer.from(JSON.stringify({ title: 'وسيطك — طلب جديد', body: 'وصلك طلب جديد رقم WS-1' }));
  const out = encryptPayload(ua.getPublicKey().toString('base64url'), auth.toString('base64url'), msg);
  assert.deepEqual(decrypt(out, ua.getPrivateKey(), ua.getPublicKey(), auth), msg);
  const big = Buffer.alloc(4096 - 17, 65);
  assert.deepEqual(decrypt(encryptPayload(ua.getPublicKey().toString('base64url'), auth.toString('base64url'), big), ua.getPrivateKey(), ua.getPublicKey(), auth), big);
  assert.throws(() => encryptPayload(ua.getPublicKey().toString('base64url'), auth.toString('base64url'), Buffer.alloc(4096 - 16)));
  assert.throws(() => encryptPayload('AAAA', auth.toString('base64url'), msg));
});

test('ترويسة VAPID: توقيع ES256 صحيح وقابل للتحقق بالمفتاح العام', () => {
  const k = generateVapidKeys();
  assert.equal(b(k.publicKey).length, 65); assert.equal(b(k.privateKey).length, 32);
  const h = vapidHeaders('https://fcm.googleapis.com/fcm/send/abc', { ...k, subject: 'mailto:a@b.co' }, 1_000_000);
  const m = h.match(/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/)!; assert.ok(m, h);
  assert.equal(m[4], k.publicKey);
  assert.deepEqual(JSON.parse(Buffer.from(m[2], 'base64url').toString()), { aud: 'https://fcm.googleapis.com', exp: 1_000_000 + 43200, sub: 'mailto:a@b.co' });
  const pub = b(k.publicKey);
  const pubKey = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key: pubKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url')));
});

test('vapidFromEnv: بدون مفاتيح = null (الإشعارات الخارجية معطّلة بلا أخطاء)', () => {
  assert.equal(vapidFromEnv({}), null);
  assert.equal(vapidFromEnv({ VAPID_PUBLIC_KEY: 'a', VAPID_PRIVATE_KEY: 'b' })?.subject, 'mailto:admin@wasitak.app');
});
