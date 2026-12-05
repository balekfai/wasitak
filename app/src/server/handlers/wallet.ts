// الدفع الإلكتروني (تحويل لمحفظة/حساب وسيطك): العميل يحوّل ثم يرسل إثباتاً (رقم العملية + صورة اختيارية)،
// والإدارة (payments.manage) تؤكد أو ترفض. بعد التأكيد فقط يتقدم الطلب (يفرض ذلك مشغّل في القاعدة).
import { z } from 'zod';
import crypto from 'node:crypto';
import { route, HttpError, bad, notFound, type Ctx } from '../core.js';
import { saveImage } from '../storage.js';

const B = { roles: ['buyer'] };
const M = { perm: 'payments.manage' };
const isId = (s: string) => /^[0-9a-f-]{36}$/i.test(s);

const usersWith = async (c: Ctx, perm: string) => (await c.db.query(
  `SELECT DISTINCT u.id FROM users u JOIN role_permissions rp ON rp.role_id = u.role_id JOIN permissions p ON p.id = rp.permission_id WHERE p.code = $1 AND u.status = 'active'`, [perm])).rows.map((r: any) => r.id as string);

async function ownOrder(c: Ctx, id: string) {
  if (!isId(id)) throw notFound('الطلب غير موجود');
  const o = (await c.db.query(`SELECT o.id, o.order_number, o.status, o.total, o.currency, o.payment_method FROM orders o JOIN customers cu ON cu.id = o.customer_id WHERE o.id = $1 AND cu.user_id = $2`, [id, c.user!.id])).rows[0];
  if (!o) throw notFound('الطلب غير موجود');
  return o;
}

// ---------- المشتري ----------
route('GET', '/orders/:id/payment', B, async (c) => {
  const o = await ownOrder(c, c.params.id);
  if (o.payment_method === 'cod') return { method: 'cod', method_name: 'الدفع عند الاستلام', status: null };
  const pay = (await c.db.query(`SELECT id, status, amount, currency FROM payments WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1`, [o.id])).rows[0];
  const name = (await c.db.query('SELECT name_ar FROM payment_methods WHERE code = $1', [o.payment_method])).rows[0]?.name_ar;
  const accounts = (await c.db.query(`SELECT account_name, account_number, instructions FROM payment_accounts WHERE method = $1 AND is_active ORDER BY created_at`, [o.payment_method])).rows;
  const proofs = (await c.db.query(`SELECT id, status, reference, sender_name, reject_reason, receipt_url, submitted_at FROM payment_proofs WHERE order_id = $1 ORDER BY submitted_at DESC`, [o.id])).rows;
  const open = proofs.some((p: any) => p.status === 'submitted');
  return { method: o.payment_method, method_name: name, status: pay?.status, amount: pay?.amount, currency: pay?.currency, accounts, proofs,
    can_submit: pay?.status === 'pending' && o.status !== 'cancelled' && !open && proofs.length < 5 };
});

// رفع صورة الإيصال: جسم ثنائي خام، نوع وحجم محققان
route('POST', '/uploads/receipt', B, async (c) => {
  const buf = Buffer.from(await c.req.arrayBuffer());
  if (buf.length === 0) throw bad('لا يوجد ملف');
  if (buf.length > 5 * 1024 * 1024) throw new HttpError(413, 'الصورة أكبر من 5 ميغابايت');
  return { url: await saveImage(buf, crypto.randomBytes(12).toString('hex')) };
}, { raw: true });

route('POST', '/orders/:id/payment-proof', B, async (c) => {
  const o = await ownOrder(c, c.params.id);
  const b = z.object({
    sender_name: z.string().trim().min(2, 'اكتب اسم المحوِّل').max(80),
    sender_phone: z.string().trim().regex(/^[0-9+\s-]{6,20}$/, 'رقم الهاتف غير صالح').optional().or(z.literal('')),
    reference: z.string().trim().min(4, 'رقم العملية قصير').max(40).regex(/^[A-Za-z0-9٠-٩_\-/ ]+$/, 'رقم العملية يحوي رموزاً غير مسموحة'),
    receipt_url: z.string().regex(/^\/uploads\/[A-Za-z0-9._-]+$/, 'رابط الإيصال غير صالح').optional().or(z.literal('')),
  }).parse(c.body);
  if (o.payment_method === 'cod') throw bad('هذا الطلب بالدفع عند الاستلام');
  if (o.status === 'cancelled') throw bad('الطلب ملغى');
  const pay = (await c.db.query(`SELECT id, status FROM payments WHERE order_id = $1 ORDER BY created_at DESC LIMIT 1`, [o.id])).rows[0];
  if (!pay || pay.status !== 'pending') throw bad('تم تأكيد دفع هذا الطلب مسبقاً');
  const proofs = (await c.db.query(`SELECT status FROM payment_proofs WHERE order_id = $1`, [o.id])).rows;
  if (proofs.some((p: any) => p.status === 'submitted')) throw bad('إثباتك قيد المراجعة، سنؤكد الدفع قريباً');
  if (proofs.length >= 5) throw bad('وصلت للحد الأقصى من المحاولات، تواصل مع الإدارة');
  if ((await c.db.query(`SELECT 1 FROM payment_proofs WHERE method = $1 AND lower(reference) = lower($2) AND status IN ('submitted','confirmed')`, [o.payment_method, b.reference])).rows.length) throw bad('رقم العملية هذا مسجّل مسبقاً');
  const id = await c.db.tx(async t => {
    const pid = (await t.query(`INSERT INTO payment_proofs(payment_id, order_id, method, sender_name, sender_phone, reference, receipt_url) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [pay.id, o.id, o.payment_method, b.sender_name, b.sender_phone || null, b.reference, b.receipt_url || null])).rows[0].id;
    for (const uid of await usersWith(c, 'payments.manage')) await t.query(`INSERT INTO notifications(user_id, type, title, body, entity, entity_id) VALUES ($1,'payment_proof',$2,$3,'payment_proof',$4)`,
      [uid, 'إثبات دفع جديد — طلب ' + o.order_number, `رقم العملية ${b.reference}`, pid]);
    return pid as string;
  }, { userId: c.user!.id });
  return { id };
});

// ---------- الإدارة: المراجعة ----------
route('GET', '/admin/payment-proofs', M, async (c) => {
  const st = c.url.searchParams.get('status') || 'submitted';
  return { proofs: (await c.db.query(`SELECT pp.id, pp.status, pp.method, pm.name_ar AS method_name, pp.sender_name, pp.sender_phone, pp.reference, pp.receipt_url, pp.reject_reason, pp.submitted_at, pp.reviewed_at,
      o.id AS order_id, o.order_number, o.status AS order_status, p.amount, p.currency, u.full_name AS buyer_name, u.phone AS buyer_phone
    FROM payment_proofs pp JOIN payments p ON p.id = pp.payment_id JOIN orders o ON o.id = pp.order_id JOIN payment_methods pm ON pm.code = pp.method
    JOIN customers cu ON cu.id = o.customer_id JOIN users u ON u.id = cu.user_id
    WHERE ($1 = 'all' OR pp.status = $1) ORDER BY pp.submitted_at DESC LIMIT 200`, [['submitted', 'confirmed', 'rejected', 'all'].includes(st) ? st : 'submitted'])).rows };
});

route('POST', '/admin/payment-proofs/:id/confirm', M, async (c) => {
  if (!isId(c.params.id)) throw notFound('الإثبات غير موجود');
  await c.db.tx(async t => {
    const pr = (await t.query(`SELECT pp.id, pp.status, pp.payment_id, pp.order_id, o.order_number, o.status AS order_status, cu.user_id AS buyer_user
      FROM payment_proofs pp JOIN orders o ON o.id = pp.order_id JOIN customers cu ON cu.id = o.customer_id WHERE pp.id = $1 FOR UPDATE OF pp`, [c.params.id])).rows[0];
    if (!pr) throw notFound('الإثبات غير موجود');
    if (pr.status !== 'submitted') throw bad('تمت مراجعة هذا الإثبات مسبقاً');
    if (pr.order_status === 'cancelled') throw bad('الطلب ملغى: ارفض الإثبات وأعد المبلغ للعميل');
    const upd = await t.query(`UPDATE payments SET status = 'collected', collected_by = $2, collected_at = now() WHERE id = $1 AND status = 'pending'`, [pr.payment_id, c.user!.id]);
    if (!upd.rowCount) throw bad('حالة الدفع لا تسمح بالتأكيد');
    await t.query(`UPDATE payment_proofs SET status = 'confirmed', reviewed_by = $2, reviewed_at = now() WHERE id = $1`, [pr.id, c.user!.id]);
    await t.query('INSERT INTO audit_logs(actor_id, action, entity, entity_id, new_data) VALUES ($1,$2,$3,$4,$5)', [c.user!.id, 'payment.confirm', 'payment_proof', pr.id, { order: pr.order_number }]);
    await t.query(`INSERT INTO notifications(user_id, type, title, body, entity, entity_id) VALUES ($1,'payment_confirmed',$2,$3,'order',$4)`, [pr.buyer_user, 'تم تأكيد دفعك', `طلبك ${pr.order_number} مدفوع وسيبدأ تجهيزه`, pr.order_id]);
    for (const m of (await t.query(`SELECT DISTINCT m.user_id FROM order_items i JOIN merchants m ON m.id = i.merchant_id WHERE i.order_id = $1`, [pr.order_id])).rows)
      await t.query(`INSERT INTO notifications(user_id, type, title, body, entity, entity_id) VALUES ($1,'order_paid',$2,$3,'order',$4)`, [m.user_id, 'تم تأكيد الدفع الإلكتروني', `الطلب ${pr.order_number} مدفوع، يمكنك البدء بالتجهيز`, pr.order_id]);
  }, { userId: c.user!.id });
  return { ok: true };
});

route('POST', '/admin/payment-proofs/:id/reject', M, async (c) => {
  if (!isId(c.params.id)) throw notFound('الإثبات غير موجود');
  const b = z.object({ reason: z.string().trim().min(3, 'اكتب سبب الرفض').max(300) }).parse(c.body);
  await c.db.tx(async t => {
    const pr = (await t.query(`SELECT pp.id, pp.status, pp.order_id, o.order_number, cu.user_id AS buyer_user FROM payment_proofs pp JOIN orders o ON o.id = pp.order_id JOIN customers cu ON cu.id = o.customer_id WHERE pp.id = $1 FOR UPDATE OF pp`, [c.params.id])).rows[0];
    if (!pr) throw notFound('الإثبات غير موجود');
    if (pr.status !== 'submitted') throw bad('تمت مراجعة هذا الإثبات مسبقاً');
    await t.query(`UPDATE payment_proofs SET status = 'rejected', reject_reason = $2, reviewed_by = $3, reviewed_at = now() WHERE id = $1`, [pr.id, b.reason, c.user!.id]);
    await t.query('INSERT INTO audit_logs(actor_id, action, entity, entity_id, new_data) VALUES ($1,$2,$3,$4,$5)', [c.user!.id, 'payment.reject', 'payment_proof', pr.id, { order: pr.order_number, reason: b.reason }]);
    await t.query(`INSERT INTO notifications(user_id, type, title, body, entity, entity_id) VALUES ($1,'payment_rejected',$2,$3,'order',$4)`, [pr.buyer_user, 'تعذّر تأكيد دفعك', `${b.reason} — أعد إرسال الإثبات من صفحة الطلب ${pr.order_number}`, pr.order_id]);
  }, { userId: c.user!.id });
  return { ok: true };
});

// ---------- الإدارة: حسابات الاستلام وتفعيل الطرق ----------
route('GET', '/admin/payment-accounts', M, async (c) => ({
  methods: (await c.db.query(`SELECT code, name_ar, is_enabled FROM payment_methods WHERE code <> 'cod' ORDER BY code`)).rows,
  accounts: (await c.db.query(`SELECT id, method, account_name, account_number, instructions, is_active FROM payment_accounts ORDER BY created_at`)).rows,
}));

const acct = z.object({ account_name: z.string().trim().min(2).max(100), account_number: z.string().trim().min(3).max(60), instructions: z.string().trim().max(500).optional().or(z.literal('')) });
route('POST', '/admin/payment-accounts', M, async (c) => {
  const b = acct.extend({ method: z.string().min(2).max(30) }).parse(c.body);
  if (b.method === 'cod' || !(await c.db.query('SELECT 1 FROM payment_methods WHERE code = $1', [b.method])).rows.length) throw bad('طريقة دفع غير صالحة');
  const id = (await c.db.tx(async t => {
    const r = (await t.query('INSERT INTO payment_accounts(method, account_name, account_number, instructions) VALUES ($1,$2,$3,$4) RETURNING id', [b.method, b.account_name, b.account_number, b.instructions || null])).rows[0].id;
    await t.query('INSERT INTO audit_logs(actor_id, action, entity, entity_id, new_data) VALUES ($1,$2,$3,$4,$5)', [c.user!.id, 'payment_account.create', 'payment_account', r, { method: b.method }]);
    return r;
  }, { userId: c.user!.id })) as string;
  return { id };
});

route('PATCH', '/admin/payment-accounts/:id', M, async (c) => {
  if (!isId(c.params.id)) throw notFound('الحساب غير موجود');
  const b = acct.partial().extend({ is_active: z.boolean().optional() }).parse(c.body);
  await c.db.tx(async t => {
    const a = (await t.query('SELECT a.id, a.method, a.is_active, pm.is_enabled FROM payment_accounts a JOIN payment_methods pm ON pm.code = a.method WHERE a.id = $1 FOR UPDATE OF a', [c.params.id])).rows[0];
    if (!a) throw notFound('الحساب غير موجود');
    if (b.is_active === false && a.is_active && a.is_enabled && Number((await t.query('SELECT count(*) AS n FROM payment_accounts WHERE method = $1 AND is_active AND id <> $2', [a.method, a.id])).rows[0].n) === 0)
      throw bad('هذا آخر حساب فعّال لطريقة مفعّلة: عطّل الطريقة أولاً');
    await t.query(`UPDATE payment_accounts SET account_name = COALESCE($2, account_name), account_number = COALESCE($3, account_number), instructions = CASE WHEN $4::boolean THEN $5 ELSE instructions END, is_active = COALESCE($6, is_active) WHERE id = $1`,
      [a.id, b.account_name ?? null, b.account_number ?? null, b.instructions !== undefined, b.instructions || null, b.is_active ?? null]);
    await t.query('INSERT INTO audit_logs(actor_id, action, entity, entity_id, new_data) VALUES ($1,$2,$3,$4,$5)', [c.user!.id, 'payment_account.update', 'payment_account', a.id, { is_active: b.is_active }]);
  }, { userId: c.user!.id });
  return { ok: true };
});

route('POST', '/admin/payment-methods/:code/enable', M, async (c) => {
  const b = z.object({ enabled: z.boolean() }).parse(c.body);
  const m = (await c.db.query(`SELECT code, readiness FROM payment_methods WHERE code = $1`, [c.params.code])).rows[0];
  if (!m || m.code === 'cod') throw notFound('طريقة الدفع غير موجودة');
  if (b.enabled && !(await c.db.query('SELECT 1 FROM payment_accounts WHERE method = $1 AND is_active', [m.code])).rows.length) throw bad('أضف حساب استلام فعّالاً لهذه الطريقة أولاً');
  await c.db.tx(async t => {
    await t.query('UPDATE payment_methods SET is_enabled = $2 WHERE code = $1', [m.code, b.enabled]);
    await t.query('INSERT INTO audit_logs(actor_id, action, entity, entity_id, new_data) VALUES ($1,$2,$3,$4,$5)', [c.user!.id, b.enabled ? 'payment_method.enable' : 'payment_method.disable', 'payment_method', m.code, {}]);
  }, { userId: c.user!.id });
  return { ok: true };
});
