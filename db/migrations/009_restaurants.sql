-- ============================================================
-- وسيطك | 009_restaurants.sql
-- قسم المطاعم: نوع التاجر، عمولة تُخصم من المطعم (منفصلة عن زيادة 20% للتجار)،
-- فتح/إغلاق المطعم، وحدة وصلاحيات وأدوار (مدير التجار / مدير المطاعم).
-- غير مطبّق على قاعدة الإنتاج بعد: يُطبَّق يدوياً بعد اختبار الإشعارات والتوزيع.
-- ============================================================
BEGIN;

-- 1) نوع التاجر وحالة المطعم
ALTER TABLE merchants
  ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'store',
  ADD COLUMN IF NOT EXISTS is_open boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS prep_minutes int;
ALTER TABLE merchants DROP CONSTRAINT IF EXISTS merchants_kind_check;
ALTER TABLE merchants ADD CONSTRAINT merchants_kind_check CHECK (kind IN ('store', 'restaurant'));
ALTER TABLE merchants DROP CONSTRAINT IF EXISTS merchants_prep_minutes_check;
ALTER TABLE merchants ADD CONSTRAINT merchants_prep_minutes_check CHECK (prep_minutes IS NULL OR prep_minutes BETWEEN 5 AND 240);
CREATE INDEX IF NOT EXISTS merchants_kind_idx ON merchants (kind);

-- 2) نسب عمولة المطاعم (عامة + استثناء لمطعم بعينه) مع سجل تاريخي
CREATE TABLE IF NOT EXISTS restaurant_commission_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id uuid REFERENCES merchants(id),
  percent numeric(5,2) NOT NULL CHECK (percent >= 0 AND percent <= 50),
  is_active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS restaurant_commission_one_active
  ON restaurant_commission_rules ((COALESCE(merchant_id, '00000000-0000-0000-0000-000000000000'::uuid))) WHERE is_active;
INSERT INTO restaurant_commission_rules(merchant_id, percent)
  SELECT NULL, 3 WHERE NOT EXISTS (SELECT 1 FROM restaurant_commission_rules WHERE merchant_id IS NULL AND is_active);

-- 3) تثبيت النسبة في بند الطلب وقت الإنشاء + منع الطلب من مطعم مغلق
ALTER TABLE order_items ADD COLUMN IF NOT EXISTS commission_percent numeric(5,2) NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION order_items_restaurant_guard() RETURNS trigger AS $$
DECLARE k text; op boolean; pct numeric;
BEGIN
  SELECT kind, is_open INTO k, op FROM merchants WHERE id = NEW.merchant_id;
  IF k = 'restaurant' THEN
    IF NOT op THEN RAISE EXCEPTION 'المطعم مغلق حالياً ولا يستقبل الطلبات'; END IF;
    SELECT percent INTO pct FROM restaurant_commission_rules WHERE is_active AND merchant_id = NEW.merchant_id;
    IF pct IS NULL THEN SELECT percent INTO pct FROM restaurant_commission_rules WHERE is_active AND merchant_id IS NULL; END IF;
    NEW.commission_percent := COALESCE(pct, 0);
  END IF;
  RETURN NEW;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS order_items_restaurant_guard ON order_items;
CREATE TRIGGER order_items_restaurant_guard BEFORE INSERT ON order_items FOR EACH ROW EXECUTE FUNCTION order_items_restaurant_guard();

-- 4) المطعم بلا زيادة على السعر: قاعدة تسعير 0% خاصة به تُنشأ تلقائياً
CREATE OR REPLACE FUNCTION merchants_restaurant_pricing() RETURNS trigger AS $$
BEGIN
  IF NEW.kind = 'restaurant' AND NOT EXISTS (SELECT 1 FROM pricing_rules WHERE scope = 'merchant' AND merchant_id = NEW.id AND is_active AND markup_percent = 0) THEN
    INSERT INTO pricing_rules(scope, merchant_id, markup_percent) VALUES ('merchant', NEW.id, 0);
  END IF;
  RETURN NULL;
END; $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS merchants_restaurant_pricing ON merchants;
CREATE TRIGGER merchants_restaurant_pricing AFTER INSERT OR UPDATE OF kind ON merchants FOR EACH ROW EXECUTE FUNCTION merchants_restaurant_pricing();

-- 5) قيد دفتر المنصة المنفصل لعمولة المطاعم
ALTER TABLE platform_ledger DROP CONSTRAINT IF EXISTS platform_ledger_kind_check;
ALTER TABLE platform_ledger ADD CONSTRAINT platform_ledger_kind_check
  CHECK (kind = ANY (ARRAY['markup_revenue'::text, 'delivery_fee'::text, 'markup_reversal'::text, 'adjustment'::text, 'restaurant_commission'::text]));

-- 6) التسليم: للمطعم يُخصم العمولة من مستحقه ويُقيَّد للمنصة قيد منفصل (التجار كما هم)
CREATE OR REPLACE FUNCTION change_order_status(p_order uuid, p_to order_status, p_actor uuid, p_note text DEFAULT NULL::text)
 RETURNS void LANGUAGE plpgsql AS $function$
DECLARE o orders%ROWTYPE; it record; base numeric; comm numeric; dec smallint;
BEGIN
  SELECT * INTO o FROM orders WHERE id = p_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'الطلب غير موجود'; END IF;
  IF NOT EXISTS (SELECT 1 FROM order_transitions WHERE from_status = o.status AND to_status = p_to) THEN
    RAISE EXCEPTION 'انتقال غير مسموح من % إلى %', o.status, p_to;
  END IF;
  PERFORM set_config('app.user_id', p_actor::text, true);

  UPDATE orders SET status = p_to, delivered_at = CASE WHEN p_to = 'delivered' THEN now() ELSE delivered_at END WHERE id = p_order;
  INSERT INTO order_status_history(order_id, from_status, to_status, actor_id, note) VALUES (p_order, o.status, p_to, p_actor, p_note);

  IF p_to = 'cancelled' THEN
    PERFORM set_config('app.order_id', p_order::text, true);
    PERFORM set_config('app.inv_reason', 'order_release', true);
    FOR it IN SELECT variant_id, sum(quantity) q FROM order_items WHERE order_id = p_order GROUP BY variant_id ORDER BY variant_id LOOP
      UPDATE inventory SET quantity = quantity + it.q WHERE variant_id = it.variant_id;
    END LOOP;
    UPDATE payments SET status = 'failed' WHERE order_id = p_order AND status = 'pending';
  ELSIF p_to = 'delivered' THEN
    FOR it IN SELECT * FROM order_items WHERE order_id = p_order LOOP
      base := it.merchant_unit_price * it.quantity;
      comm := 0;
      IF it.commission_percent > 0 THEN
        SELECT decimals INTO dec FROM currencies WHERE code = it.merchant_currency;
        comm := round(base * it.commission_percent / 100, COALESCE(dec, 0));
      END IF;
      INSERT INTO merchant_transactions(merchant_id, kind, amount, currency, order_id, order_item_id, actor_id, note)
      VALUES (it.merchant_id, 'sale_credit', base - comm, it.merchant_currency, p_order, it.id, p_actor,
              CASE WHEN comm > 0 THEN 'بعد خصم عمولة ' || it.commission_percent || '%' END);
      IF comm > 0 THEN
        INSERT INTO platform_ledger(kind, amount, currency, order_id, order_item_id, actor_id, note)
        VALUES ('restaurant_commission', comm, it.merchant_currency, p_order, it.id, p_actor, 'عمولة مطعم ' || it.commission_percent || '%');
      END IF;
      IF it.markup_unit_amount <> 0 THEN
        INSERT INTO platform_ledger(kind, amount, currency, order_id, order_item_id, actor_id)
        VALUES ('markup_revenue', it.markup_unit_amount * it.quantity, it.merchant_currency, p_order, it.id, p_actor);
      END IF;
    END LOOP;
    IF o.delivery_fee > 0 THEN
      INSERT INTO platform_ledger(kind, amount, currency, order_id, actor_id) VALUES ('delivery_fee', o.delivery_fee, o.currency, p_order, p_actor);
    END IF;
    UPDATE payments SET status = 'collected', collected_by = p_actor, collected_at = now() WHERE order_id = p_order AND status = 'pending';
  END IF;
END; $function$;

-- 7) لا مرتجعات للوجبات
CREATE OR REPLACE FUNCTION returns_check_window() RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE o orders%ROWTYPE; qty int;
BEGIN
  IF EXISTS (SELECT 1 FROM order_items i JOIN merchants m ON m.id = i.merchant_id WHERE i.id = NEW.order_item_id AND m.kind = 'restaurant') THEN
    RAISE EXCEPTION 'لا يمكن إرجاع وجبات المطاعم';
  END IF;
  SELECT * INTO o FROM orders WHERE id = NEW.order_id;
  IF o.delivered_at IS NULL THEN RAISE EXCEPTION 'لا يمكن طلب إرجاع قبل التسليم'; END IF;
  IF now() > o.delivered_at + interval '24 hours' THEN RAISE EXCEPTION 'انتهت مهلة الإرجاع (24 ساعة من التسليم)'; END IF;
  SELECT quantity INTO qty FROM order_items WHERE id = NEW.order_item_id AND order_id = NEW.order_id;
  IF qty IS NULL THEN RAISE EXCEPTION 'البند لا يتبع هذا الطلب'; END IF;
  IF NEW.quantity > qty THEN RAISE EXCEPTION 'كمية الإرجاع أكبر من الكمية المشتراة'; END IF;
  RETURN NEW;
END; $function$;

-- 8) عرض المنتجات العام يحمل نوع التاجر (عمود إضافي في النهاية)
CREATE OR REPLACE VIEW public_products AS
 SELECT p.id,
    p.name_ar,
    p.description,
    p.details,
    p.category_id,
    p.merchant_id,
    m.shop_name,
    round((p.final_price * safe_exchange_rate(p.priced_currency, b.code)), (b.decimals)::integer) AS price,
    b.code AS currency,
    ( SELECT pi.url
           FROM product_images pi
          WHERE (pi.product_id = p.id)
          ORDER BY pi.sort_order, pi.created_at
         LIMIT 1) AS image_url,
    (EXISTS ( SELECT 1
           FROM (product_variants v
             JOIN inventory i ON ((i.variant_id = v.id)))
          WHERE ((v.product_id = p.id) AND v.is_active AND (i.quantity > 0)))) AS in_stock,
    ( SELECT round(avg(r.product_rating), 1) AS round
           FROM reviews r
          WHERE ((r.product_id = p.id) AND r.is_visible)) AS avg_rating,
    ( SELECT count(*) AS count
           FROM reviews r
          WHERE ((r.product_id = p.id) AND r.is_visible)) AS review_count,
    p.created_at,
    m.kind
   FROM (((products p
     JOIN merchants m ON (((m.id = p.merchant_id) AND (m.status = 'approved'::merchant_status))))
     JOIN categories c ON (((c.id = p.category_id) AND c.is_active)))
     CROSS JOIN ( SELECT currencies.code,
            currencies.decimals
           FROM currencies
          WHERE currencies.is_base) b)
  WHERE ((p.status = 'approved'::product_status) AND p.is_available AND (p.final_price IS NOT NULL) AND (safe_exchange_rate(p.priced_currency, b.code) IS NOT NULL));

-- 9) الوحدة والصلاحيات والأدوار (معطّلة حتى يفعّلها المدير من إدارة الوحدات)
INSERT INTO system_modules(code, name_ar, description, status, is_core, readiness, settings)
  VALUES ('restaurants', 'المطاعم', 'مطاعم بعمولة تُخصم من المطعم، نافذة إدارة مستقلة', 'disabled', false, 'complete', '{}')
  ON CONFLICT (code) DO NOTHING;
INSERT INTO module_dependencies(module_code, depends_on_code) VALUES ('restaurants', 'accounting') ON CONFLICT DO NOTHING;

INSERT INTO permissions(code, name_ar, module_code) VALUES
  ('restaurants.review', 'مراجعة طلبات المطاعم والمنتجات', 'restaurants'),
  ('restaurants.manage', 'إدارة المطاعم ونسبة العمولة', 'restaurants')
  ON CONFLICT (code) DO NOTHING;

INSERT INTO roles(code, name_ar, is_system) VALUES ('stores_manager', 'مدير التجار', true), ('restaurants_manager', 'مدير المطاعم', true) ON CONFLICT (code) DO NOTHING;

INSERT INTO role_permissions(role_id, permission_id)
  SELECT r.id, p.id FROM roles r JOIN permissions p ON
    (r.code = 'stores_manager' AND p.code IN ('admin.access', 'merchants.review', 'merchants.manage', 'products.review', 'orders.view'))
    OR (r.code = 'restaurants_manager' AND p.code IN ('admin.access', 'restaurants.review', 'restaurants.manage', 'products.review', 'orders.view'))
    OR (r.code = 'super_admin' AND p.code IN ('restaurants.review', 'restaurants.manage'))
  ON CONFLICT DO NOTHING;

COMMIT;
