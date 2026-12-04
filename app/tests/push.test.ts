// اختبار تكاملي لإشعارات Push: قاعدة بيانات حقيقية + خدمة Push وهمية محلية تفك التشفير كما يفعل المتصفح.
// مستقل عن api.test.ts (بيانات تجهيز مباشرة في القاعدة ثم استدعاء الـ API الحقيقي).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import { execSync } from 'node:child_process';
import path from 'node:path';

const DB = 'wasitak_push_it';
process.env.DATABASE_URL = `postgres://postgres@127.0.0.1:5432/${DB}`;
process.env.WASITAK_LOCAL_DRIVER = '1';
process.env.UPLOAD_DIR = '/tmp/wasitak-push-uploads';

const { generateVapidKeys } = await import('../src/server/webpush');
const VAPID = generateVapidKeys();
process.env.VAPID_PUBLIC_KEY = VAPID.publicKey; process.env.VAPID_PRIVATE_KEY = VAPID.privateKey; process.env.VAPID_SUBJECT = 'mailto:test@wasitak.app';

const { dispatch } = await import('../src/server/index');
const { getDb } = await import('../src/server/db');
const { hashPassword } = await import('../src/server/core');
const { dispatchPush } = await import('../src/server/push');

// ---------- عميل API ----------
class Client {
  cookie = '';
  async call(method: string, url: string, body?: any, headers: Record<string, string> = {}) {
    const h: Record<string, string> = { cookie: this.cookie, 'x-requested-with': 'wasitak', ...headers };
    if (body !== undefined) h['content-type'] = 'application/json';
    const res = await dispatch(new Request('http://x' + url, { method, headers: h, body: body !== undefined ? JSON.stringify(body) : undefined }));
    const ws = (res.headers.getSetCookie?.() || []).find(s => s.startsWith('ws_session='));
    if (ws) this.cookie = ws.split(';')[0];
    const text = await res.text(); let j: any = {}; try { j = JSON.parse(text); } catch {}
    return { status: res.status, body: j };
  }
  async login(phone: string, pw: string) { const r = await this.call('POST', '/api/auth/login', { identifier: phone, password: pw }); assert.equal(r.status, 200, JSON.stringify(r.body)); }
}
const PW = 'Push#12345';

// ---------- خدمة Push وهمية: تحفظ الطلبات وتفك التشفير بمفتاح الجهاز الخاص ----------
interface Dev { name: string; ecdh: crypto.ECDH; auth: Buffer; endpoint: string; userId?: string }
interface Got { dev: string; headers: http.IncomingHttpHeaders; payload: any }
const got: Got[] = []; const devs: Record<string, Dev> = {}; let mode: 'ok' | 'fail500' | 'gone' = 'ok'; let server: http.Server; let port = 0;

function decrypt(body: Buffer, d: Dev) {
  const salt = body.subarray(0, 16), idlen = body[20], asPub = body.subarray(21, 21 + idlen), rec = body.subarray(21 + idlen);
  const ikm = Buffer.from(crypto.hkdfSync('sha256', d.ecdh.computeSecret(asPub), d.auth, Buffer.concat([Buffer.from('WebPush: info\0'), d.ecdh.getPublicKey(), asPub]), 32));
  const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const de = crypto.createDecipheriv('aes-128-gcm', cek, nonce); de.setAuthTag(rec.subarray(rec.length - 16));
  const plain = Buffer.concat([de.update(rec.subarray(0, rec.length - 16)), de.final()]);
  return JSON.parse(plain.subarray(0, plain.length - 1).toString('utf8'));
}
function newDev(name: string): Dev {
  const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
  return (devs[name] = { name, ecdh, auth: crypto.randomBytes(16), endpoint: `http://127.0.0.1:${port}/d/${name}` });
}
const received = (name: string) => got.filter(g => g.dev === name);

let db: any; const admin = new Client(), merchant = new Client(), buyer = new Client(), agent = new Client();
const ids: Record<string, string> = {};
const key = () => 'k-' + crypto.randomBytes(6).toString('hex');
const subscribeDb = async (d: Dev, userId: string) => {
  d.userId = userId;
  await db.query(`INSERT INTO push_subscriptions(user_id, endpoint, keys) VALUES ($1,$2,$3::jsonb)`,
    [userId, d.endpoint, JSON.stringify({ p256dh: d.ecdh.getPublicKey().toString('base64url'), auth: d.auth.toString('base64url') })]);
};
const placeOrder = async () => {
  const r = await buyer.call('POST', '/api/orders', { items: [{ variant_id: ids.variant, qty: 1 }], governorate_id: ids.sanaa, name: 'أحمد', phone: '+967711000111', address: 'صنعاء - شارع الستين', payment_method: 'cod', idempotency_key: key() });
  assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body.order.id as string;
};
const unpushed = async () => Number((await db.query('SELECT count(*) AS n FROM notifications WHERE pushed_at IS NULL')).rows[0].n);

before(async () => {
  server = http.createServer((req, res) => {
    const chunks: Buffer[] = []; req.on('data', c => chunks.push(c)); req.on('end', () => {
      const name = (req.url || '').split('/').pop() || ''; const d = devs[name];
      if (mode === 'fail500') { res.writeHead(500); res.end(); return; }
      if (mode === 'gone') { res.writeHead(410); res.end(); return; }
      try { got.push({ dev: name, headers: req.headers, payload: decrypt(Buffer.concat(chunks), d) }); res.writeHead(201); res.end(); }
      catch (e) { res.writeHead(400); res.end(); }
    });
  });
  await new Promise<void>(r => server.listen(0, '127.0.0.1', () => r())); port = (server.address() as any).port;

  execSync(`bash ${path.resolve('../db/rebuild_test_db.sh')} ${DB}`, { stdio: 'pipe' });
  db = await getDb(); const hash = await hashPassword(PW);
  const mk = async (role: string, name: string, phone: string) => (await db.query(
    `INSERT INTO users(role_id, full_name, phone, password_hash) SELECT id,$1,$2,$3 FROM roles WHERE code=$4 RETURNING id`, [name, phone, hash, role])).rows[0].id;
  ids.admin = await mk('super_admin', 'مدير', '+967700000001'); ids.mUser = await mk('merchant', 'تاجر', '+967700000002');
  ids.buyerU = await mk('buyer', 'مشتري', '+967700000003'); ids.agentU = await mk('delivery_agent', 'مندوب', '+967700000004');
  ids.sanaa = (await db.query(`SELECT id FROM governorates WHERE name_ar='صنعاء'`)).rows[0].id;
  await db.query(`INSERT INTO merchants(user_id, shop_name, governorate_id, default_currency, status) VALUES ($1,'متجر الاختبار',$2,'YER','approved')`, [ids.mUser, ids.sanaa]);
  await db.query(`INSERT INTO customers(user_id, governorate_id) VALUES ($1,$2)`, [ids.buyerU, ids.sanaa]);
  await db.query(`INSERT INTO delivery_agents(user_id) VALUES ($1)`, [ids.agentU]);
  await db.query(`INSERT INTO delivery_zones(governorate_id, fee, currency) VALUES ($1, 1000, 'YER')`, [ids.sanaa]);
  const m = (await db.query('SELECT id FROM merchants WHERE user_id=$1', [ids.mUser])).rows[0].id;
  const cat = (await db.query(`SELECT id FROM categories WHERE slug='men-summer'`)).rows[0].id;
  await db.tx(async (t: any) => {
    const p = (await t.query(`INSERT INTO products(merchant_id, category_id, name_ar, description, merchant_price, currency, status) VALUES ($1,$2,'قميص','قطن',4000,'YER','pending_review') RETURNING id`, [m, cat])).rows[0];
    await t.query('INSERT INTO product_images(product_id, url) VALUES ($1,$2)', [p.id, '/uploads/x.png']);
    const v = (await t.query(`INSERT INTO product_variants(product_id, options) VALUES ($1,'{}') RETURNING id`, [p.id])).rows[0];
    await t.query('INSERT INTO inventory(variant_id, quantity) VALUES ($1,50)', [v.id]);
    await t.query('SELECT approve_product($1,$2)', [p.id, ids.admin]); ids.variant = v.id;
  }, { userId: ids.admin });
  await admin.login('+967700000001', PW); await merchant.login('+967700000002', PW); await buyer.login('+967700000003', PW); await agent.login('+967700000004', PW);
  newDev('merchant'); newDev('agent'); newDev('admin');
  await subscribeDb(devs.merchant, ids.mUser); await subscribeDb(devs.agent, ids.agentU); await subscribeDb(devs.admin, ids.admin);
});

test('المفتاح العام متاح للمسجّلين فقط، والمفتاح الخاص لا يظهر أبداً', async () => {
  assert.equal((await new Client().call('GET', '/api/push/public-key')).status, 401);
  const r = await merchant.call('GET', '/api/push/public-key');
  assert.deepEqual(r.body, { enabled: true, key: VAPID.publicKey });
  assert.ok(!JSON.stringify(r.body).includes(VAPID.privateKey));
});

test('الاشتراك: يرفض العناوين غير الموثوقة (حماية SSRF) والمفاتيح الخاطئة، ويقبل خدمة معروفة ويُلغى', async () => {
  const keys = { p256dh: crypto.createECDH('prime256v1').generateKeys().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') };
  for (const endpoint of ['http://fcm.googleapis.com/fcm/send/a', 'https://evil.example.com/x', 'https://169.254.169.254/latest', 'https://fcm.googleapis.com.evil.com/x', 'https://u:p@fcm.googleapis.com/x'])
    assert.equal((await merchant.call('POST', '/api/push/subscribe', { endpoint, keys })).status, 400, endpoint);
  assert.equal((await merchant.call('POST', '/api/push/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/a', keys: { ...keys, auth: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAA' } })).status, 400, 'سر بطول خاطئ');
  assert.equal((await new Client().call('POST', '/api/push/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/a', keys })).status, 401);
  const ep = 'https://fcm.googleapis.com/fcm/send/real-' + key();
  assert.equal((await merchant.call('POST', '/api/push/subscribe', { endpoint: ep, keys })).status, 200);
  assert.equal((await merchant.call('POST', '/api/push/subscribe', { endpoint: ep, keys })).status, 200, 'تكرار الاشتراك آمن');
  assert.equal(Number((await db.query('SELECT count(*) AS n FROM push_subscriptions WHERE endpoint=$1', [ep])).rows[0].n), 1);
  // نفس الجهاز يدخل بحساب آخر: ينتقل الاشتراك له
  assert.equal((await buyer.call('POST', '/api/push/subscribe', { endpoint: ep, keys })).status, 200);
  assert.equal((await db.query('SELECT user_id FROM push_subscriptions WHERE endpoint=$1', [ep])).rows[0].user_id, ids.buyerU);
  assert.equal((await merchant.call('POST', '/api/push/unsubscribe', { endpoint: ep })).status, 200);
  assert.equal(Number((await db.query('SELECT count(*) AS n FROM push_subscriptions WHERE endpoint=$1', [ep])).rows[0].n), 1, 'لا يحذف اشتراك غيره');
  assert.equal((await buyer.call('POST', '/api/push/unsubscribe', { endpoint: ep })).status, 200);
  assert.equal(Number((await db.query('SELECT count(*) AS n FROM push_subscriptions WHERE endpoint=$1', [ep])).rows[0].n), 0);
});

test('طلب جديد → يصل التاجر Push مشفّراً وموقّعاً بـ VAPID، ولا يصل لغيره', async () => {
  got.length = 0; ids.order1 = await placeOrder();
  const mine = received('merchant'); assert.equal(mine.length, 1, 'إشعار واحد للتاجر');
  const g = mine[0], p = g.payload;
  assert.equal(p.title, 'وسيطك — طلب جديد'); assert.match(p.body, /وصلك طلب جديد رقم/);
  assert.equal(p.data.url, '/merchant/orders'); assert.equal(p.data.type, 'order_new'); assert.equal(p.requireInteraction, true);
  assert.equal(p.lang, 'ar'); assert.equal(p.dir, 'rtl'); assert.deepEqual(p.vibrate, [200, 100, 200, 100, 400]); assert.equal(p.renotify, true);
  assert.equal(p.tag, 'order-' + ids.order1); assert.equal(p.icon, '/icon-192.png');
  assert.equal(g.headers['content-encoding'], 'aes128gcm'); assert.equal(g.headers.ttl, '3600'); assert.equal(g.headers.urgency, 'high');
  // توقيع VAPID قابل للتحقق بالمفتاح العام، والجمهور = أصل خدمة الـ Push
  const m = String(g.headers.authorization).match(/^vapid t=([\w-]+)\.([\w-]+)\.([\w-]+), k=([\w-]+)$/)!; assert.ok(m); assert.equal(m[4], VAPID.publicKey);
  assert.equal(JSON.parse(Buffer.from(m[2], 'base64url').toString()).aud, `http://127.0.0.1:${port}`);
  const pub = Buffer.from(VAPID.publicKey, 'base64url');
  const pk = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: pub.subarray(1, 33).toString('base64url'), y: pub.subarray(33).toString('base64url') }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${m[1]}.${m[2]}`), { key: pk, dsaEncoding: 'ieee-p1363' }, Buffer.from(m[3], 'base64url')));
  assert.equal(received('agent').length, 0); assert.equal(received('admin').length, 0, 'المدير لا يُشعَر بطلب جديد');
  assert.equal(await unpushed(), 0, 'كل الإشعارات عُلِّمت كمعالجة');
  assert.equal(Number((await db.query(`SELECT count(*) AS n FROM notifications WHERE user_id=$1 AND type='order_new'`, [ids.mUser])).rows[0].n), 1, 'سجل الجرس داخل التطبيق ما زال موجوداً');
});

test('جاهز للتوصيل ومندوب متواجد في المحافظة → يصله Push («أول من يقبل»)', async () => {
  assert.equal((await agent.call('POST', '/api/agent/availability', { available: true, governorate_id: ids.sanaa })).status, 200);
  for (const to of ['confirmed', 'preparing']) assert.equal((await admin.call('POST', `/api/admin/orders/${ids.order1}/status`, { to })).status, 200);
  got.length = 0;
  assert.equal((await admin.call('POST', `/api/admin/orders/${ids.order1}/status`, { to: 'ready_for_delivery' })).status, 200);
  const a = received('agent'); assert.equal(a.length, 1);
  assert.equal(a[0].payload.title, 'وسيطك — طلب توصيل جديد'); assert.equal(a[0].payload.data.url, '/agent'); assert.equal(a[0].payload.requireInteraction, true);
  assert.equal(a[0].headers.ttl, '900', 'عمر قصير لإشعار «أول من يقبل»');
  assert.equal(received('admin').length, 0, 'يوجد مندوب متاح فلا تنبيه للإدارة');
  assert.equal((await agent.call('POST', `/api/agent/orders/${ids.order1}/claim`, {})).status, 200);
});

test('جاهز للتوصيل بلا مندوب متاح → تنبيه للإدارة بوجهة لوحة الطلبات', async () => {
  assert.equal((await agent.call('POST', '/api/agent/availability', { available: false })).status, 200);
  const o2 = await placeOrder();
  for (const to of ['confirmed', 'preparing']) assert.equal((await admin.call('POST', `/api/admin/orders/${o2}/status`, { to })).status, 200);
  got.length = 0;
  assert.equal((await admin.call('POST', `/api/admin/orders/${o2}/status`, { to: 'ready_for_delivery' })).status, 200);
  assert.equal(received('agent').length, 0);
  const ad = received('admin'); assert.equal(ad.length, 1); assert.equal(ad[0].payload.title, 'وسيطك — طلب بلا مندوب متاح'); assert.equal(ad[0].payload.data.url, '/admin/orders');
});

test('فشل خدمة Push لا يعطّل الطلب، ويُعاد الإرسال عند أول عملية كتابة لاحقة', async () => {
  mode = 'fail500'; got.length = 0;
  const o3 = await placeOrder();                      // الطلب ينجح رغم فشل الإرسال
  assert.ok(o3); assert.equal(received('merchant').length, 0);
  assert.equal(await unpushed(), 1, 'الإشعار ينتظر إعادة المحاولة');
  mode = 'ok';
  assert.equal((await merchant.call('POST', '/api/notifications/read', {})).status, 200);   // أي كتابة تُطلق الإرسال
  assert.equal(received('merchant').length, 1); assert.equal(await unpushed(), 0);
});

test('الاشتراك المنتهي (410) يُحذف تلقائياً', async () => {
  const dead = newDev('dead'); await subscribeDb(dead, ids.mUser);
  mode = 'gone'; await placeOrder(); mode = 'ok';
  assert.equal(Number((await db.query('SELECT count(*) AS n FROM push_subscriptions WHERE endpoint=$1', [dead.endpoint])).rows[0].n), 0, 'حُذف المنتهي');
  assert.equal(Number((await db.query('SELECT count(*) AS n FROM push_subscriptions WHERE endpoint=$1', [devs.merchant.endpoint])).rows[0].n), 0, 'وكل أجهزة التاجر استلمت 410 هنا فحُذفت (المتوقع من خدمة تعيد 410)');
  assert.equal(await unpushed(), 0, 'لا إعادة محاولة لاشتراك منتهٍ');
  await subscribeDb(devs.merchant, ids.mUser);       // نعيد اشتراك التاجر لباقي الاختبارات
});

test('الإشعارات القديمة (أكثر من 30 دقيقة) تُعلَّم ولا تُرسل، ومن بلا اشتراك لا يسبب خطأ', async () => {
  got.length = 0;
  await db.query(`INSERT INTO notifications(user_id, type, title, body, entity, entity_id, created_at) VALUES ($1,'order_new','قديم','x','order','1', now() - interval '2 hours')`, [ids.mUser]);
  await db.query(`INSERT INTO notifications(user_id, type, title, body) VALUES ($1,'order_new','بلا اشتراك','x')`, [ids.buyerU]);
  assert.equal((await merchant.call('POST', '/api/notifications/read', {})).status, 200);
  assert.equal(got.length, 0); assert.equal(await unpushed(), 0);
});

test('زر الاختبار: للإدارة فقط، ويصل لأجهزة المدير نفسه', async () => {
  assert.equal((await merchant.call('POST', '/api/push/test', {})).status, 403);
  assert.equal((await new Client().call('POST', '/api/push/test', {})).status, 401);
  got.length = 0;
  const r = await admin.call('POST', '/api/push/test', {}); assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body, { sent: 1, failed: 0, devices: 1 });
  assert.equal(received('admin')[0].payload.title, 'وسيطك — اختبار الإشعارات'); assert.equal(received('merchant').length, 0);
  await db.query('DELETE FROM push_subscriptions WHERE user_id = $1', [ids.admin]);
  assert.equal((await admin.call('POST', '/api/push/test', {})).status, 400, 'لا جهاز مشترك');
});

test('بدون مفاتيح VAPID: لا يتغير شيء (لا حجز ولا إرسال ولا أخطاء)', async () => {
  const pub = process.env.VAPID_PUBLIC_KEY; delete process.env.VAPID_PUBLIC_KEY;
  try {
    await db.query(`INSERT INTO notifications(user_id, type, title) VALUES ($1,'order_new','x')`, [ids.mUser]);
    await dispatchPush(db); assert.equal(await unpushed(), 1, 'بقي غير معالج');
    assert.equal((await merchant.call('GET', '/api/push/public-key')).body.enabled, false);
    assert.equal((await admin.call('POST', '/api/push/test', {})).status, 503);
  } finally { process.env.VAPID_PUBLIC_KEY = pub; }
  await dispatchPush(db); assert.equal(await unpushed(), 0, 'عند ضبط المفاتيح يُعالج');
});

after(async () => { await db.close(); server.close(); });
