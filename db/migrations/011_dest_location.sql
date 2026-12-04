-- موقع التسليم الاختياري (يحدده العميل بزر «حدد موقعي» عند الطلب) ليستخدمه المندوب في الخرائط
ALTER TABLE orders ADD COLUMN IF NOT EXISTS dest_lat double precision CHECK (dest_lat IS NULL OR dest_lat BETWEEN -90 AND 90);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS dest_lng double precision CHECK (dest_lng IS NULL OR dest_lng BETWEEN -180 AND 180);
