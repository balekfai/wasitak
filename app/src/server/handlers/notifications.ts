import { z } from 'zod';
import { route } from '../core.js';

// إشعارات المستخدم الحالي فقط (تاجر/مندوب/موظف). تُنشأ تلقائياً من القاعدة عند تغيّر حالة الطلب.
route('GET', '/notifications', 'user', async (c) => {
  const items = (await c.db.query(`SELECT id, type, title, body, entity, entity_id, read_at, created_at
      FROM notifications WHERE user_id = $1 ORDER BY id DESC LIMIT 40`, [c.user!.id])).rows;
  const unread = Number((await c.db.query('SELECT count(*) AS n FROM notifications WHERE user_id = $1 AND read_at IS NULL', [c.user!.id])).rows[0].n);
  return { items, unread };
});

route('POST', '/notifications/read', 'user', async (c) => {
  const b = z.object({ ids: z.array(z.number().int()).max(100).optional() }).parse(c.body || {});
  if (b.ids?.length) await c.db.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND id = ANY($2::bigint[])', [c.user!.id, b.ids]);
  else await c.db.query('UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL', [c.user!.id]);
  return { ok: true };
});
