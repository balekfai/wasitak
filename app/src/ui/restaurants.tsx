import React, { useEffect, useState } from 'react';
import { api, useFetch, useAction, Async, Field, Input, Stat, Modal, MERCHANT_STATUS, money, dt } from './common';
import { Icon } from './icons';

// ================= إدارة المطاعم (للإدارة) =================
export function AdminRestaurants() {
  const [st, setSt] = useState(''); const r = useFetch<any>('/admin/restaurants'); const { run, busy } = useAction();
  const act = (id: string, decision: string, ask = false) => { const reason = ask ? prompt('اكتب السبب:') : undefined; if (ask && !reason) return; run(() => api(`/admin/merchants/${id}/decision`, { body: { decision, reason } }), 'تم').then(() => r.reload()); };
  return <><h1>المطاعم</h1>
    <div className="chips"><button className={'chip' + (!st ? ' on' : '')} onClick={() => setSt('')}>الكل</button>{Object.entries(MERCHANT_STATUS).map(([k, v]) => <button key={k} className={'chip' + (st === k ? ' on' : '')} onClick={() => setSt(k)}>{v[0]}</button>)}</div>
    <Async r={r}>{d => { const rows = d.restaurants.filter((m: any) => !st || m.status === st);
      return rows.length ? <div className="tablewrap"><table className="t"><thead><tr><th>المطعم</th><th>المالك</th><th>المحافظة</th><th>الوجبات</th><th>العمولة</th><th>الحالة</th><th></th></tr></thead><tbody>{rows.map((m: any) => <tr key={m.id}>
        <td><b>{m.shop_name}</b>{m.status === 'approved' && <span className={'badge ' + (m.is_open ? 'ok' : '')} style={{ marginRight: 4 }}>{m.is_open ? 'مفتوح' : 'مغلق'}</span>}<div className="muted small">{dt(m.created_at)}</div></td>
        <td>{m.full_name}<div className="num small muted" dir="ltr">{m.phone}</div></td><td>{m.governorate || '—'}</td><td className="num">{m.products}</td>
        <td><b className="num">{Number(m.commission_percent)}%</b>{m.custom_rate && <span className="badge info" style={{ marginRight: 4 }}>خاصة</span>}<div className="muted small num">حصلت المنصة: {money(m.commission_total)}</div></td>
        <td><span className={'badge ' + (MERCHANT_STATUS[m.status]?.[1] || '')}>{MERCHANT_STATUS[m.status]?.[0] || m.status}</span></td>
        <td><div className="row">{['pending', 'rejected'].includes(m.status) && <button className="btn sm" disabled={busy} onClick={() => act(m.id, 'approve')}>قبول</button>}{m.status === 'pending' && <button className="btn sm danger" disabled={busy} onClick={() => act(m.id, 'reject', true)}>رفض</button>}
          {m.status === 'approved' && <button className="btn sm ghost" disabled={busy} onClick={() => act(m.id, 'suspend', true)}>إيقاف</button>}{m.status === 'suspended' && <button className="btn sm" disabled={busy} onClick={() => act(m.id, 'reactivate')}>تفعيل</button>}</div></td></tr>)}</tbody></table></div>
        : <div className="card empty">لا توجد مطاعم بعد. يسجّل المطعم من صفحة «حساب جديد» ثم «أنا مطعم»، وتراجع طلبه هنا.</div>; }}</Async></>;
}

// ================= نسبة عمولة المطاعم (نافذة مستقلة عن نسبة التجار 20%) =================
export function AdminCommission() {
  const r = useFetch<any>('/admin/restaurants/commission'); const rs = useFetch<any>('/admin/restaurants'); const { run, busy } = useAction();
  const [pct, setPct] = useState(''); const [edit, setEdit] = useState<any>(null);
  useEffect(() => { if (r.data?.global) setPct(String(Number(r.data.global.percent))); }, [r.data]);
  const save = async (merchant_id: string | null, v: string) => { const n = Number(v); if (!Number.isFinite(n) || n < 0 || n > 50) return alert('النسبة بين 0 و50'); const ok = await run(() => api('/admin/restaurants/commission', { body: { merchant_id, percent: n } }), 'تم حفظ النسبة'); if (ok) { setEdit(null); r.reload(); rs.reload(); } };
  return <><h1>عمولة المطاعم</h1>
    <div className="alert">تُخصم العمولة من مستحق المطعم عند تسليم الطلب، ولا تُضاف على سعر الزبون. وهي مستقلة تماماً عن نسبة الزيادة على التجار. التغيير يسري على الطلبات الجديدة فقط، والطلبات السابقة تبقى بنسبتها.</div>
    <Async r={r}>{d => <>
      <div className="card stack" style={{ marginTop: 14 }}><h2 style={{ margin: 0 }}>النسبة العامة للمطاعم</h2>
        <form className="row" onSubmit={e => { e.preventDefault(); save(null, pct); }}><Input className="input" dir="ltr" inputMode="decimal" style={{ maxWidth: 120 }} aria-label="النسبة العامة" value={pct} onChange={e => setPct(e.target.value)} /><b>%</b><button className="btn" disabled={busy}>حفظ</button></form></div>
      <div className="grid g3" style={{ marginTop: 14 }}>{d.earned.length ? d.earned.map((x: any) => <Stat key={x.currency} v={money(x.total, x.currency)} l="إجمالي عمولات المطاعم المحصّلة" />) : <Stat v="0" l="إجمالي عمولات المطاعم المحصّلة" />}</div>
      <h2 style={{ marginTop: 20 }}>نسب خاصة بمطاعم</h2>
      {d.overrides.length ? <div className="tablewrap"><table className="t"><thead><tr><th>المطعم</th><th>النسبة</th><th></th></tr></thead><tbody>{d.overrides.map((o: any) => <tr key={o.id}><td><b>{o.shop_name}</b></td><td className="num">{Number(o.percent)}%</td>
        <td><div className="row"><button className="btn sm secondary" onClick={() => setEdit({ merchant_id: o.merchant_id, name: o.shop_name, percent: String(Number(o.percent)) })}>تعديل</button>
          <button className="btn sm ghost" disabled={busy} onClick={() => run(() => api('/admin/restaurants/commission/reset', { body: { merchant_id: o.merchant_id } }), 'عاد للنسبة العامة').then(() => { r.reload(); rs.reload(); })}>إزالة</button></div></td></tr>)}</tbody></table></div>
        : <div className="card empty">لا توجد نسب خاصة؛ كل المطاعم على النسبة العامة.</div>}
      <h2 style={{ marginTop: 20 }}>تحديد نسبة لمطعم</h2>
      <Async r={rs}>{x => <div className="chips">{x.restaurants.filter((m: any) => m.status === 'approved').map((m: any) => <button key={m.id} className="chip" onClick={() => setEdit({ merchant_id: m.id, name: m.shop_name, percent: String(Number(m.commission_percent)) })}>{m.shop_name} · {Number(m.commission_percent)}%</button>)}
        {!x.restaurants.some((m: any) => m.status === 'approved') && <span className="muted">لا توجد مطاعم معتمدة بعد.</span>}</div>}</Async>
      <h2 style={{ marginTop: 20 }}>سجل التغييرات</h2>
      <div className="tablewrap"><table className="t"><thead><tr><th>النطاق</th><th>النسبة</th><th>بواسطة</th><th>التاريخ</th><th></th></tr></thead><tbody>{d.history.map((h: any) => <tr key={h.id}><td>{h.shop_name || 'عامة'}</td><td className="num">{Number(h.percent)}%</td><td>{h.by || '—'}</td><td className="small">{dt(h.created_at)}</td><td>{h.is_active ? <span className="badge ok">فعّالة</span> : <span className="badge">سابقة</span>}</td></tr>)}</tbody></table></div></>}</Async>
    {edit && <Modal title={`نسبة ${edit.name}`} onClose={() => setEdit(null)}><form className="stack" onSubmit={e => { e.preventDefault(); save(edit.merchant_id, edit.percent); }}>
      <Field label="العمولة %" hint="من 0 إلى 50"><Input dir="ltr" inputMode="decimal" value={edit.percent} onChange={e => setEdit({ ...edit, percent: e.target.value })} /></Field><button className="btn" disabled={busy}>حفظ</button></form></Modal>}</>;
}

// ================= حالة المطعم (لصاحب المطعم): فتح/إغلاق وزمن التجهيز =================
export function ShopStatus({ m, onChange }: { m: any; onChange: () => void }) {
  const { run, busy } = useAction(); const [mins, setMins] = useState(m.prep_minutes ? String(m.prep_minutes) : '');
  if (m?.kind !== 'restaurant') return null;
  return <div className="card stack" style={{ marginBottom: 14, borderColor: m.is_open ? 'var(--ok)' : 'var(--line)' }}>
    <div className="row between"><div><b>{m.is_open ? 'مطعمك مفتوح لاستقبال الطلبات' : 'مطعمك مغلق حالياً'}</b><div className="small muted">{m.is_open ? 'يستطيع الزبائن طلب وجباتك الآن' : 'لن تظهر لك طلبات جديدة حتى تفتح'}</div></div>
      <button className={'btn ' + (m.is_open ? 'secondary' : '')} disabled={busy} onClick={() => run(() => api('/merchant/shop-status', { body: { is_open: !m.is_open } }), m.is_open ? 'تم الإغلاق' : 'تم الفتح').then(onChange)}><Icon name={m.is_open ? 'x' : 'check'} size={16} /> {m.is_open ? 'إغلاق المطعم' : 'فتح المطعم'}</button></div>
    <form className="row" onSubmit={e => { e.preventDefault(); const n = mins ? Number(mins) : null; run(() => api('/merchant/shop-status', { body: { prep_minutes: n } }), 'تم حفظ زمن التجهيز').then(onChange); }}>
      <span className="small bold"><Icon name="clock" size={16} /> زمن التجهيز المعتاد (دقيقة):</span><Input dir="ltr" inputMode="numeric" style={{ maxWidth: 90 }} aria-label="زمن التجهيز بالدقائق" value={mins} onChange={e => setMins(e.target.value.replace(/\D/g, ''))} /><button className="btn sm secondary" disabled={busy}>حفظ</button></form></div>;
}
