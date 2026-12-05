// إرسال إشعارات Push للإشعارات التي أنشأها التريغر notify_order_events في القاعدة.
// يُستدعى من core.dispatch بعد كل طلب كتابة ناجح (بيئة serverless لا تسمح بعمل خلفي بعد الاستجابة، ولا نعتمد على cron لأن الخطة مجانية).
// لا يرمي أي خطأ أبداً: فشل الإرسال لا يجوز أن يعطّل إنشاء الطلب أو تغيير حالته.
import type { Db } from './db.js';
import { sendWebPush, vapidFromEnv, type PushSub } from './webpush.js';

const PUSH_TYPES = new Set(['order_new', 'order_assigned', 'order_available', 'order_unassigned', 'chat_message', 'complaint_new', 'payment_proof', 'order_paid']);
const URGENT = new Set(['order_new', 'order_available']);       // تبقى ظاهرة حتى يتفاعل المستخدم
const BATCH = 50;                                               // أقصى عدد إشعارات في كل مرور
export const PUSH_HOSTS = ['fcm.googleapis.com', 'web.push.apple.com', '.push.apple.com', '.push.services.mozilla.com', '.notify.windows.com'];

/** يقبل فقط عناوين خدمات Push المعروفة (حماية من SSRF لأن الخادم سيرسل إلى هذا العنوان) */
export function allowedPushEndpoint(endpoint: string): boolean {
  try {
    const u = new URL(endpoint); if (u.protocol !== 'https:' || u.username || u.password) return false;
    return PUSH_HOSTS.some(h => h.startsWith('.') ? u.hostname.endsWith(h) : u.hostname === h);
  } catch { return false; }
}

export function targetFor(role: string, isStaff: boolean) {
  return isStaff ? '/admin/orders' : role === 'merchant' ? '/merchant/orders' : role === 'delivery_agent' ? '/agent' : '/orders';
}

export interface Notif { id: number | string; type: string; title: string; body: string | null; entity: string | null; entity_id: string | null; role: string; is_staff: boolean }
export function buildPayload(n: Notif) {
  return {
    title: 'وسيطك — ' + n.title, body: n.body || '',
    icon: '/icon-192.png', badge: '/badge-96.png',
    tag: n.type === 'chat_message' ? 'chat-' + n.entity_id : n.type === 'complaint_new' ? 'complaint-' + n.entity_id : n.entity === 'order' && n.entity_id ? 'order-' + n.entity_id : 'n-' + n.id, renotify: true,
    requireInteraction: URGENT.has(n.type), vibrate: [200, 100, 200, 100, 400], lang: 'ar', dir: 'rtl',
    data: { url: n.type === 'complaint_new' ? '/admin/complaints' : n.type === 'payment_proof' ? '/admin/payments' : n.type === 'chat_message' && n.role === 'buyer' ? '/orders/' + n.entity_id : n.entity === 'order' ? targetFor(n.role, n.is_staff) : '/', nid: Number(n.id), type: n.type },
  };
}

type SubRow = { id: string; user_id: string; endpoint: string; keys: { p256dh: string; auth: string } };

export async function dispatchPush(db: Db): Promise<void> {
  try {
    const vapid = vapidFromEnv(); if (!vapid) return;   // لا مفاتيح = لا تغيير في السلوك الحالي
    // نحجز دفعة من الإشعارات غير المعالجة بشكل ذرّي (SKIP LOCKED) حتى لا يُرسل الإشعار مرتين من طلبين متزامنين
    const rows = (await db.query<any>(`WITH c AS (
        UPDATE notifications SET pushed_at = now()
         WHERE id IN (SELECT id FROM notifications WHERE pushed_at IS NULL ORDER BY id LIMIT ${BATCH} FOR UPDATE SKIP LOCKED)
        RETURNING id, user_id, type, title, body, entity, entity_id, created_at)
      SELECT c.id, c.user_id, c.type, c.title, c.body, c.entity, c.entity_id, r.code AS role,
             user_has_permission(c.user_id, 'admin.access') AS is_staff,
             (c.created_at < now() - interval '30 minutes') AS stale
        FROM c JOIN users u ON u.id = c.user_id JOIN roles r ON r.id = u.role_id ORDER BY c.id`)).rows;
    const todo = rows.filter(n => PUSH_TYPES.has(n.type) && !n.stale);     // القديمة جداً تُعلَّم فقط ولا تُرسل
    if (!todo.length) return;
    const userIds = [...new Set(todo.map(n => n.user_id as string))];
    const subs = (await db.query<SubRow>('SELECT id, user_id, endpoint, keys FROM push_subscriptions WHERE user_id = ANY($1::uuid[])', [userIds])).rows;
    const byUser = new Map<string, SubRow[]>(); for (const s of subs) (byUser.get(s.user_id) || byUser.set(s.user_id, []).get(s.user_id)!).push(s);

    const gone = new Set<string>(); const retry: number[] = [];
    await Promise.all(todo.map(async n => {
      const mine = byUser.get(n.user_id) || []; if (!mine.length) return;
      const payload = buildPayload(n);
      const ttl = n.type === 'order_available' ? 900 : 3600;      // «أول من يقبل» لا فائدة منه متأخراً
      const results = await Promise.all(mine.map(s => sendWebPush(s as PushSub, payload, vapid, { ttl })
        .then(r => { if (r.gone) gone.add(s.id); return r.status >= 200 && r.status < 300 ? 'ok' : r.gone ? 'gone' : 'fail'; })
        .catch(() => 'fail')));
      if (results.every(x => x === 'fail')) retry.push(Number(n.id));   // فشل مؤقت عند الجميع: نسمح بمحاولة لاحقة (تنتهي بعد 30 دقيقة)
    }));
    if (gone.size) await db.query('DELETE FROM push_subscriptions WHERE id = ANY($1::uuid[])', [[...gone]]);
    if (retry.length) await db.query('UPDATE notifications SET pushed_at = NULL WHERE id = ANY($1::bigint[])', [retry]);
  } catch (e) { console.warn('[push] dispatchPush:', (e as any)?.message || e); }
}
