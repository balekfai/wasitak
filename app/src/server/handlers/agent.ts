import { z } from 'zod';
import { route, bad, notFound, type Ctx } from '../core.js';

const R = { roles: ['delivery_agent'] };
async function agentId(c: Ctx) {
  const a = (await c.db.query('SELECT id FROM delivery_agents WHERE user_id = $1 AND is_active', [c.user!.id])).rows[0];
  if (!a) throw notFound('حساب المندوب غير فعال');
  return a.id as string;
}
async function assigned(c: Ctx, aid: string) {
  const o = (await c.db.query('SELECT id, status FROM orders WHERE id = $1 AND agent_id = $2', [c.params.id, aid])).rows[0];
  if (!o) throw notFound('الطلب غير موجود');   // لا يكشف طلبات غير مسندة
  return o;
}

route('GET', '/agent/orders', R, async (c) => {
  const aid = await agentId(c);
  const orders = (await c.db.query(`SELECT o.id, o.order_number, o.status, o.total, o.currency, o.recipient_name, o.recipient_phone, o.address_detail, o.delivery_notes, o.payment_method, o.created_at, o.delivered_at, o.dest_lat, o.dest_lng, g.name_ar AS governorate, ar.name_ar AS area,
      COALESCE((SELECT json_agg(json_build_object('name', i.product_name, 'qty', i.quantity)) FROM order_items i WHERE i.order_id = o.id), '[]'::json) AS items
      FROM orders o JOIN governorates g ON g.id = o.governorate_id LEFT JOIN areas ar ON ar.id = o.area_id WHERE o.agent_id = $1 ORDER BY (o.status IN ('ready_for_delivery','out_for_delivery')) DESC, o.created_at DESC LIMIT 100`, [aid])).rows;
  const collected = (await c.db.query(`SELECT p.currency, sum(p.amount) AS total FROM payments p JOIN orders o ON o.id = p.order_id WHERE o.agent_id = $1 AND p.status = 'collected' AND p.collected_by = $2 GROUP BY p.currency`, [aid, c.user!.id])).rows;
  return { orders, collected };
});

// المندوب يبدأ التوصيل ويؤكد التسليم فقط (باقي الحالات للموظفين)
route('POST', '/agent/orders/:id/status', R, async (c) => {
  const aid = await agentId(c); const o = await assigned(c, aid);
  const { to } = z.object({ to: z.enum(['out_for_delivery', 'delivered']) }).parse(c.body);
  if (to === 'out_for_delivery' && o.status !== 'ready_for_delivery') throw bad('الطلب غير جاهز للتوصيل بعد');
  if (to === 'delivered' && o.status !== 'out_for_delivery') throw bad('ابدأ التوصيل أولاً');
  await c.db.tx(t => t.query('SELECT change_order_status($1, $2::order_status, $3, $4)', [o.id, to, c.user!.id, to === 'delivered' ? 'تأكيد التسليم من المندوب' : 'بدء التوصيل']), { userId: c.user!.id });
  return { ok: true };
});

// تحديث الموقع: يقبله القيد في القاعدة فقط أثناء «خرج للتوصيل» وللمندوب المسند
route('POST', '/agent/orders/:id/location', R, async (c) => {
  const aid = await agentId(c); const o = await assigned(c, aid);
  const b = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().min(0).max(100000).optional() }).parse(c.body);
  await c.db.query('INSERT INTO agent_locations(order_id, agent_id, lat, lng, accuracy_m) VALUES ($1,$2,$3,$4,$5)', [o.id, aid, b.lat, b.lng, b.accuracy ?? null]);
  return { ok: true };
});

// ---------- التوفر والتوزيع التلقائي ----------
// المندوب يحدد بنفسه أنه «متواجد» وفي أي محافظة؛ يصله فقط طلبات محافظته، وأول من يقبل يستلم.
route('GET', '/agent/me', R, async (c) => {
  const a = (await c.db.query(`SELECT a.id, a.is_available, a.current_governorate_id, g.name_ar AS governorate
      FROM delivery_agents a LEFT JOIN governorates g ON g.id = a.current_governorate_id WHERE a.user_id = $1 AND a.is_active`, [c.user!.id])).rows[0];
  if (!a) throw notFound('حساب المندوب غير فعال');
  const governorates = (await c.db.query('SELECT id, name_ar FROM governorates WHERE is_active AND accepts_orders ORDER BY sort_order')).rows;
  return { agent: a, governorates };
});

route('POST', '/agent/availability', R, async (c) => {
  const aid = await agentId(c);
  const b = z.object({ available: z.boolean(), governorate_id: z.string().uuid().nullish() }).parse(c.body);
  if (b.available) {
    if (!b.governorate_id) throw bad('اختر المحافظة التي تتواجد فيها');
    const g = (await c.db.query('SELECT 1 FROM governorates WHERE id = $1 AND is_active AND accepts_orders', [b.governorate_id])).rows[0];
    if (!g) throw bad('المحافظة غير متاحة');
    await c.db.query('UPDATE delivery_agents SET is_available = true, current_governorate_id = $2, available_since = now() WHERE id = $1', [aid, b.governorate_id]);
  } else {
    await c.db.query('UPDATE delivery_agents SET is_available = false, available_since = NULL WHERE id = $1', [aid]);
  }
  return { ok: true };
});

// طلبات جاهزة للتوصيل في محافظة المندوب ولم يقبلها أحد
route('GET', '/agent/available-orders', R, async (c) => {
  const aid = await agentId(c);
  const rows = (await c.db.query(`SELECT o.id, o.order_number, o.total, o.currency, o.address_detail, o.created_at, o.dest_lat, o.dest_lng, g.name_ar AS governorate, ar.name_ar AS area,
      COALESCE((SELECT json_agg(json_build_object('name', i.product_name, 'qty', i.quantity)) FROM order_items i WHERE i.order_id = o.id), '[]'::json) AS items
      FROM orders o JOIN governorates g ON g.id = o.governorate_id LEFT JOIN areas ar ON ar.id = o.area_id JOIN delivery_agents a ON a.id = $1
      WHERE a.is_available AND o.agent_id IS NULL AND o.status = 'ready_for_delivery' AND o.governorate_id = a.current_governorate_id
      ORDER BY o.created_at LIMIT 50`, [aid])).rows;
  return { orders: rows };
});

// القبول ذرّي في القاعدة: أول مندوب ينجح، ومن بعده يُرفض
route('POST', '/agent/orders/:id/claim', R, async (c) => {
  const aid = await agentId(c);
  if (!/^[0-9a-f-]{36}$/i.test(c.params.id)) throw notFound('الطلب غير موجود');
  const ok = await c.db.tx(async t => (await t.query('SELECT claim_order($1, $2) AS ok', [c.params.id, aid])).rows[0].ok, { userId: c.user!.id });
  if (!ok) throw bad('سبقك مندوب آخر لهذا الطلب، أو أنه لم يعد متاحاً في محافظتك');
  return { ok: true };
});
