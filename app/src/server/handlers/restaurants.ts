import { z } from 'zod';
import { route, bad, notFound } from '../core.js';

// ================= المطاعم =================
// وحدة «المطاعم» معطّلة حتى يفعّلها المدير من إدارة الوحدات. العمولة تُخصم من المطعم عند التسليم
// ولا علاقة لها بزيادة 20% على التجار.

route('GET', '/public/modules', 'none', async (c) => {
  const on = (await c.db.query("SELECT module_enabled('restaurants') AS on")).rows[0].on;
  return { restaurants: !!on };
});

// قائمة المطاعم ونسبة كل مطعم الفعّالة وإجمالي عمولته
route('GET', '/admin/restaurants', { perm: 'restaurants.review' }, async (c) => {
  const rows = (await c.db.query(`SELECT m.id, m.shop_name, m.status, m.is_open, m.prep_minutes, m.created_at, u.full_name, u.phone, g.name_ar AS governorate,
      COALESCE((SELECT percent FROM restaurant_commission_rules r WHERE r.is_active AND r.merchant_id = m.id),
               (SELECT percent FROM restaurant_commission_rules r WHERE r.is_active AND r.merchant_id IS NULL), 0) AS commission_percent,
      EXISTS (SELECT 1 FROM restaurant_commission_rules r WHERE r.is_active AND r.merchant_id = m.id) AS custom_rate,
      (SELECT count(*)::int FROM products p WHERE p.merchant_id = m.id) AS products,
      COALESCE((SELECT sum(l.amount) FROM platform_ledger l JOIN order_items i ON i.id = l.order_item_id WHERE l.kind = 'restaurant_commission' AND i.merchant_id = m.id), 0) AS commission_total
      FROM merchants m JOIN users u ON u.id = m.user_id LEFT JOIN governorates g ON g.id = m.governorate_id
      WHERE m.kind = 'restaurant' ORDER BY m.created_at DESC LIMIT 300`)).rows;
  return { restaurants: rows };
});

route('GET', '/admin/restaurants/commission', { perm: 'restaurants.manage' }, async (c) => {
  const q = (s: string) => c.db.query(s).then(r => r.rows);
  const global = (await q('SELECT id, percent, created_at FROM restaurant_commission_rules WHERE is_active AND merchant_id IS NULL'))[0] || null;
  const overrides = await q(`SELECT r.id, r.merchant_id, r.percent, r.created_at, m.shop_name FROM restaurant_commission_rules r JOIN merchants m ON m.id = r.merchant_id WHERE r.is_active ORDER BY m.shop_name`);
  const history = await q(`SELECT r.id, r.percent, r.is_active, r.created_at, m.shop_name, u.full_name AS by FROM restaurant_commission_rules r
      LEFT JOIN merchants m ON m.id = r.merchant_id LEFT JOIN users u ON u.id = r.created_by ORDER BY r.created_at DESC LIMIT 40`);
  const earned = await q(`SELECT currency, sum(amount) AS total FROM platform_ledger WHERE kind = 'restaurant_commission' GROUP BY currency`);
  return { global, overrides, history, earned };
});

// تعديل النسبة العامة (بدون merchant_id) أو نسبة مطعم بعينه؛ التغيير يسري على الطلبات الجديدة فقط
route('POST', '/admin/restaurants/commission', { perm: 'restaurants.manage' }, async (c) => {
  const b = z.object({ merchant_id: z.string().uuid().nullish(), percent: z.number().min(0).max(50) }).parse(c.body);
  if (b.merchant_id) {
    const m = (await c.db.query("SELECT 1 FROM merchants WHERE id = $1 AND kind = 'restaurant'", [b.merchant_id])).rows[0];
    if (!m) throw notFound('المطعم غير موجود');
  }
  await c.db.tx(async t => {
    await t.query('UPDATE restaurant_commission_rules SET is_active = false WHERE is_active AND merchant_id IS NOT DISTINCT FROM $1::uuid', [b.merchant_id ?? null]);
    await t.query('INSERT INTO restaurant_commission_rules(merchant_id, percent, created_by) VALUES ($1, $2, $3)', [b.merchant_id ?? null, b.percent, c.user!.id]);
  }, { userId: c.user!.id });
  return { ok: true };
});

// إزالة نسبة خاصة بمطعم ليعود للنسبة العامة
route('POST', '/admin/restaurants/commission/reset', { perm: 'restaurants.manage' }, async (c) => {
  const b = z.object({ merchant_id: z.string().uuid() }).parse(c.body);
  const r = await c.db.tx(t => t.query('UPDATE restaurant_commission_rules SET is_active = false WHERE is_active AND merchant_id = $1', [b.merchant_id]), { userId: c.user!.id });
  if (!r.rowCount) throw bad('لا توجد نسبة خاصة لهذا المطعم');
  return { ok: true };
});
