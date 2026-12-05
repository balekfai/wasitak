// الشكاوى والدعم: المشتري يرفع شكوى (على طلب أو عامة)، وموظفو خدمة العملاء يعالجونها (support.manage).
import { z } from 'zod';
import { route, bad, notFound, type Ctx } from '../core.js';

const S = { perm: 'support.manage' };
const B = { roles: ['buyer'] };
const FINAL = ['resolved', 'rejected'];

const staffIds = async (c: Ctx) => (await c.db.query(
  `SELECT DISTINCT u.id FROM users u JOIN role_permissions rp ON rp.role_id = u.role_id JOIN permissions p ON p.id = rp.permission_id WHERE p.code = 'support.manage' AND u.status = 'active'`)).rows.map((r: any) => r.id as string);

// ---------- المشتري ----------
route('POST', '/complaints', B, async (c) => {
  const b = z.object({ order_id: z.string().uuid().nullish(), subject: z.string().trim().min(3, 'عنوان الشكوى قصير').max(120), details: z.string().trim().min(10, 'اشرح المشكلة بتفصيل أكثر (10 أحرف على الأقل)').max(2000) }).parse(c.body);
  const cust = (await c.db.query('SELECT id FROM customers WHERE user_id = $1', [c.user!.id])).rows[0]; if (!cust) throw bad('حساب المشتري غير مكتمل');
  let merchantId: string | null = null, orderNo: string | null = null;
  if (b.order_id) {
    const o = (await c.db.query('SELECT id, order_number FROM orders WHERE id = $1 AND customer_id = $2', [b.order_id, cust.id])).rows[0]; if (!o) throw notFound('الطلب غير موجود');
    orderNo = o.order_number;
    const m = (await c.db.query('SELECT DISTINCT merchant_id FROM order_items WHERE order_id = $1', [o.id])).rows; if (m.length === 1) merchantId = m[0].merchant_id;   // طلب لتاجر واحد فقط
    const open = Number((await c.db.query(`SELECT count(*) AS n FROM complaints WHERE order_id = $1 AND status IN ('open','in_progress')`, [o.id])).rows[0].n);
    if (open >= 2) throw bad('لديك شكاوى مفتوحة على هذا الطلب قيد المعالجة، سنتواصل معك قريباً');
  }
  const today = Number((await c.db.query(`SELECT count(*) AS n FROM complaints WHERE customer_id = $1 AND created_at > now() - interval '24 hours'`, [cust.id])).rows[0].n);
  if (today >= 5) throw bad('وصلت للحد اليومي للشكاوى، حاول غداً');
  const id = await c.db.tx(async t => {
    const cid = (await t.query('INSERT INTO complaints(customer_id, order_id, merchant_id, subject, details) VALUES ($1,$2,$3,$4,$5) RETURNING id', [cust.id, b.order_id || null, merchantId, b.subject, b.details])).rows[0].id;
    for (const uid of await staffIds(c)) await t.query(`INSERT INTO notifications(user_id, type, title, body, entity, entity_id) VALUES ($1,'complaint_new',$2,$3,'complaint',$4)`,
      [uid, 'شكوى جديدة' + (orderNo ? ' — طلب ' + orderNo : ''), b.subject, cid]);
    return cid as string;
  }, { userId: c.user!.id });
  return { id };
});

route('GET', '/complaints', B, async (c) => ({
  complaints: (await c.db.query(`SELECT cp.id, cp.subject, cp.details, cp.status, cp.resolution, cp.created_at, cp.resolved_at, o.order_number
    FROM complaints cp JOIN customers cu ON cu.id = cp.customer_id LEFT JOIN orders o ON o.id = cp.order_id WHERE cu.user_id = $1 ORDER BY cp.created_at DESC LIMIT 100`, [c.user!.id])).rows,
}));

// ---------- الإدارة ----------
route('GET', '/admin/complaints', S, async (c) => {
  const st = c.url.searchParams.get('status');
  const rows = (await c.db.query(`SELECT cp.id, cp.subject, cp.details, cp.status, cp.resolution, cp.created_at, cp.resolved_at, o.order_number, o.id AS order_id, m.shop_name,
      u.full_name AS customer_name, u.phone AS customer_phone, h.full_name AS handled_by_name
    FROM complaints cp JOIN customers cu ON cu.id = cp.customer_id JOIN users u ON u.id = cu.user_id LEFT JOIN orders o ON o.id = cp.order_id
    LEFT JOIN merchants m ON m.id = cp.merchant_id LEFT JOIN users h ON h.id = cp.handled_by
    WHERE ($1::text IS NULL OR cp.status = $1) ORDER BY (cp.status IN ('open','in_progress')) DESC, cp.created_at DESC LIMIT 200`, [st && ['open', 'in_progress', 'resolved', 'rejected'].includes(st) ? st : null])).rows;
  return { complaints: rows };
});

route('PATCH', '/admin/complaints/:id', S, async (c) => {
  if (!/^[0-9a-f-]{36}$/i.test(c.params.id)) throw notFound('الشكوى غير موجودة');
  const b = z.object({ status: z.enum(['in_progress', 'resolved', 'rejected']), resolution: z.string().trim().max(2000).optional() }).parse(c.body);
  if (FINAL.includes(b.status) && (b.resolution || '').length < 3) throw bad('اكتب رداً/قراراً للعميل');
  await c.db.tx(async t => {
    const cp = (await t.query(`SELECT cp.id, cp.status, cp.subject, cu.user_id AS buyer_user FROM complaints cp JOIN customers cu ON cu.id = cp.customer_id WHERE cp.id = $1 FOR UPDATE`, [c.params.id])).rows[0];
    if (!cp) throw notFound('الشكوى غير موجودة');
    if (FINAL.includes(cp.status)) throw bad('الشكوى مغلقة ولا يمكن تعديلها');
    await t.query(`UPDATE complaints SET status = $2, resolution = COALESCE($3, resolution), handled_by = $4, resolved_at = CASE WHEN $2 = ANY($5::text[]) THEN now() ELSE NULL END WHERE id = $1`,
      [cp.id, b.status, b.resolution || null, c.user!.id, FINAL]);
    await t.query('INSERT INTO audit_logs(actor_id, action, entity, entity_id, new_data) VALUES ($1,$2,$3,$4,$5)', [c.user!.id, 'complaint.' + b.status, 'complaint', cp.id, { status: b.status }]);
    const label = b.status === 'in_progress' ? 'قيد المعالجة' : b.status === 'resolved' ? 'تم حلها' : 'تم رفضها';
    await t.query(`INSERT INTO notifications(user_id, type, title, body, entity, entity_id) VALUES ($1,'complaint_update',$2,$3,'complaint',$4)`,
      [cp.buyer_user, 'تحديث على شكواك: ' + label, FINAL.includes(b.status) ? b.resolution : cp.subject, cp.id]);
  }, { userId: c.user!.id });
  return { ok: true };
});
