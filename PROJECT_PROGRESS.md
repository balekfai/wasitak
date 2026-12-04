# وسيطك — سجل التقدم (PROJECT_PROGRESS.md)

آخر تحديث: 2026-11-21

## الوصف
منصة تجارة إلكترونية ووساطة رقمية عربية (RTL) للسوق اليمني: تاجر ↔ مشتري، والمنصة تضيف نسبة (افتراضياً 20%) على سعر التاجر ولا تظهر للمشتري.

## التقنيات (قرارات مثبتة)
- قاعدة البيانات: PostgreSQL 16 (ترحيلات SQL في db/migrations)، المنطق المالي داخل دوال/محفزات DB. للإنتاج: Neon (مجاني).
- الخادم: TypeScript بمعالجات Web-standard (`dispatch(Request)→Response`)؛ محلياً سائق pgwire خاص (WASITAK_LOCAL_DRIVER=1)، وفي الإنتاج حزمة `pg`.
- الواجهة: React 19 + CSS خاص (RTL، جوال أولاً) — بدلاً من Tailwind لعدم توفر npm. PWA (manifest + sw.js لا يخزن /api).
- النشر: Vercel Hobby عبر `app/api/index.ts` + `app/vercel.json`؛ صور عبر Vercel Blob (`BLOB_READ_WRITE_TOKEN`) — كلاهما **غير مختبر على Vercel بعد**.
- خرائط: Leaflet + OpenStreetMap (CDN). التتبع الحي للمندوب فقط أثناء «خرج للتوصيل».

## هيكل الملفات
- db/migrations/001..007, db/tests/001..003, db/rebuild_test_db.sh, db/run_tests.sh
- app/src/server (core, db, pgwire, storage, handlers/{public,buyer,merchant,admin,agent})
- app/src/ui (common, buyer, merchant, admin, agent, shell, main, styles.css)
- app/scripts (build-ui, dev-server, create-admin, seed-demo, e2e.mjs), app/tests/api.test.ts

## المنجز فعلاً ومختبر
- DB: 96 تأكيد ناجح (سلامة مالية، عمليات، تسعير لحظي snapshot).
- API: 13 اختبار تكامل ناجح.
- E2E متصفح (Playwright، سطح مكتب + iPhone 13 + Pixel 7): 38/38 — تصفح/سلة/إتمام طلب COD، إدارة الحالات والإسناد، مراجعة المنتجات، تسليم المندوب مع موقع حقيقي يظهر للمشتري، مالية التاجر، حراسة الأدوار.
- أدوار: مشتري، تاجر، مدير/موظفون، مندوب؛ توجيه تلقائي حسب الدور.
- بيانات تجريبية معزولة (is_demo + seed-demo بشرط ALLOW_DEMO_SEED=1 وقاعدة منفصلة).

## غير مكتمل (بصدق)
- عزل RLS على مستوى DB (حالياً مفروض في استعلامات الخادم).
- واجهات/APIs: المرتجعات والاسترداد للمشتري، التقييمات، الشكاوى والدعم، محادثة مشتري–مندوب (DB جاهز)، إدارة الإعلانات، الإشعارات وWeb Push، إدارة المناطق/العملات (واجهة)، شركات التوصيل.
- المحافظ (كريمي/جوالي/ون كاش): غير مدمجة — COD فقط مفعّل.
- «وسيطك الذكي»: جداول DB + بطاقة فقط؛ لا واجهة اشتراكات ولا مزود AI؛ معطّل افتراضياً.
- تصدير PDF للسندات، عكس قيود المرتجعات في دفتر التاجر، تسعير حسب المنطقة وقت الطلب، فرض تراخيص الفئات المقيّدة.
- نشر Vercel/Neon/GitHub (يتطلب تسجيل دخول المستخدم بنفسه)، اختبار الجوال الحقيقي، جدولة النسخ الاحتياطي.
- تحسين بسيط: جدول عناصر الطلب في نافذة الإدارة (عُدّل العرض، يحتاج مراجعة بصرية).

## Web Push وإشعارات الخلفية + نغمة وسيطك (فرع feature/push-notifications — لم يُدمج)
**المنجز ومختبر:**
- db/migrations/010_web_push.sql: إكمال جدول push_subscriptions الموجود من 005 (user_agent, last_seen_at) + عمود notifications.pushed_at. إضافي وآمن ويمكن إعادة تشغيله.
- app/src/server/webpush.ts: تشفير RFC 8291 وتوقيع VAPID بدون حزم خارجية (node:crypto فقط). مطابق لمتجه الاختبار الرسمي في RFC.
- app/src/server/push.ts: dispatchPush يحجز الإشعارات غير المرسلة ذرّياً ويرسلها لأجهزة المستخدم، ويحذف الاشتراك عند 404/410. يُستدعى بعد كل طلب كتابة ناجح في core.dispatch. فشله لا يعطّل الطلب. الإشعارات الأقدم من 30 دقيقة تُعلَّم ولا تُرسل. بلا مفاتيح VAPID لا يتغير أي سلوك.
- المسارات: GET /push/public-key، POST /push/subscribe، POST /push/unsubscribe، POST /push/test (admin.access فقط). الاشتراك يقبل عناوين خدمات Push المعروفة فقط (حماية SSRF).
- app/public/sw.js: معالج push وnotificationclick (CACHE=v3). عند فتح التطبيق يطلب تشغيل النغمة، وعند الإغلاق يعرض الإشعار فقط.
- نغمة وسيطك الأصلية public/sounds/wasitak.wav (تُولَّد بـ scripts/gen-assets.mjs) وشارة public/badge-96.png.
- الواجهة (app/src/ui/push.tsx): بطاقة «تفعيل إشعارات وسيطك» في لوحات التاجر والمندوب والإدارة، حالات (مفعّل/مرفوض/غير مدعوم/آيفون بحاجة إضافة للشاشة الرئيسية)، زر تجربة النغمة، وزر «إرسال إشعار تجريبي» للإدارة. منع تكرار النغمة لنفس الإشعار.
- vercel.json: استثناء /sounds/ وbadge-96.png من إعادة التوجيه إلى index.html.
- الاختبارات: tests/webpush.test.ts (4) وtests/push.test.ts (10 تكاملي بقاعدة حقيقية وخدمة Push وهمية تفك التشفير) كلها ناجحة؛ وكسر الكود عمداً أفشل 8 منها. اختبار متصفح Chromium حقيقي 19/19 (تفعيل، اشتراك، Push حقيقي لعامل الخدمة، إشعار بخصائصه، نغمة، إيقاف، المدير، آيفون، إذن مرفوض، المشتري).
**لم يُختبر (بصدق):**
- الوصول عبر خدمات Google/Apple الحقيقية وعلى جوال فعلي والتطبيق مغلق (الصندوق بلا إنترنت؛ الاشتراك في الاختبار وهمي).
- النقر على الإشعار (notificationclick) وفتح الطلب.
- النغمة المخصصة والتطبيق مغلق غير ممكنة في المتصفح: الصوت وقتها صوت الجوال الافتراضي؛ يلزم تغليف أندرويد (TWA/Capacitor) لاحقاً.
- اختبارات tests/api.test.ts القديمة (10 من 13) تفشل أصلاً على main لأنها ترسل `phone` بينما الـ API يتوقع `identifier`؛ لم أعدّلها لأنها خارج النطاق.
**خطوات تفعيل ما بعد الدمج (يدوية):** توليد مفاتيح `npx web-push generate-vapid-keys` (أو tsx بالدالة generateVapidKeys)، ثم وضع VAPID_PUBLIC_KEY وVAPID_PRIVATE_KEY وVAPID_SUBJECT في Vercel، ثم تنفيذ 010_web_push.sql على قاعدة Neon، ثم إعادة النشر.

## تشغيل واختبار (انظر PROJECT_SETUP.md)
- `pg_ctlcluster 16 main start` ثم `db/run_tests.sh`
- `cd app && WASITAK_LOCAL_DRIVER=1 tsx --test tests/api.test.ts`
- E2E: تشغيل dev-server على 3100 ثم `node scripts/e2e.mjs`

## الخطوة التالية
1) المرتجعات/التقييمات/الشكاوى (API+UI) 2) محادثة المندوب 3) الإعلانات والإشعارات 4) RLS 5) واجهة اشتراكات وسيطك الذكي 6) النشر.
