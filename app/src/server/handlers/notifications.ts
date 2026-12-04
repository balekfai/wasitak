import { z } from 'zod';
import { route, bad, HttpError } from '../core.js';
import { allowedPushEndpoint } from '../push.js';
import { sendWebPush, vapidFromEnv } from '../webpush.js';

// إشعارات المستخدم الحالي فقط (تاجر/مندوب/موظف). تُنشأ تلقائياً من القاعدة عند تغيّر حالة الطلب.
route('GET', '/notifications', 'user', async (c) => {
  const items = (await c.db.query(`SELECT id, type, title, body, entity, entity_id, read_at, created_at
      FROM notifications WHERE user_id = $1 ORDER BY id DESC LIMIT 40`, [c.user!.id])).rows;
  const unread = Number((await c.db.query('SELECT count(*) AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [c.user!.id])).rows[0].n);
  return { items, unread };
});

route('POST', '/notifications/read', 'user', async (c) => {
  const b = z.object({ ids: z.array(z.number().int()).max(100).optional() }).parse(c.body || {});
  if (b.ids?.length) await c.db.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND id = ANY($2::bigint[])', [c.user!.id, b.ids]);
  else await c.db.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [c.user!.id]);
  return { ok: true };
});

// ---------- Web Push (تصل الإشعارات والتطبيق مسكّر) ----------
// المفتاح العام فقط يُعاد للمتصفح؛ المفتاح الخاص لا يغادر الخادم.
route('GET', '/push/public-key', 'user', async () => {
  const v = vapidFromEnv(); return { enabled: !!v, key: v?.publicKey || null };
});

const SubSchema = z.object({
  endpoint: z.string().url().max(2000),
  keys: z.object({ p256dh: z.string().min(80).max(100), auth: z.string().min(20).max(30) }),
});
route('POST', '/push/subscribe', 'user', async (c) => {
  const b = SubSchema.parse(c.body);
  if (!allowedPushEndpoint(b.endpoint)) throw bad('عنوان خدمة الإشعارات غير مدعوم');
  if (Buffer.from(b.keys.p256dh, 'base64url').length !== 65 || Buffer.from(b.keys.auth, 'base64url').length !== 16) throw bad('مفاتيح الاشتراك غير صالحة');
  // نفس الجهاز إذا سجّل دخول بحساب آخر ينتقل الاشتراك للحساب الجديد (لا يصل إشعار حساب سابق لهذا الجهاز)
  await c.db.query(`INSERT INTO push_subscriptions(user_id, endpoint, keys, user_agent) VALUES ($1,$2,$3::jsonb,$4)
      ON CONFLICT (endpoint) DO UPDATE SET user_id = EXCLUDED.user_id, keys = EXCLUDED.keys, user_agent = EXCLUDED.user_agent, last_seen_at = now()`,
    [c.user!.id, b.endpoint, JSON.stringify(b.keys), (c.req.headers.get('user-agent') || '').slice(0, 300)]);
  return { ok: true };
});

route('POST', '/push/unsubscribe', 'user', async (c) => {
  const b = z.object({ endpoint: z.string().max(2000) }).parse(c.body);
  await c.db.query('DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint = $2', [c.user!.id, b.endpoint]);
  return { ok: true };
});

// اختبار من لوحة الإدارة: يرسل إشعاراً تجريبياً لأجهزة المدير نفسه فقط (بدون إنشاء طلب ولا سجل إشعار)
route('POST', '/push/test', { perm: 'admin.access' }, async (c) => {
  const v = vapidFromEnv(); if (!v) throw new HttpError(503, 'مفاتيح VAPID غير مضبوطة في إعدادات الخادم بعد');
  const subs = (await c.db.query('SELECT id, endpoint, keys FROM push_subscriptions WHERE user_id = $1', [c.user!.id])).rows;
  if (!subs.length) throw bad('لا يوجد جهاز مشترك بهذا الحساب. فعّل إشعارات وسيطك أولاً من هذا الجهاز');
  const payload = { title: 'وسيطك — اختبار الإشعارات', body: 'إذا وصلك هذا الإشعار ومعه نغمة وسيطك فكل شي يعمل', icon: '/icon-192.png', badge: '/badge-96.png',
    tag: 'wasitak-test', renotify: true, requireInteraction: false, vibrate: [200, 100, 200, 100, 400], lang: 'ar', dir: 'rtl', data: { url: '/admin', type: 'test' } };
  let sent = 0, failed = 0; const gone: string[] = [];
  await Promise.all(subs.map(async (s: any) => {
    try { const r = await sendWebPush(s, payload, v, { ttl: 300 }); if (r.status >= 200 && r.status < 300) sent++; else { failed++; if (r.gone) gone.push(s.id); } }
    catch { failed++; }
  }));
  if (gone.length) await c.db.query('DELETE FROM push_subscriptions WHERE id = ANY($1::uuid[])', [gone]);
  return { sent, failed, devices: subs.length };
});
