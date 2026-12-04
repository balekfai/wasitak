import React, { useEffect, useState } from 'react';
import { api, useAction, useMe, useRoute, useToast } from './common';

// ================= نغمة وسيطك =================
// تُشغَّل عند وصول إشعار والتطبيق مفتوح (من عامل الخدمة أو من الفحص الدوري). كل إشعار يُسمَع مرة واحدة فقط حتى لو وصل من المصدرين.
let audio: HTMLAudioElement | null = null; const played = new Set<number>(); let lastAt = 0;
export function playWasitakSound(nid?: number): Promise<boolean> {
  if (nid != null) { if (played.has(nid)) return Promise.resolve(false); played.add(nid); if (played.size > 200) played.clear(); }
  if (Date.now() - lastAt < 1200) return Promise.resolve(false); lastAt = Date.now();
  try { audio = audio || new Audio('/sounds/wasitak.wav'); audio.currentTime = 0; return audio.play().then(() => true, () => false); } catch { return Promise.resolve(false); }
}

// ================= حالة الجهاز =================
const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isStandalone = () => (navigator as any).standalone === true || matchMedia('(display-mode: standalone)').matches;
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
function keyBytes(b64: string) { const s = atob(b64.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(b64.length / 4) * 4, '=')); return Uint8Array.from(s, c => c.charCodeAt(0)); }
const sameKey = (a: ArrayBuffer | null | undefined, b: Uint8Array) => !!a && new Uint8Array(a).length === b.length && new Uint8Array(a).every((v, i) => v === b[i]);

async function subscribeThisDevice(publicKey: string) {
  const reg = await navigator.serviceWorker.ready; const key = keyBytes(publicKey);
  let sub = await reg.pushManager.getSubscription();
  if (sub && !sameKey(sub.options.applicationServerKey, key)) { await sub.unsubscribe(); sub = null; }   // تغيّرت مفاتيح الخادم
  sub = sub || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const j = sub.toJSON();
  await api('/push/subscribe', { body: { endpoint: j.endpoint, keys: j.keys } });
  return sub;
}

// يربط رسائل عامل الخدمة بالتطبيق: تشغيل النغمة، والانتقال لصفحة الطلب عند الضغط على الإشعار
export function PushBridge() {
  const { go } = useRoute();
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const f = (e: MessageEvent) => {
      if (e.data?.type === 'play-sound') playWasitakSound(e.data.nid);
      else if (e.data?.type === 'navigate' && typeof e.data.url === 'string' && e.data.url.startsWith('/')) go(e.data.url);
    };
    navigator.serviceWorker.addEventListener('message', f); return () => navigator.serviceWorker.removeEventListener('message', f);
  }, [go]);
  return null;
}

// ================= زر «تفعيل إشعارات وسيطك» =================
type St = 'loading' | 'hidden' | 'ios-install' | 'unsupported' | 'denied' | 'off' | 'on';
export function PushSetup() {
  const { me } = useMe(); const toast = useToast(); const { run, busy } = useAction();
  const [st, setSt] = useState<St>('loading'); const [pubKey, setPubKey] = useState('');
  const staff = !!me?.user?.is_staff;

  useEffect(() => {
    if (!me?.user) return; let live = true; const set = (s: St) => live && setSt(s);
    (async () => {
      if (isIOS && !isStandalone()) return set('ios-install');
      if (!supported()) return set('unsupported');
      const cfg = await api<{ enabled: boolean; key: string | null }>('/push/public-key').catch(() => null);
      if (!cfg?.enabled || !cfg.key) return set('hidden');          // الخادم بلا مفاتيح VAPID بعد: لا نعرض شيئاً
      setPubKey(cfg.key);
      if (Notification.permission === 'denied') return set('denied');
      if (Notification.permission === 'granted') {
        // إعادة ربط الاشتراك بالحساب الحالي في كل دخول (مهم إذا تبدّل الحساب على نفس الجهاز) وتجديد آخر ظهور
        try { await subscribeThisDevice(cfg.key); return set('on'); } catch { return set('off'); }
      }
      set('off');
    })();
    return () => { live = false; };
  }, [me?.user?.id]);

  if (!me?.user || st === 'loading' || st === 'hidden') return null;

  const enable = () => run(async () => {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') { setSt(perm === 'denied' ? 'denied' : 'off'); throw new Error(perm === 'denied' ? 'تم رفض الإذن. فعّله من إعدادات المتصفح للموقع ثم أعد المحاولة' : 'لم يتم منح إذن الإشعارات'); }
    await subscribeThisDevice(pubKey);
    setSt('on'); await playWasitakSound();                          // تجربة النغمة مرة واحدة (وتفتح صلاحية الصوت في هذه الجلسة)
  }, 'تم تفعيل إشعارات وسيطك على هذا الجهاز');

  const disable = () => run(async () => {
    const reg = await navigator.serviceWorker.ready; const sub = await reg.pushManager.getSubscription();
    if (sub) { await api('/push/unsubscribe', { body: { endpoint: sub.endpoint } }).catch(() => {}); await sub.unsubscribe(); }
    setSt('off');
  }, 'تم إيقاف الإشعارات على هذا الجهاز');

  const test = () => run(async () => {
    const r = await api<{ sent: number; failed: number; devices: number }>('/push/test', { body: {} });
    if (!r.sent) throw new Error('تعذر الإرسال لأي جهاز. أعد تفعيل الإشعارات ثم جرّب');
    toast(`أُرسل الإشعار إلى ${r.sent} جهاز. أغلق التطبيق وانتظر وصوله`, 'ok');
  });

  if (st === 'ios-install') return <div className="card stack" role="note" style={{ borderColor: '#ca8a04', background: 'var(--warn-soft)' }}><b>إشعارات وسيطك على الآيفون</b>
    <span className="small">الإشعارات لا تعمل على الآيفون إلا بعد إضافة التطبيق للشاشة الرئيسية: اضغط زر المشاركة في سفاري ثم «إضافة إلى الشاشة الرئيسية»، وافتح وسيطك من أيقونته وفعّل الإشعارات من هنا.</span></div>;
  if (st === 'unsupported') return <div className="card small muted" role="note">هذا المتصفح لا يدعم إشعارات الخلفية. على الأندرويد استخدم Chrome، وللحصول على أفضل نتيجة ثبّت التطبيق على الشاشة الرئيسية.</div>;
  if (st === 'denied') return <div className="card stack" role="note" style={{ borderColor: 'var(--danger)', background: 'var(--danger-soft)' }}><b>الإشعارات محظورة لهذا الموقع</b>
    <span className="small">رفضت الإذن سابقاً، لذلك لن تصلك الطلبات إلا والتطبيق مفتوح. افتح إعدادات الموقع في المتصفح (أيقونة القفل بجانب العنوان) واسمح بالإشعارات، ثم أعد فتح الصفحة.</span></div>;
  if (st === 'on') return <div className="card row between" style={{ borderColor: 'var(--ok)', background: 'var(--ok-soft)' }}>
    <div><b>إشعارات وسيطك مفعّلة</b><div className="small muted">تصلك الطلبات حتى لو كان التطبيق مغلقاً</div></div>
    <div className="row"><button type="button" className="btn ghost sm" onClick={() => playWasitakSound()}>تجربة النغمة</button>
      {staff && <button type="button" className="btn secondary sm" disabled={busy} onClick={test}>إرسال إشعار تجريبي</button>}
      <button type="button" className="btn ghost sm" disabled={busy} onClick={disable}>إيقاف</button></div></div>;
  return <div className="card stack" style={{ borderColor: 'var(--brand)' }}><div><b>فعّل إشعارات وسيطك</b>
    <div className="small muted">{me.user.role === 'delivery_agent' ? 'لتصلك طلبات التوصيل الجديدة فور جاهزيتها حتى والتطبيق مغلق' : me.user.role === 'merchant' ? 'لتعرف بالطلب الجديد فور وصوله حتى والتطبيق مغلق' : 'لتصلك تنبيهات الطلبات حتى والتطبيق مغلق'}</div></div>
    <button type="button" className="btn block" disabled={busy} onClick={enable}>تفعيل إشعارات وسيطك</button></div>;
}
