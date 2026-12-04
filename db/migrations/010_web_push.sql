-- ============================================================
-- وسيطك | 010_web_push.sql
-- إشعارات Push حقيقية (تصل والتطبيق مسكّر). إضافي وآمن: لا يحذف ولا يعدّل بيانات موجودة.
-- جدول push_subscriptions موجود أصلاً منذ 005 (endpoint + keys jsonb {p256dh, auth}) ولم يُستخدم بعد،
-- لذلك نُكمله بدل إنشاء جدول مكرر.
-- ============================================================
BEGIN;

ALTER TABLE push_subscriptions
  ADD COLUMN IF NOT EXISTS user_agent   text,
  ADD COLUMN IF NOT EXISTS last_seen_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions (user_id);

-- متى أُرسل الإشعار كـ Push (NULL = لم يُعالج بعد). التريغر notify_order_events لا يتغيّر.
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS pushed_at timestamptz;

-- الإشعارات القديمة الموجودة وقت الترحيل تُعلَّم كمعالجة، حتى لا تُرسل دفعة واحدة لمن يفعّل الإشعارات لاحقاً.
UPDATE notifications SET pushed_at = now() WHERE pushed_at IS NULL;

CREATE INDEX IF NOT EXISTS notifications_unpushed_idx ON notifications (id) WHERE pushed_at IS NULL;

COMMIT;
