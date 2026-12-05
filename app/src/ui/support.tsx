import React, { useState } from 'react';
import { api, useFetch, useAction, Async, Field, Modal, Status, dt, useMe, Link } from './common';
import { Icon } from './icons';

export const COMPLAINT_STATUS: Record<string, [string, string]> = { open: ['جديدة', 'warn'], in_progress: ['قيد المعالجة', ''], resolved: ['تم حلها', 'ok'], rejected: ['مرفوضة', 'bad'] };

// نافذة رفع الشكوى (من صفحة الطلب أو من «شكاواي»)
export function ComplaintModal({ orderId, orderNo, onClose, onDone }: { orderId?: string; orderNo?: string; onClose: () => void; onDone?: () => void }) {
  const { run, busy } = useAction(); const [subject, setSubject] = useState(''); const [details, setDetails] = useState('');
  const send = async (e: React.FormEvent) => { e.preventDefault(); const ok = await run(() => api('/complaints', { body: { order_id: orderId || null, subject, details } }), 'وصلت شكواك وسنرد عليك قريباً'); if (ok) { onDone?.(); onClose(); } };
  return <Modal title="رفع شكوى" onClose={onClose}>
    <form className="stack" onSubmit={send}>
      {orderNo && <div className="small muted">على الطلب <b className="num">{orderNo}</b></div>}
      <Field label="عنوان الشكوى"><input className="input" required minLength={3} maxLength={120} value={subject} onChange={e => setSubject(e.target.value)} placeholder="مثال: المنتج وصل ناقصاً / تأخر المندوب" /></Field>
      <Field label="التفاصيل" hint="اشرح ما حدث بوضوح ليسهل علينا حلّه"><textarea className="input" required minLength={10} maxLength={2000} rows={5} value={details} onChange={e => setDetails(e.target.value)} /></Field>
      <button className="btn block" disabled={busy}><Icon name="send" size={16} /> إرسال الشكوى</button>
    </form></Modal>;
}

// صفحة «شكاواي» للمشتري
export function MyComplaints() {
  const { me } = useMe(); const r = useFetch<any>(me?.user ? '/complaints' : null); const [open, setOpen] = useState(false);
  if (me && !me.user) return <div className="alert warn">سجّل دخولك لعرض شكاواك. <Link href="/login?next=/complaints">تسجيل الدخول</Link></div>;
  return <div className="stack"><div className="row between"><h1 style={{ margin: 0 }}>شكاواي</h1><button className="btn" onClick={() => setOpen(true)}><Icon name="plus" size={16} /> شكوى جديدة</button></div>
    <Async r={r}>{d => d.complaints.length ? <div className="stack">{d.complaints.map((c: any) => <div key={c.id} className="card stack">
      <div className="row between"><b>{c.subject}</b><Status map={COMPLAINT_STATUS} v={c.status} /></div>
      <div className="small">{c.details}</div>
      <div className="muted small">{dt(c.created_at)}{c.order_number && <> · طلب <span className="num">{c.order_number}</span></>}</div>
      {c.resolution && <div className="alert ok"><b>رد وسيطك:</b> {c.resolution}</div>}</div>)}</div> : <div className="card empty">لا توجد شكاوى. نتمنى أن تبقى كذلك 🙂</div>}</Async>
    {open && <ComplaintModal onClose={() => setOpen(false)} onDone={r.reload} />}</div>;
}

// لوحة الإدارة: معالجة الشكاوى
export function AdminComplaints() {
  const [st, setSt] = useState(''); const r = useFetch<any>('/admin/complaints' + (st ? '?status=' + st : '')); const [sel, setSel] = useState<any>(null);
  return <><h1>الشكاوى</h1><div className="chips"><button className={'chip' + (!st ? ' on' : '')} onClick={() => setSt('')}>الكل</button>{Object.entries(COMPLAINT_STATUS).map(([k, v]) => <button key={k} className={'chip' + (st === k ? ' on' : '')} onClick={() => setSt(k)}>{v[0]}</button>)}</div>
    <Async r={r}>{d => d.complaints.length ? <div className="tablewrap"><table className="t"><thead><tr><th>الشكوى</th><th>العميل</th><th>الطلب / التاجر</th><th>الحالة</th><th></th></tr></thead><tbody>{d.complaints.map((c: any) => <tr key={c.id}>
      <td><b>{c.subject}</b><div className="muted small">{dt(c.created_at)}</div></td><td>{c.customer_name}<div className="num small muted" dir="ltr">{c.customer_phone}</div></td>
      <td>{c.order_number ? <span className="num">{c.order_number}</span> : '—'}{c.shop_name && <div className="muted small">{c.shop_name}</div>}</td><td><Status map={COMPLAINT_STATUS} v={c.status} /></td>
      <td><button className="btn sm secondary" onClick={() => setSel(c)}>{['resolved', 'rejected'].includes(c.status) ? 'عرض' : 'معالجة'}</button></td></tr>)}</tbody></table></div> : <div className="card empty">لا توجد شكاوى.</div>}</Async>
    {sel && <ComplaintAdminModal c={sel} onClose={() => { setSel(null); r.reload(); }} />}</>;
}

function ComplaintAdminModal({ c, onClose }: { c: any; onClose: () => void }) {
  const { run, busy } = useAction(); const [text, setText] = useState(c.resolution || ''); const closed = ['resolved', 'rejected'].includes(c.status);
  const act = async (status: string) => { const ok = await run(() => api('/admin/complaints/' + c.id, { method: 'PATCH', body: { status, resolution: text || undefined } }), 'تم الحفظ وأُشعر العميل'); if (ok) onClose(); };
  return <Modal title="معالجة الشكوى" onClose={onClose}><div className="stack">
    <div className="row between"><b>{c.subject}</b><Status map={COMPLAINT_STATUS} v={c.status} /></div>
    <div className="card flat">{c.details}</div>
    <div className="small muted">{c.customer_name} · <span className="num" dir="ltr">{c.customer_phone}</span>{c.order_number && <> · طلب <span className="num">{c.order_number}</span></>}{c.shop_name && <> · {c.shop_name}</>}</div>
    {closed ? <div className="alert ok"><b>القرار{c.handled_by_name ? ` (${c.handled_by_name})` : ''}:</b> {c.resolution}</div> : <>
      <Field label="الرد/القرار للعميل (مطلوب عند الإغلاق)"><textarea className="input" rows={4} maxLength={2000} value={text} onChange={e => setText(e.target.value)} /></Field>
      <div className="row">{c.status === 'open' && <button className="btn secondary" disabled={busy} onClick={() => act('in_progress')}>بدء المعالجة</button>}
        <button className="btn" disabled={busy || text.trim().length < 3} onClick={() => act('resolved')}>تم الحل</button>
        <button className="btn danger" disabled={busy || text.trim().length < 3} onClick={() => act('rejected')}>رفض الشكوى</button></div></>}
  </div></Modal>;
}
