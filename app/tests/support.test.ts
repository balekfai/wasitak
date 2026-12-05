// اختبار تكاملي: موقع التسليم + عنوان المندوب + دعم الموقع + مراسلة الطلب (قاعدة بيانات حقيقية، بدون VAPID).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import path from 'node:path';

const DB = 'wasitak_sup_it';
process.env.DATABASE_URL = `postgres://postgres@127.0.0.1:5432/${DB}`;
process.env.WASITAK_LOCAL_DRIVER = '1';
process.env.UPLOAD_DIR = '/tmp/wasitak-sup-uploads';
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
const PW = 'Sup#12345';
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
  ids.supU = await mk('support_staff', 'موظف دعم', '+967700000007'); ids.o = ids.supU;
  await admin.login('+967700000001', PW); await buyer.login('+967700000003', PW); await agent.login('+967700000004', PW);
  await buyer2.login('+967700000005', PW); await agent2.login('+967700000006', PW);
  assert.equal((await agent.call('POST', '/api/agent/availability', { available: true, governorate_id: ids.sanaa })).status, 200);
});


const sup = new Client(), merchant = new Client();
const good = { subject: 'المنتج وصل ناقصاً', details: 'استلمت الطلب وكان ينقصه قطعة واحدة من الطلب' };

test('رفع الشكوى: التحقق، ملكية الطلب، الصلاحيات، ربط التاجر، وإشعار الموظفين', async () => {
  await sup.login('+967700000007', PW); await merchant.login('+967700000002', PW);
  const oid = await placeOrder();
  assert.equal((await new Client().call('POST', '/api/complaints', good)).status, 401);
  assert.equal((await agent.call('POST', '/api/complaints', good)).status, 403, 'المندوب لا يرفع شكوى');
  assert.equal((await buyer.call('POST', '/api/complaints', { ...good, subject: 'ab' })).status, 400);
  assert.equal((await buyer.call('POST', '/api/complaints', { ...good, details: 'قصير' })).status, 400);
  assert.equal((await buyer2.call('POST', '/api/complaints', { ...good, order_id: oid })).status, 404, 'طلب غيره');
  const r = await buyer.call('POST', '/api/complaints', { ...good, order_id: oid }); assert.equal(r.status, 200, JSON.stringify(r.body));
  const row = (await db.query('SELECT merchant_id, status, order_id FROM complaints WHERE id=$1', [r.body.id])).rows[0];
  assert.equal(row.status, 'open'); assert.equal(row.order_id, oid); assert.ok(row.merchant_id, 'يُربط بتاجر الطلب الوحيد');
  const n = (await db.query(`SELECT user_id, title FROM notifications WHERE type='complaint_new' AND entity_id=$1`, [r.body.id])).rows.map((x: any) => x.user_id).sort();
  assert.ok(n.includes(ids.admin) && n.includes(ids.supU), 'المدير وموظف الدعم يُشعَرون'); assert.ok(!n.includes(ids.buyerU) && !n.includes(ids.mUser));
  const g = await buyer.call('GET', '/api/complaints'); assert.equal(g.body.complaints.length, 1); assert.ok(g.body.complaints[0].order_number);
  assert.equal((await buyer2.call('GET', '/api/complaints')).body.complaints.length, 0, 'لا يرى شكاوى غيره');
  const gen = await buyer.call('POST', '/api/complaints', { subject: 'ملاحظة عامة', details: 'تأخر التطبيق في فتح صفحة الطلبات عندي' }); assert.equal(gen.status, 200, 'شكوى بلا طلب');
  assert.equal((await buyer.call('POST', '/api/complaints', { ...good, order_id: oid })).status, 200, 'الثانية على نفس الطلب مسموحة');
  assert.equal((await buyer.call('POST', '/api/complaints', { ...good, order_id: oid })).status, 400, 'الثالثة المفتوحة على الطلب مرفوضة');
  for (let i = 0; i < 3; i++) assert.equal((await buyer.call('POST', '/api/complaints', { subject: 'شكوى عامة ' + i, details: 'تفاصيل كافية للشكوى رقم ' + i })).status, i < 2 ? 200 : 400, 'الحد اليومي 5');
  ids.cid = r.body.id;
});

test('معالجة الإدارة: الصلاحية، الرد الإلزامي عند الإغلاق، إشعار العميل، ولا تعديل بعد الإغلاق', async () => {
  assert.equal((await buyer.call('GET', '/api/admin/complaints')).status, 403); assert.equal((await merchant.call('GET', '/api/admin/complaints')).status, 403);
  const l = await sup.call('GET', '/api/admin/complaints'); assert.equal(l.status, 200);
  const mine = l.body.complaints.find((x: any) => x.id === ids.cid); assert.ok(mine); assert.equal(mine.customer_name, 'مشتري'); assert.ok(mine.shop_name === 'متجر الاختبار' && mine.order_number);
  assert.equal((await admin.call('GET', '/api/admin/complaints?status=resolved')).body.complaints.length, 0);
  assert.equal((await buyer.call('PATCH', `/api/admin/complaints/${ids.cid}`, { status: 'resolved', resolution: 'تم' })).status, 403);
  assert.equal((await sup.call('PATCH', `/api/admin/complaints/${ids.cid}`, { status: 'resolved' })).status, 400, 'الإغلاق يتطلب رداً');
  assert.equal((await sup.call('PATCH', `/api/admin/complaints/${ids.cid}`, { status: 'open' })).status, 400, 'حالة غير مسموحة');
  assert.equal((await sup.call('PATCH', `/api/admin/complaints/00000000-0000-0000-0000-000000000000`, { status: 'in_progress' })).status, 404);
  assert.equal((await sup.call('PATCH', `/api/admin/complaints/${ids.cid}`, { status: 'in_progress' })).status, 200);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM notifications WHERE type='complaint_update' AND user_id=$1`, [ids.buyerU])).rows[0].n, 1);
  assert.equal((await sup.call('PATCH', `/api/admin/complaints/${ids.cid}`, { status: 'resolved', resolution: 'تم إرسال القطعة الناقصة للعميل' })).status, 200);
  const row = (await db.query('SELECT status, resolution, handled_by, resolved_at FROM complaints WHERE id=$1', [ids.cid])).rows[0];
  assert.equal(row.status, 'resolved'); assert.equal(row.handled_by, ids.supU); assert.ok(row.resolved_at); assert.match(row.resolution, /القطعة/);
  assert.equal((await sup.call('PATCH', `/api/admin/complaints/${ids.cid}`, { status: 'rejected', resolution: 'محاولة' })).status, 400, 'لا تعديل بعد الإغلاق');
  const mineB = (await buyer.call('GET', '/api/complaints')).body.complaints.find((x: any) => x.id === ids.cid); assert.equal(mineB.status, 'resolved'); assert.match(mineB.resolution, /القطعة/);
  assert.ok((await db.query(`SELECT 1 FROM audit_logs WHERE entity='complaint' AND entity_id=$1 AND action='complaint.resolved'`, [ids.cid])).rows.length === 1);
});

after(async () => { await db.close(); });
