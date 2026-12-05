// اختبار تكاملي: موقع التسليم + عنوان المندوب + دعم الموقع + مراسلة الطلب (قاعدة بيانات حقيقية، بدون VAPID).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import path from 'node:path';

const DB = 'wasitak_pay_it';
process.env.DATABASE_URL = `postgres://postgres@127.0.0.1:5432/${DB}`;
process.env.WASITAK_LOCAL_DRIVER = '1';
process.env.UPLOAD_DIR = '/tmp/wasitak-pay-uploads';
delete process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PRIVATE_KEY;

const { dispatch } = await import('../src/server/index');
const { getDb } = await import('../src/server/db');
const { hashPassword } = await import('../src/server/core');

class Client {
  cookie = '';
  async call(method: string, url: string, body?: any) {
    const h: Record<string, string> = { cookie: this.cookie, 'x-requested-with': 'wasitak' };
    if (body !== undefined) h['content-type'] = 'application/json';
    const res = await dispatch(new Request('http://x' + url, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined }));
    const ws = (res.headers.getSetCookie?.() || []).find(s => s.startsWith('ws_session='));
    if (ws) this.cookie = ws.split(';')[0];
    const text = await res.text(); let j: any = {}; try { j = JSON.parse(text); } catch {}
    return { status: res.status, body: j };
  }
  async login(phone: string, pw: string) { const r = await this.call('POST', '/api/auth/login', { identifier: phone, password: pw }); assert.equal(r.status, 200, JSON.stringify(r.body)); }
}
const PW = 'Pay#12345';
let db: any; const admin = new Client(), buyer = new Client(), buyer2 = new Client(), agent = new Client(), agent2 = new Client();
const ids: Record<string, string> = {};
const key = () => 'k-' + crypto.randomBytes(6).toString('hex');

const placeOrder = async (extra: any = {}) => {
  const r = await buyer.call('POST', '/api/orders', { items: [{ variant_id: ids.variant, qty: 1 }], governorate_id: ids.sanaa, area_id: ids.area, name: 'أحمد', phone: '+967711000111', address: 'حارة الضباط، بجوار مسجد الرحمة', payment_method: 'cod', idempotency_key: key(), ...extra });
  assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.order.id as string;
};
const toReady = async (oid: string) => { for (const to of ['confirmed', 'preparing', 'ready_for_delivery']) assert.equal((await admin.call('POST', `/api/admin/orders/${oid}/status`, { to })).status, 200); };

before(async () => {
  execSync(`bash ${path.resolve('../db/rebuild_test_db.sh')} ${DB}`, { stdio: 'pipe' });
  db = await getDb(); const hash = await hashPassword(PW);
  const mk = async (role: string, name: string, phone: string) => (await db.query(
    `INSERT INTO users(role_id, full_name, phone, password_hash) SELECT id,$1,$2,$3 FROM roles WHERE code=$4 RETURNING id`, [name, phone, hash, role])).rows[0].id;
  ids.admin = await mk('super_admin', 'مدير', '+967700000001'); ids.mUser = await mk('merchant', 'تاجر', '+967700000002');
  ids.buyerU = await mk('buyer', 'مشتري', '+967700000003'); ids.agentU = await mk('delivery_agent', 'مندوب', '+967700000004');
  ids.buyer2U = await mk('buyer', 'مشتري آخر', '+967700000005'); ids.agent2U = await mk('delivery_agent', 'مندوب آخر', '+967700000006');
  ids.sanaa = (await db.query(`SELECT id FROM governorates WHERE name_ar='صنعاء'`)).rows[0].id;
  const dist = (await db.query(`INSERT INTO districts(governorate_id, name_ar) VALUES ($1,'مديرية الاختبار') RETURNING id`, [ids.sanaa])).rows[0].id;
  ids.areaName = 'حي الجامعة';
  ids.area = (await db.query(`INSERT INTO areas(district_id, kind, name_ar) VALUES ($1,'neighborhood',$2) RETURNING id`, [dist, ids.areaName])).rows[0].id;
  await db.query(`INSERT INTO merchants(user_id, shop_name, governorate_id, default_currency, status) VALUES ($1,'متجر الاختبار',$2,'YER','approved')`, [ids.mUser, ids.sanaa]);
  for (const u of [ids.buyerU, ids.buyer2U]) await db.query(`INSERT INTO customers(user_id, governorate_id) VALUES ($1,$2)`, [u, ids.sanaa]);
  for (const u of [ids.agentU, ids.agent2U]) await db.query(`INSERT INTO delivery_agents(user_id) VALUES ($1)`, [u]);
  await db.query(`INSERT INTO delivery_zones(governorate_id, fee, currency) VALUES ($1, 1000, 'YER')`, [ids.sanaa]);
  const m = (await db.query('SELECT id FROM merchants WHERE user_id=$1', [ids.mUser])).rows[0].id;
  const cat = (await db.query(`SELECT id FROM categories WHERE slug='men-summer'`)).rows[0].id;
  await db.tx(async (t: any) => {
    const p = (await t.query(`INSERT INTO products(merchant_id, category_id, name_ar, description, merchant_price, currency, status) VALUES ($1,$2,'قميص','قطن',4000,'YER','pending_review') RETURNING id`, [m, cat])).rows[0];
    await t.query('INSERT INTO product_images(product_id, url) VALUES ($1,$2)', [p.id, '/uploads/x.png']);
    const v = (await t.query(`INSERT INTO product_variants(product_id, options) VALUES ($1,'{}') RETURNING id`, [p.id])).rows[0];
    await t.query('INSERT INTO inventory(variant_id, quantity) VALUES ($1,500)', [v.id]);
    await t.query('SELECT approve_product($1,$2)', [p.id, ids.admin]); ids.variant = v.id;
  }, { userId: ids.admin });
  ids.accU = await mk('accountant', 'محاسب', '+967700000007');
  await admin.login('+967700000001', PW); await buyer.login('+967700000003', PW); await agent.login('+967700000004', PW);
  await buyer2.login('+967700000005', PW); await agent2.login('+967700000006', PW);
  assert.equal((await agent.call('POST', '/api/agent/availability', { available: true, governorate_id: ids.sanaa })).status, 200);
});


const sup = new Client(), merchant = new Client();
const good = { subject: 'المنتج وصل ناقصاً', details: 'استلمت الطلب وكان ينقصه قطعة واحدة من الطلب' };


const acc = new Client();
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
const rawUpload = async (cl: Client, url: string, buf: Buffer) => { const r = await dispatch(new Request('http://x' + url, { method: 'POST', headers: { cookie: cl.cookie, 'x-requested-with': 'wasitak', 'content-type': 'application/octet-stream' }, body: new Uint8Array(buf) })); return { status: r.status, body: JSON.parse(await r.text()) }; };
const proof = { sender_name: 'أحمد علي', sender_phone: '+967711000111', reference: 'KR-884412' };

test('إعداد الإدارة: لا تفعيل بلا حساب، حساب الاستلام، وطريقة جديدة تظهر للعميل', async () => {
  await acc.login('+967700000007', PW); await merchant.login('+967700000002', PW);
  assert.equal((await buyer.call('GET', '/api/public/payment-methods')).body.methods.map((m: any) => m.code).join(), 'cod', 'فقط الدفع عند الاستلام افتراضياً');
  assert.equal((await buyer.call('GET', '/api/admin/payment-accounts')).status, 403); assert.equal((await merchant.call('GET', '/api/admin/payment-accounts')).status, 403);
  assert.equal((await acc.call('POST', '/api/admin/payment-methods/kuraimi/enable', { enabled: true })).status, 400, 'لا تفعيل بلا حساب');
  assert.equal((await acc.call('POST', '/api/admin/payment-accounts', { method: 'cod', account_name: 'س', account_number: '123' })).status, 400);
  assert.equal((await acc.call('POST', '/api/admin/payment-methods/cod/enable', { enabled: false })).status, 404, 'لا تعطيل للدفع عند الاستلام');
  const a = await acc.call('POST', '/api/admin/payment-accounts', { method: 'kuraimi', account_name: 'وسيطك للتجارة', account_number: '3001234567', instructions: 'ضع رقم الطلب في الملاحظة' }); assert.equal(a.status, 200, JSON.stringify(a.body)); ids.acct = a.body.id;
  assert.equal((await acc.call('POST', '/api/admin/payment-methods/kuraimi/enable', { enabled: true })).status, 200);
  assert.equal((await acc.call('PATCH', `/api/admin/payment-accounts/${ids.acct}`, { is_active: false })).status, 400, 'لا تعطيل آخر حساب لطريقة مفعّلة');
  const pm = (await buyer.call('GET', '/api/public/payment-methods')).body.methods; assert.deepEqual(pm.map((m: any) => m.code).sort(), ['cod', 'kuraimi']);
});

test('طلب بالمحفظة: يُقفل التقدم قبل الدفع، إثبات العميل، رفض ثم قبول، وتحديث المرحلة', async () => {
  const oid = await placeOrder({ payment_method: 'kuraimi' }); ids.w = oid;
  const info = await buyer.call('GET', `/api/orders/${oid}/payment`); assert.equal(info.status, 200);
  assert.equal(info.body.method, 'kuraimi'); assert.equal(info.body.status, 'pending'); assert.equal(info.body.accounts[0].account_number, '3001234567'); assert.equal(info.body.can_submit, true);
  assert.equal((await buyer2.call('GET', `/api/orders/${oid}/payment`)).status, 404);
  // لا تقدّم قبل الدفع (إدارة)
  const blocked = await admin.call('POST', `/api/admin/orders/${oid}/status`, { to: 'confirmed' }); assert.equal(blocked.status >= 400, true, 'مقفول قبل الدفع'); assert.match(JSON.stringify(blocked.body), /الدفع الإلكتروني/);
  // إثبات: تحقق
  assert.equal((await buyer.call('POST', `/api/orders/${oid}/payment-proof`, { ...proof, reference: 'ab' })).status, 400);
  assert.equal((await buyer.call('POST', `/api/orders/${oid}/payment-proof`, { ...proof, receipt_url: 'http://evil.com/x.png' })).status, 400);
  assert.equal((await buyer2.call('POST', `/api/orders/${oid}/payment-proof`, proof)).status, 404);
  assert.equal((await new Client().call('POST', `/api/orders/${oid}/payment-proof`, proof)).status, 401);
  // رفع إيصال حقيقي
  const up = await rawUpload(buyer, '/api/uploads/receipt', PNG); assert.equal(up.status, 200, JSON.stringify(up.body)); assert.match(up.body.url, /^\/uploads\//);
  assert.equal((await rawUpload(buyer, '/api/uploads/receipt', Buffer.from('not an image'))).status >= 400, true, 'ملف ليس صورة');
  assert.equal((await rawUpload(agent, '/api/uploads/receipt', PNG)).status, 403, 'المندوب لا يرفع إيصالاً');
  const s1 = await buyer.call('POST', `/api/orders/${oid}/payment-proof`, { ...proof, receipt_url: up.body.url }); assert.equal(s1.status, 200, JSON.stringify(s1.body));
  assert.equal((await buyer.call('POST', `/api/orders/${oid}/payment-proof`, { ...proof, reference: 'XX-99999' })).status, 400, 'إثبات واحد قيد المراجعة');
  const n = (await db.query(`SELECT user_id FROM notifications WHERE type='payment_proof' AND entity_id=$1`, [s1.body.id])).rows.map((r: any) => r.user_id); assert.ok(n.includes(ids.admin) && n.includes(ids.accU), 'الإدارة والمحاسب يُشعَرون');
  // مراجعة: صلاحيات
  assert.equal((await buyer.call('GET', '/api/admin/payment-proofs')).status, 403);
  const q = await acc.call('GET', '/api/admin/payment-proofs'); const it = q.body.proofs.find((x: any) => x.id === s1.body.id); assert.ok(it); assert.equal(it.buyer_name, 'مشتري'); assert.equal(Number(it.amount) > 0, true); assert.ok(it.receipt_url);
  // رفض
  assert.equal((await acc.call('POST', `/api/admin/payment-proofs/${s1.body.id}/reject`, { reason: '' })).status, 400);
  assert.equal((await acc.call('POST', `/api/admin/payment-proofs/${s1.body.id}/reject`, { reason: 'المبلغ المحوّل أقل من المطلوب' })).status, 200);
  assert.equal((await acc.call('POST', `/api/admin/payment-proofs/${s1.body.id}/confirm`, {})).status, 400, 'لا تأكيد بعد المراجعة');
  const after = await buyer.call('GET', `/api/orders/${oid}/payment`); assert.equal(after.body.can_submit, true); assert.equal(after.body.proofs[0].status, 'rejected'); assert.match(after.body.proofs[0].reject_reason, /أقل/);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM notifications WHERE type='payment_rejected' AND user_id=$1`, [ids.buyerU])).rows[0].n, 1);
  // رقم العملية المرفوضة يمكن إعادة استخدامه، لكن المقبول لا
  const s2 = await buyer.call('POST', `/api/orders/${oid}/payment-proof`, proof); assert.equal(s2.status, 200, JSON.stringify(s2.body));
  const o2 = await placeOrder({ payment_method: 'kuraimi' });
  assert.equal((await buyer.call('POST', `/api/orders/${o2}/payment-proof`, proof)).status, 400, 'رقم عملية مستخدم في إثبات آخر');
  // تأكيد
  assert.equal((await acc.call('POST', `/api/admin/payment-proofs/${s2.body.id}/confirm`, {})).status, 200);
  const pay = (await db.query(`SELECT status, collected_by FROM payments WHERE order_id=$1`, [oid])).rows[0]; assert.equal(pay.status, 'collected'); assert.equal(pay.collected_by, ids.accU);
  assert.equal((await buyer.call('GET', `/api/orders/${oid}/payment`)).body.can_submit, false);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM notifications WHERE type='payment_confirmed' AND user_id=$1`, [ids.buyerU])).rows[0].n, 1);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM notifications WHERE type='order_paid' AND user_id=$1`, [ids.mUser])).rows[0].n, 1, 'التاجر يُشعَر بتأكيد الدفع');
  assert.equal((await buyer.call('POST', `/api/orders/${oid}/payment-proof`, { ...proof, reference: 'ZZ-12345' })).status, 400, 'مدفوع مسبقاً');
  // يتقدم الآن، ولا إلغاء بعد الدفع
  for (const to of ['confirmed', 'preparing', 'ready_for_delivery']) assert.equal((await admin.call('POST', `/api/admin/orders/${oid}/status`, { to })).status, 200, to);
  const cancel = await buyer.call('POST', `/api/orders/${oid}/cancel`, {}); assert.equal(cancel.status >= 400, true, 'لا إلغاء بعد الدفع');
  assert.equal((await admin.call('POST', `/api/admin/orders/${oid}/status`, { to: 'cancelled' })).status >= 400, true);
  // أرقام المندوب: التوصيل والتسليم لا يعيدان تحصيل المبلغ
  assert.equal((await agent.call('POST', `/api/agent/orders/${oid}/claim`, {})).status, 200);
  assert.equal((await agent.call('POST', `/api/agent/orders/${oid}/status`, { to: 'out_for_delivery' })).status, 200);
  assert.equal((await agent.call('POST', `/api/agent/orders/${oid}/status`, { to: 'delivered' })).status, 200);
  const fin = (await db.query(`SELECT status, collected_by FROM payments WHERE order_id=$1`, [oid])).rows[0]; assert.equal(fin.collected_by, ids.accU, 'المحصِّل يبقى المحاسب لا المندوب');
  assert.equal(Number((await agent.call('GET', '/api/agent/orders')).body.collected.length), 0, 'لا مبلغ مُحصَّل في عهدة المندوب');
  // طلب غير مدفوع يُلغى بحرية (الدفعة تفشل)
  assert.equal((await buyer.call('POST', `/api/orders/${o2}/cancel`, {})).status, 200); assert.equal((await db.query(`SELECT status FROM payments WHERE order_id=$1`, [o2])).rows[0].status, 'failed');
  assert.equal((await buyer.call('POST', `/api/orders/${o2}/payment-proof`, { ...proof, reference: 'QQ-77777' })).status, 400, 'طلب ملغى');
  // طريقة معطّلة لا تُستخدم
  assert.equal((await acc.call('POST', '/api/admin/payment-methods/kuraimi/enable', { enabled: false })).status, 200);
  assert.equal((await buyer.call('POST', '/api/orders', { items: [{ variant_id: ids.variant, qty: 1 }], governorate_id: ids.sanaa, name: 'أحمد', phone: '+967711000111', address: 'حارة الضباط', payment_method: 'kuraimi', idempotency_key: key() })).status >= 400, true);
});

after(async () => { await db.close(); });
