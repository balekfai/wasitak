// مراسلة الطلب: محادثة واحدة بين المشتري والمندوب المسند، تعمل فقط أثناء التوصيل (ready_for_delivery / out_for_delivery)
// وتبقى للقراءة بعد التسليم. المراسلة داخل التطبيق: لا يظهر رقم أي طرف إلا ما هو ظاهر أصلاً في الطلب.
import { z } from 'zod';
import { route, bad, notFound, type Ctx } from '../core.js';

const G = { roles: ['buyer', 'delivery_agent'] };
const OPEN = ['ready_for_delivery', 'out_for_delivery'];

async function access(c: Ctx) {
  const id = c.params.id;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw notFound('الطلب غير موجود');
  const o = (await c.db.query(`SELECT o.id, o.status, cu.user_id AS buyer_user, bu.full_name AS buyer_name, da.user_id AS agent_user, au.full_name AS agent_name
      FROM orders o JOIN customers cu ON cu.id = o.customer_id JOIN users bu ON bu.id = cu.user_id
      LEFT JOIN delivery_agents da ON da.id = o.agent_id LEFT JOIN users au ON au.id = da.user_id WHERE o.id = $1`, [id])).rows[0];
  const me = c.user!.id;
  if (!o || (o.buyer_user !== me && o.agent_user !== me)) throw notFound('الطلب غير موجود');   // لا يكشف وجود طلبات الغير
  const isBuyer = o.buyer_user === me;
  return { o, me, isBuyer, other: isBuyer ? o.agent_name : o.buyer_name, otherUser: (isBuyer ? o.agent_user : o.buyer_user) as string | null, canSend: !!o.agent_user && OPEN.includes(o.status) };
}

route('GET', '/chat/order/:id', G, async (c) => {
  const a = await access(c);
  if (!a.o.agent_user) return { available: false, can_send: false, other_name: null, messages: [] };
  const after = Math.max(0, Number(c.url.searchParams.get('after') ?? 0) || 0);
  const rows = (await c.db.query(`SELECT m.id, m.sender_id, m.body, m.created_at FROM messages m JOIN conversations cv ON cv.id = m.conversation_id
      WHERE cv.order_id = $1 AND cv.kind = 'order_agent' AND m.id > $2 ORDER BY m.id DESC LIMIT 200`, [a.o.id, after])).rows.reverse();
  if (rows.length || !after) {
    await c.db.query(`UPDATE conversation_participants cp SET last_read_at = now() FROM conversations cv WHERE cv.id = cp.conversation_id AND cv.order_id = $1 AND cv.kind = 'order_agent' AND cp.user_id = $2`, [a.o.id, a.me]);
    await c.db.query(`UPDATE notifications SET read_at = now() WHERE user_id = $1 AND type = 'chat_message' AND entity_id = $2 AND read_at IS NULL`, [a.me, a.o.id]);
  }
  return { available: true, can_send: a.canSend, other_name: a.other, messages: rows.map((m: any) => ({ id: Number(m.id), mine: m.sender_id === a.me, body: m.body, created_at: m.created_at })) };
});

route('POST', '/chat/order/:id', G, async (c) => {
  const a = await access(c);
  if (!a.o.agent_user) throw bad('لم يُسند الطلب لمندوب بعد');
  if (!a.canSend) throw bad('المراسلة متاحة أثناء التوصيل فقط');
  const { body } = z.object({ body: z.string().trim().min(1, 'اكتب رسالة').max(1000, 'الرسالة طويلة') }).parse(c.body);
  const recent = Number((await c.db.query(`SELECT count(*) AS n FROM messages WHERE sender_id = $1 AND created_at > now() - interval '1 minute'`, [a.me])).rows[0].n);
  if (recent >= 20) throw bad('رسائل كثيرة خلال دقيقة، انتظر قليلاً');
  const id = await c.db.tx(async t => {
    const cv = (await t.query(`INSERT INTO conversations(kind, order_id) VALUES ('order_agent', $1) ON CONFLICT (order_id) WHERE kind = 'order_agent' DO UPDATE SET kind = conversations.kind RETURNING id`, [a.o.id])).rows[0].id;
    for (const u of [a.o.buyer_user, a.o.agent_user]) await t.query('INSERT INTO conversation_participants(conversation_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING', [cv, u]);
    const mid = (await t.query('INSERT INTO messages(conversation_id, sender_id, body) VALUES ($1,$2,$3) RETURNING id', [cv, a.me, body])).rows[0].id;
    // إشعار للطرف الآخر؛ لا نكرره إن كان عنده إشعار رسالة غير مقروء لنفس الطلب خلال دقيقتين
    await t.query(`INSERT INTO notifications(user_id, type, title, body, entity, entity_id)
      SELECT $1, 'chat_message', $2, $3, 'order', $4 WHERE NOT EXISTS (SELECT 1 FROM notifications WHERE user_id = $1 AND type = 'chat_message' AND entity_id = $4 AND read_at IS NULL AND created_at > now() - interval '2 minutes')`,
      [a.otherUser, 'رسالة جديدة من ' + (a.isBuyer ? 'العميل' : 'المندوب'), body.length > 80 ? body.slice(0, 80) + '…' : body, a.o.id]);
    return Number(mid);
  }, { userId: a.me });
  return { id };
});
