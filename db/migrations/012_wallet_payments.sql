-- الدفع الإلكتروني بالتحويل لمحفظة وسيطك: حسابات الاستلام (تضيفها الإدارة) + إثباتات التحويل من العملاء + تأكيد الإدارة
CREATE TABLE IF NOT EXISTS payment_accounts (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  method         text NOT NULL REFERENCES payment_methods(code),
  account_name   text NOT NULL,
  account_number text NOT NULL,
  instructions   text,
  is_active      boolean NOT NULL DEFAULT true,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (method <> 'cod')
);
CREATE INDEX IF NOT EXISTS payment_accounts_method_idx ON payment_accounts(method) WHERE is_active;

CREATE TABLE IF NOT EXISTS payment_proofs (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  payment_id    uuid NOT NULL REFERENCES payments(id),
  order_id      uuid NOT NULL REFERENCES orders(id),
  method        text NOT NULL REFERENCES payment_methods(code),
  sender_name   text NOT NULL,
  sender_phone  text,
  reference     text NOT NULL,
  receipt_url   text,
  status        text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted','confirmed','rejected')),
  reject_reason text,
  submitted_at  timestamptz NOT NULL DEFAULT now(),
  reviewed_by   uuid REFERENCES users(id),
  reviewed_at   timestamptz,
  CHECK (status <> 'rejected' OR reject_reason IS NOT NULL)
);
-- رقم العملية لا يُستخدم لأكثر من إثبات فعّال، وإثبات واحد قيد المراجعة لكل دفعة
CREATE UNIQUE INDEX IF NOT EXISTS payment_proofs_ref_uniq ON payment_proofs(method, lower(reference)) WHERE status IN ('submitted','confirmed');
CREATE UNIQUE INDEX IF NOT EXISTS payment_proofs_one_open ON payment_proofs(payment_id) WHERE status = 'submitted';
CREATE INDEX IF NOT EXISTS payment_proofs_status_idx ON payment_proofs(status, submitted_at);

-- الطرق صارت منفّذة؛ تبقى معطّلة (is_enabled=false) حتى تضيف الإدارة حساباً وتفعّلها
UPDATE payment_methods SET readiness = 'complete' WHERE code IN ('kuraimi','jawwali','onecash') AND readiness = 'not_implemented';

INSERT INTO permissions(code, name_ar, module_code) VALUES ('payments.manage', 'المدفوعات الإلكترونية وحسابات الدفع', NULL) ON CONFLICT DO NOTHING;
INSERT INTO role_permissions SELECT r.id, p.id FROM roles r, permissions p WHERE p.code = 'payments.manage' AND r.code IN ('super_admin','accountant') ON CONFLICT DO NOTHING;

-- لا يتقدّم طلب مدفوع إلكترونياً قبل تأكيد الدفع، ولا يُلغى بعد تأكيده قبل استرداد المبلغ (حماية من ضياع مال العميل)
CREATE OR REPLACE FUNCTION orders_require_online_payment() RETURNS trigger LANGUAGE plpgsql AS $function$
DECLARE paid boolean;
BEGIN
  SELECT EXISTS (SELECT 1 FROM payments WHERE order_id = NEW.id AND status = 'collected') INTO paid;
  IF NEW.status IN ('confirmed','preparing','ready_for_delivery','out_for_delivery','delivered') AND NOT paid THEN
    RAISE EXCEPTION 'الطلب بانتظار تأكيد الدفع الإلكتروني';
  END IF;
  IF NEW.status = 'cancelled' AND paid THEN
    RAISE EXCEPTION 'الطلب مدفوع إلكترونياً: لا يمكن إلغاؤه قبل استرداد المبلغ للعميل (تواصل مع الإدارة)';
  END IF;
  RETURN NEW;
END; $function$;
DROP TRIGGER IF EXISTS orders_online_payment_guard ON orders;
CREATE TRIGGER orders_online_payment_guard BEFORE UPDATE OF status ON orders
  FOR EACH ROW WHEN (NEW.status IS DISTINCT FROM OLD.status AND NEW.payment_method <> 'cod')
  EXECUTE FUNCTION orders_require_online_payment();
