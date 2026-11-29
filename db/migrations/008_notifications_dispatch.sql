-- ============================================================
-- وسيطك | 008_notifications_dispatch.sql
-- إشعارات تلقائية + توزيع الطلبات على المناديب المتواجدين في محافظة الطلب (أول من يقبل).
-- إضافي وآمن: لا يحذف ولا يغيّر أي بيانات موجودة.
-- ============================================================
BEGIN;

-- 1) توفر المندوب والمحافظة التي يتواجد فيها
ALTER TABLE delivery_agents
  ADD COLUMN IF NOT EXISTS is_available boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS current_governorate_id uuid REFERENCES governorates(id),
  ADD COLUMN IF NOT EXISTS available_since timestamptz;
ALTER TABLE delivery_agents DROP CONSTRAINT IF EXISTS delivery_agents_available_needs_gov;
ALTER TABLE delivery_agents ADD CONSTRAINT delivery_agents_available_needs_gov
  CHECK (NOT is_available OR current_governorate_id IS NOT NULL);

CREATE INDEX IF NOT EXISTS delivery_agents_avail_idx ON delivery_agents (current_governorate_id) WHERE is_available AND is_active;
CREATE INDEX IF NOT EXISTS orders_ready_unassigned_idx ON orders (governorate_id) WHERE agent_id IS NULL AND status = 'ready_for_delivery';

-- 2) إنشاء الإشعارات عند تغيّر حالة الطلب (لا يعطّل الطلب أبداً إن فشل الإشعار)
CREATE OR REPLACE FUNCTION notify_order_events() RETURNS trigger AS $$
DECLARE o orders%ROWTYPE; gname text; n int;
BEGIN
  BEGIN
    SELECT * INTO o FROM orders WHERE id = NEW.order_id;
    IF NOT FOUND THEN RETURN NULL; END IF;
    SELECT name_ar INTO gname FROM governorates WHERE id = o.governorate_id;

    IF NEW.to_status = 'new' THEN
      -- التاجر (أو التجار) أصحاب بنود الطلب
      INSERT INTO notifications(user_id, type, title, body, entity, entity_id)
      SELECT DISTINCT m.user_id, 'order_new', 'طلب جديد', 'وصلك طلب جديد رقم ' || o.order_number || ' — افتحه وابدأ التجهيز', 'order', o.id::text
      FROM order_items i JOIN merchants m ON m.id = i.merchant_id WHERE i.order_id = o.id;

    ELSIF NEW.to_status = 'ready_for_delivery' THEN
      IF o.agent_id IS NOT NULL THEN
        INSERT INTO notifications(user_id, type, title, body, entity, entity_id)
        SELECT a.user_id, 'order_assigned', 'طلب جاهز للاستلام', 'الطلب ' || o.order_number || ' جاهز، اذهب لاستلامه من التاجر', 'order', o.id::text
        FROM delivery_agents a WHERE a.id = o.agent_id;
      ELSE
        INSERT INTO notifications(user_id, type, title, body, entity, entity_id)
        SELECT a.user_id, 'order_available', 'طلب توصيل جديد', 'طلب رقم ' || o.order_number || ' إلى ' || COALESCE(gname, '') || ' — أول من يقبل يستلمه', 'order', o.id::text
        FROM delivery_agents a JOIN users u ON u.id = a.user_id
        WHERE a.is_active AND a.is_available AND a.current_governorate_id = o.governorate_id AND u.status = 'active';
        GET DIAGNOSTICS n = ROW_COUNT;
        IF n = 0 THEN
          -- لا مندوب متاح في المحافظة: تنبيه موظفي الطلبات والإدارة
          INSERT INTO notifications(user_id, type, title, body, entity, entity_id)
          SELECT DISTINCT u.id, 'order_unassigned', 'طلب بلا مندوب متاح',
                 'الطلب ' || o.order_number || ' جاهز للتوصيل في ' || COALESCE(gname, '') || ' ولا يوجد مندوب متواجد. أسنده يدوياً أو انتظر', 'order', o.id::text
          FROM users u JOIN role_permissions rp ON rp.role_id = u.role_id JOIN permissions p ON p.id = rp.permission_id
          WHERE u.status = 'active' AND p.code = 'orders.assign';
        END IF;
      END IF;
    END IF;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'notify_order_events: %', SQLERRM;
  END;
  RETURN NULL;
END; $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_notify_order_events ON order_status_history;
CREATE TRIGGER trg_notify_order_events AFTER INSERT ON order_status_history
  FOR EACH ROW EXECUTE FUNCTION notify_order_events();

-- 3) قبول الطلب: ذرّي، أول مندوب متاح في نفس محافظة الطلب فقط
CREATE OR REPLACE FUNCTION claim_order(p_order uuid, p_agent uuid) RETURNS boolean AS $$
DECLARE oid uuid; auid uuid;
BEGIN
  UPDATE orders o SET agent_id = p_agent
    FROM delivery_agents a
   WHERE o.id = p_order AND a.id = p_agent AND a.is_active AND a.is_available
     AND o.agent_id IS NULL AND o.status = 'ready_for_delivery'
     AND o.governorate_id = a.current_governorate_id
  RETURNING o.id, a.user_id INTO oid, auid;
  IF oid IS NULL THEN RETURN false; END IF;
  -- يُغلق إشعار الطلب عند بقية المناديب
  UPDATE notifications SET read_at = now()
   WHERE type = 'order_available' AND entity_id = p_order::text AND read_at IS NULL AND user_id <> auid;
  RETURN true;
END; $$ LANGUAGE plpgsql;

COMMIT;
