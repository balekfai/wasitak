import React, { useEffect, useRef, useState } from 'react';
import { api, useFetch, useMe, useAction, Async, Status, ORDER_STATUS, money, dt, Link } from './common';
import { DashShell } from './shell';
import { Icon } from './icons';
import { ChatBox } from './chat';

// مشاركة الموقع: بعد موافقة المندوب فقط، وأثناء طلب «خرج للتوصيل» فقط، ويتوقف تلقائياً عند التسليم
function useLocationShare(orderIds: string[]) {
  const [state, setState] = useState<'off' | 'asking' | 'on' | 'denied' | 'unsupported'>('off'); const last = useRef(0); const idsKey = orderIds.join(',');
  useEffect(() => {
    last.current = 0;   // قائمة الطلبات تغيّرت: أول موقع بعدها يُرسل فوراً ولا يُتجاهل بسبب مؤقّت الطلب السابق
    if (!idsKey) { setState('off'); return; }
    if (!('geolocation' in navigator)) { setState('unsupported'); return; }
    setState('asking');
    const id = navigator.geolocation.watchPosition(p => {
      setState('on'); if (Date.now() - last.current < 8000) return; last.current = Date.now();
      // كل طلب خرج للتوصيل مع هذا المندوب يتلقى الموقع (قد يوصّل أكثر من طلب في رحلة واحدة)
      for (const id of idsKey.split(',')) api(`/agent/orders/${id}/location`, { body: { lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy } }).catch(() => {});
    }, e => setState(e.code === 1 ? 'denied' : 'off'), { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
    return () => navigator.geolocation.clearWatch(id);
  }, [idsKey]);
  return state;
}

// العنوان الكامل: المحافظة — المنطقة — التفاصيل (الحارة/الشارع/المعلم)
const fullAddress = (o: any) => [o.governorate, o.area, o.address_detail].filter(Boolean).join(' — ');
// رابط الملاحة: بإحداثيات العميل إن حددها، وإلا بحث نصي بالعنوان في خرائط جوجل
const mapsUrl = (o: any) => o.dest_lat != null && o.dest_lng != null
  ? `https://www.google.com/maps/dir/?api=1&destination=${o.dest_lat},${o.dest_lng}&travelmode=driving`
  : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([o.address_detail, o.area, o.governorate, 'اليمن'].filter(Boolean).join(' '))}`;

function Availability({ onChange }: { onChange: () => void }) {
  const r = useFetch<any>('/agent/me'); const { run, busy } = useAction(); const [gov, setGov] = useState('');
  useEffect(() => { if (r.data?.agent) setGov(r.data.agent.current_governorate_id || ''); }, [r.data]);
  return <Async r={r}>{d => { const a = d.agent;
    return <div className={'card stack'} style={a.is_available ? { borderColor: 'var(--ok)', background: 'var(--ok-soft)' } : undefined}>
      <div className="row between"><div><b>{a.is_available ? 'أنت متواجد الآن' : 'أنت غير متواجد'}</b>
        <div className="small muted">{a.is_available ? `تصلك طلبات محافظة ${a.governorate}` : 'فعّل التواجد لتصلك طلبات التوصيل في محافظتك'}</div></div>
        <span className={'badge ' + (a.is_available ? 'ok' : '')}>{a.is_available ? 'متواجد' : 'غير متواجد'}</span></div>
      <div className="row"><select className="input grow" aria-label="المحافظة التي تتواجد فيها" value={gov} onChange={e => setGov(e.target.value)}>
        <option value="">اختر محافظتك…</option>{d.governorates.map((g: any) => <option key={g.id} value={g.id}>{g.name_ar}</option>)}</select>
        {a.is_available
          ? <><button className="btn secondary" disabled={busy || !gov || gov === a.current_governorate_id} onClick={() => run(() => api('/agent/availability', { body: { available: true, governorate_id: gov } }), 'تم تحديث المحافظة').then(() => { r.reload(); onChange(); })}>تغيير المحافظة</button>
            <button className="btn ghost" disabled={busy} onClick={() => run(() => api('/agent/availability', { body: { available: false } }), 'أصبحت غير متواجد').then(() => { r.reload(); onChange(); })}>إيقاف التواجد</button></>
          : <button className="btn" disabled={busy || !gov} onClick={() => run(() => api('/agent/availability', { body: { available: true, governorate_id: gov } }), 'أنت متواجد الآن').then(() => { r.reload(); onChange(); })}>أنا متواجد</button>}</div></div>; }}</Async>;
}

function AvailableOrders({ refreshKey, onClaimed }: { refreshKey: number; onClaimed: () => void }) {
  const r = useFetch<any>('/agent/available-orders', [refreshKey]); const { run, busy } = useAction();
  useEffect(() => { const h = setInterval(r.reload, 15000); return () => clearInterval(h); }, []);
  if (!r.data?.orders.length) return null;
  return <div className="stack"><h2>طلبات متاحة للقبول</h2>{r.data.orders.map((o: any) => <div key={o.id} className="card stack" style={{ borderColor: 'var(--accent)' }}>
    <div className="row between"><b className="num">{o.order_number}</b><span className="badge warn">أول من يقبل يستلم</span></div>
    <div className="muted">{fullAddress(o)}</div>
    <div className="small">{o.items.map((i: any) => `${i.name} × ${i.qty}`).join('، ')}</div>
    <div className="row between"><span className="small muted">المبلغ</span><b className="price num">{money(o.total, o.currency)}</b></div>
    <button className="btn accent" disabled={busy} onClick={() => run(() => api(`/agent/orders/${o.id}/claim`, { body: {} }), 'تم تسجيل الطلب باسمك').then(() => { r.reload(); onClaimed(); })}><Icon name="check" size={16} /> قبول الطلب</button></div>)}</div>;
}

export function AgentApp() {
  const [tick, setTick] = useState(0); const [chatOpen, setChatOpen] = useState<string | null>(null);
  const { me } = useMe(); const r = useFetch<any>('/agent/orders'); const { run, busy } = useAction();
  const outIds: string[] = (r.data?.orders || []).filter((o: any) => o.status === 'out_for_delivery').map((o: any) => o.id);
  const active = outIds.length > 0;
  const loc = useLocationShare(outIds);
  useEffect(() => { const h = setInterval(r.reload, 30000); return () => clearInterval(h); }, []);
  if (me?.user?.role !== 'delivery_agent') return <div className="auth alert warn">هذه الواجهة لمندوبي التوصيل فقط. <Link href="/login">تسجيل الدخول</Link></div>;
  return <DashShell title="واجهة المندوب" nav={[{ href: '/agent', icon: 'truck', label: 'مهامي' }]}><h1>مهام التوصيل</h1>
    <Availability onChange={() => setTick(t => t + 1)} />
    <AvailableOrders refreshKey={tick} onClaimed={r.reload} />
    <h2 style={{ marginTop: 16 }}>مهامي</h2>
    {active && <div className={'alert ' + (loc === 'on' ? 'ok' : 'warn')} style={{ marginBottom: 12 }}>{loc === 'on' ? <><Icon name="pin" /> موقعك يُشارك مع العميل أثناء هذه المهمة فقط، ويتوقف تلقائياً عند التسليم.</> : loc === 'denied' ? <><Icon name="alert" /> رفضتَ إذن الموقع؛ لن يتمكن العميل من تتبعك. فعّله من إعدادات المتصفح.</> : loc === 'unsupported' ? 'جهازك لا يدعم الموقع.' : 'يُرجى الموافقة على مشاركة الموقع…'}<div className="small">ملاحظة: على الهاتف أبقِ الصفحة مفتوحة والشاشة مضاءة، فبعض الأجهزة توقف تحديث الموقع في الخلفية.</div></div>}
    <Async r={r}>{d => <div className="stack">
      {d.collected.length > 0 && <div className="card row">{d.collected.map((c: any) => <div key={c.currency} className="stat"><span className="v num">{money(c.total, c.currency)}</span><span className="l">المبالغ التي حصّلتها</span></div>)}</div>}
      {d.orders.length ? d.orders.map((o: any) => <div key={o.id} className="card stack"><div className="row between"><b className="num">{o.order_number}</b><Status map={ORDER_STATUS} v={o.status} /></div>
        <div><b>{o.recipient_name}</b> · <a href={'tel:' + o.recipient_phone} className="num" dir="ltr">{o.recipient_phone}</a></div><div className="muted">{fullAddress(o)}</div>{o.delivery_notes && <div className="small">ملاحظات: {o.delivery_notes}</div>}
        <div className="small">{o.items.map((i: any) => `${i.name} × ${i.qty}`).join('، ')}</div>
        {o.payment_method === 'cod' ? <div className="row between"><span>المبلغ المطلوب تحصيله (عند الاستلام)</span><b className="price num">{money(o.total, o.currency)}</b></div> : <div className="alert ok"><Icon name="check-circle" /> مدفوع مسبقاً إلكترونياً — لا تحصّل أي مبلغ من العميل</div>}
        <div className="row"><a className="btn secondary sm" href={'tel:' + o.recipient_phone}><Icon name="phone-call" size={16} /> اتصال</a>
          {['ready_for_delivery', 'out_for_delivery'].includes(o.status) && <a className="btn secondary sm" target="_blank" rel="noreferrer" href={mapsUrl(o)}><Icon name="pin" size={16} /> الخريطة</a>}
          {['ready_for_delivery', 'out_for_delivery'].includes(o.status) && <button className="btn secondary sm" onClick={() => setChatOpen(chatOpen === o.id ? null : o.id)}><Icon name="chat" size={16} /> {chatOpen === o.id ? 'إخفاء الرسائل' : 'رسائل العميل'}</button>}
          {o.status === 'ready_for_delivery' && <button className="btn" disabled={busy} onClick={() => run(() => api(`/agent/orders/${o.id}/status`, { body: { to: 'out_for_delivery' } }), 'بدأ التوصيل').then(r.reload)}><Icon name="play" size={16} /> بدء التوصيل</button>}
          {o.status === 'out_for_delivery' && <button className="btn accent" disabled={busy} onClick={() => confirm('تأكيد تسليم الطلب وتحصيل المبلغ؟') && run(() => api(`/agent/orders/${o.id}/status`, { body: { to: 'delivered' } }), 'تم تسجيل التسليم').then(r.reload)}><Icon name="check" size={16} /> تأكيد التسليم</button>}
          {['confirmed', 'preparing', 'new'].includes(o.status) && <span className="muted small">بانتظار تجهيز الطلب</span>}</div>
        {chatOpen === o.id && <ChatBox orderId={o.id} who="agent" />}
        {o.delivered_at && <div className="small muted">سُلّم: {dt(o.delivered_at)}</div>}</div>) : <div className="card empty">لا مهام مسندة إليك حالياً.</div>}</div>}</Async></DashShell>;
}
