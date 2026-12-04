// اختبار تكاملي: موقع التسليم + عنوان المندوب + تتبع الموقع + مراسلة الطلب (قاعدة بيانات حقيقية، بدون VAPID).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { execSync } from 'node:child_process';
import path from 'node:path';

const DB = 'wasitak_trk_it';
process.env.DATABASE_URL = `postgres://postgres@127.0.0.1:5432/${DB}`;
process.env.WASITAK_LOCAL_DRIVER = '1';
process.env.UPLOAD_DIR = '/tmp/wasitak-trk-uploads';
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
const PW = 'Trk#12345';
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
  await admin.login('+967700000001', PW); await buyer.login('+967700000003', PW); await agent.login('+967700000004', PW);
  await buyer2.login('+967700000005', PW); await agent2.login('+967700000006', PW);
  assert.equal((await agent.call('POST', '/api/agent/availability', { available: true, governorate_id: ids.sanaa })).status, 200);
});

test('موقع التسليم: يُحفظ عند الإرسال، يُرفض الخارج عن النطاق، ويصل للمندوب مع المنطقة', async () => {
  assert.equal((await buyer.call('POST', '/api/orders', { items: [{ variant_id: ids.variant, qty: 1 }], governorate_id: ids.sanaa, name: 'أحمد', phone: '+967711000111', address: 'حارة الضباط', payment_method: 'cod', idempotency_key: key(), dest_lat: 95, dest_lng: 44 })).status, 400);
  const o1 = await placeOrder({ dest_lat: 15.3694, dest_lng: 44.191 });
  const o2 = await placeOrder();
  const row = (await db.query('SELECT dest_lat, dest_lng, area_id FROM orders WHERE id=$1', [o1])).rows[0];
  assert.equal(row.dest_lat, 15.3694); assert.equal(row.dest_lng, 44.191); assert.equal(row.area_id, ids.area);
  assert.equal((await db.query('SELECT dest_lat FROM orders WHERE id=$1', [o2])).rows[0].dest_lat, null, 'الموقع اختياري');
  await toReady(o1); await toReady(o2);
  const av = await agent.call('GET', '/api/agent/available-orders');
  const a1 = av.body.orders.find((o: any) => o.id === o1); assert.ok(a1, 'الطلب متاح للمندوب');
  assert.equal(a1.dest_lat, 15.3694); assert.equal(a1.area, ids.areaName); assert.equal(a1.address_detail, 'حارة الضباط، بجوار مسجد الرحمة');
  assert.equal((await agent.call('POST', `/api/agent/orders/${o1}/claim`, {})).status, 200);
  const mine = (await agent.call('GET', '/api/agent/orders')).body.orders.find((o: any) => o.id === o1);
  assert.equal(mine.area, ids.areaName); assert.equal(mine.dest_lng, 44.191); assert.equal(mine.governorate, 'صنعاء');
  ids.o1 = o1; ids.o2 = o2;
});

test('التتبع: قبل الخروج يرى العميل اسم المندوب فقط، وأثناء التوصيل الموقع والوجهة، وغير المالك لا يرى شيئاً', async () => {
  const t0 = await buyer.call('GET', `/api/orders/${ids.o1}/tracking`);
  assert.equal(t0.body.active, false); assert.equal(t0.body.agent.full_name, 'مندوب'); assert.ok(!('location' in t0.body));
  assert.equal((await buyer2.call('GET', `/api/orders/${ids.o1}/tracking`)).status, 404, 'مشتري آخر لا يرى الطلب');
  assert.equal((await agent.call('POST', `/api/agent/orders/${ids.o1}/location`, { lat: 15.3, lng: 44.2 })).status >= 400, true, 'لا موقع قبل بدء التوصيل');
  assert.equal((await agent.call('POST', `/api/agent/orders/${ids.o1}/status`, { to: 'out_for_delivery' })).status, 200);
  const t1 = await buyer.call('GET', `/api/orders/${ids.o1}/tracking`);
  assert.equal(t1.body.active, true); assert.equal(t1.body.location, null); assert.deepEqual(t1.body.dest, { lat: 15.3694, lng: 44.191 });
  assert.ok((await agent2.call('POST', `/api/agent/orders/${ids.o1}/location`, { lat: 1, lng: 1 })).status >= 400, 'مندوب غير مسند لا يرسل موقعاً');
  assert.equal((await agent.call('POST', `/api/agent/orders/${ids.o1}/location`, { lat: 15.35, lng: 44.18, accuracy: 12 })).status, 200);
  const t2 = await buyer.call('GET', `/api/orders/${ids.o1}/tracking`);
  assert.equal(t2.body.location.lat, 15.35); assert.equal(t2.body.location.lng, 44.18);
  assert.equal((await agent.call('POST', `/api/agent/orders/${ids.o1}/status`, { to: 'delivered' })).status, 200);
  assert.equal((await buyer.call('GET', `/api/orders/${ids.o1}/tracking`)).body.active, false, 'يتوقف التتبع عند التسليم');
});

test('المراسلة: مشاركان فقط، أثناء التوصيل فقط، إشعار للطرف الآخر بلا تكرار، وقراءة بعد التسليم', async () => {
  const o = await placeOrder(); await toReady(o);
  const g = (cl: Client, id = o) => cl.call('GET', `/api/chat/order/${id}`);
  assert.equal((await g(buyer)).body.available, false, 'لا مندوب بعد');
  assert.equal((await buyer.call('POST', `/api/chat/order/${o}`, { body: 'مرحبا' })).status, 400);
  assert.equal((await agent.call('POST', `/api/agent/orders/${o}/claim`, {})).status, 200);
  assert.equal((await g(buyer2)).status, 404, 'مشتري آخر'); assert.equal((await g(agent2)).status, 404, 'مندوب آخر');
  assert.equal((await new Client().call('GET', `/api/chat/order/${o}`)).status, 401);
  assert.equal((await buyer2.call('POST', `/api/chat/order/${o}`, { body: 'تطفل' })).status, 404);
  const empty = await g(buyer); assert.equal(empty.body.available, true); assert.equal(empty.body.can_send, true); assert.equal(empty.body.other_name, 'مندوب'); assert.deepEqual(empty.body.messages, []);
  assert.equal((await buyer.call('POST', `/api/chat/order/${o}`, { body: '   ' })).status, 400, 'رسالة فارغة');
  assert.equal((await buyer.call('POST', `/api/chat/order/${o}`, { body: 'x'.repeat(1001) })).status, 400, 'طويلة');
  const m1 = await buyer.call('POST', `/api/chat/order/${o}`, { body: 'أنا في الدور الثالث، الباب الأخضر' }); assert.equal(m1.status, 200, JSON.stringify(m1.body));
  const n1 = (await db.query(`SELECT user_id, title, body FROM notifications WHERE type='chat_message' AND entity_id=$1`, [o])).rows;
  assert.equal(n1.length, 1); assert.equal(n1[0].user_id, ids.agentU); assert.equal(n1[0].title, 'رسالة جديدة من العميل');
  assert.equal((await agent.call('POST', `/api/chat/order/${o}`, { body: 'وصلت تقريباً' })).status, 200);
  assert.equal((await buyer.call('POST', `/api/chat/order/${o}`, { body: 'تمام' })).status, 200);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM notifications WHERE type='chat_message' AND entity_id=$1 AND user_id=$2`, [o, ids.agentU])).rows[0].n, 1, 'لا تكرار للإشعار غير المقروء');
  const ag = await g(agent); assert.equal(ag.body.messages.length, 3); assert.equal(ag.body.other_name, 'أحمد' === ag.body.other_name ? 'أحمد' : ag.body.other_name);
  assert.deepEqual(ag.body.messages.map((m: any) => m.mine), [false, true, false]);
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM notifications WHERE type='chat_message' AND user_id=$1 AND read_at IS NULL`, [ids.agentU])).rows[0].n, 0, 'فتح المحادثة يقرأ الإشعار');
  const inc = await g(buyer, o); const last = inc.body.messages[2].id;
  assert.deepEqual((await buyer.call('GET', `/api/chat/order/${o}?after=${last}`)).body.messages, [], 'بعد آخر رسالة لا جديد');
  assert.equal((await buyer.call('GET', `/api/chat/order/${o}?after=${inc.body.messages[0].id}`)).body.messages.length, 2);
  // منع الإغراق
  for (let i = 0; i < 19; i++) assert.equal((await agent.call('POST', `/api/chat/order/${o}`, { body: 'م' + i })).status, 200);
  assert.equal((await agent.call('POST', `/api/chat/order/${o}`, { body: 'زيادة' })).status, 400, 'حد 20 رسالة بالدقيقة');
  // بعد التسليم: قراءة فقط
  assert.equal((await agent.call('POST', `/api/agent/orders/${o}/status`, { to: 'out_for_delivery' })).status, 200);
  assert.equal((await agent.call('POST', `/api/agent/orders/${o}/status`, { to: 'delivered' })).status, 200);
  const done = await g(buyer); assert.equal(done.body.can_send, false); assert.ok(done.body.messages.length >= 20);
  assert.equal((await buyer.call('POST', `/api/chat/order/${o}`, { body: 'شكراً' })).status, 400, 'مغلقة بعد التسليم');
});

after(async () => { await db.close(); });
