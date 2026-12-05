import React, { useState } from 'react';
import { api, useFetch, useAction, Async, Field, Modal, Status, dt, money, useMe, uploadImage } from './common';
import { Icon } from './icons';

const PROOF_STATUS: Record<string, [string, string]> = { submitted: ['قيد المراجعة', 'warn'], confirmed: ['مؤكَّد', 'ok'], rejected: ['مرفوض', 'bad'] };

// بطاقة الدفع في صفحة الطلب للمشتري
export function PaymentPanel({ orderId }: { orderId: string }) {
  const r = useFetch<any>('/orders/' + orderId + '/payment'); const { me } = useMe(); const { run, busy } = useAction();
  const [f, setF] = useState({ sender_name: me?.user?.full_name || '', sender_phone: '', reference: '' }); const [file, setFile] = useState<File | null>(null);
  const copy = (t: string) => { try { navigator.clipboard?.writeText(t); } catch {} };
  return <Async r={r}>{d => {
    if (d.method === 'cod') return <div className="muted small">الدفع: عند الاستلام</div>;
    const paid = d.status === 'collected', pending = d.proofs.find((p: any) => p.status === 'submitted'), last = d.proofs[0];
    const send = async (e: React.FormEvent) => { e.preventDefault();
      const ok = await run(async () => { const receipt_url = file ? await uploadImage(file, '/uploads/receipt') : ''; return api(`/orders/${orderId}/payment-proof`, { body: { ...f, receipt_url } }); }, 'وصل إثباتك وسنؤكد الدفع قريباً');
      if (ok) { setFile(null); setF(x => ({ ...x, reference: '' })); r.reload(); } };
    return <div className="card stack"><div className="row between"><h3 className="row" style={{ gap: 6, margin: 0 }}><Icon name="wallet" /> الدفع عبر {d.method_name}</h3>
        <span className={'badge ' + (paid ? 'ok' : pending ? 'warn' : 'bad')}>{paid ? 'تم الدفع' : pending ? 'قيد المراجعة' : 'بانتظار الدفع'}</span></div>
      {paid ? <div className="alert ok"><Icon name="check-circle" /> تم تأكيد دفعك، وسيبدأ تجهيز طلبك.</div> : <>
        <div className="alert">حوّل مبلغ <b className="num">{money(d.amount, d.currency)}</b> ثم أرسل إثبات التحويل ليُؤكَّد دفعك ويبدأ تجهيز طلبك.</div>
        {d.accounts.length ? d.accounts.map((a: any, i: number) => <div key={i} className="card flat stack"><div className="row between"><span className="muted small">اسم الحساب</span><b>{a.account_name}</b></div>
          <div className="row between"><span className="muted small">رقم الحساب/المحفظة</span><span className="row" style={{ gap: 6 }}><b className="num" dir="ltr">{a.account_number}</b><button type="button" className="btn ghost sm" onClick={() => copy(a.account_number)} aria-label="نسخ الرقم">نسخ</button></span></div>
          {a.instructions && <div className="small">{a.instructions}</div>}</div>) : <div className="alert warn">حساب الاستلام غير متاح حالياً، تواصل مع الدعم.</div>}
        {last?.status === 'rejected' && <div className="alert bad"><b>رُفض آخر إثبات:</b> {last.reject_reason}</div>}
        {pending ? <div className="alert warn">إثباتك (رقم العملية <b className="num">{pending.reference}</b>) قيد المراجعة.</div> : d.can_submit && <form className="stack" onSubmit={send}>
          <Field label="اسم المحوِّل"><input className="input" required minLength={2} maxLength={80} value={f.sender_name} onChange={e => setF({ ...f, sender_name: e.target.value })} /></Field>
          <Field label="رقم هاتف المحوِّل (اختياري)"><input className="input" dir="ltr" inputMode="tel" value={f.sender_phone} onChange={e => setF({ ...f, sender_phone: e.target.value })} /></Field>
          <Field label="رقم العملية / المرجع" hint="تجده في رسالة التحويل أو سجل المحفظة"><input className="input" dir="ltr" required minLength={4} maxLength={40} value={f.reference} onChange={e => setF({ ...f, reference: e.target.value })} /></Field>
          <Field label="صورة الإيصال (اختياري)"><input type="file" accept="image/*" onChange={e => setFile(e.target.files?.[0] || null)} /></Field>
          <button className="btn block" disabled={busy}><Icon name="send" size={16} /> إرسال إثبات الدفع</button></form>}</>}
    </div>; }}</Async>;
}

// لوحة الإدارة: المدفوعات الإلكترونية (مراجعة الإثباتات + حسابات الاستلام)
export function AdminPayments() {
  const [tab, setTab] = useState<'proofs' | 'accounts'>('proofs');
  return <><h1>المدفوعات الإلكترونية</h1><div className="chips"><button className={'chip' + (tab === 'proofs' ? ' on' : '')} onClick={() => setTab('proofs')}>إثباتات الدفع</button><button className={'chip' + (tab === 'accounts' ? ' on' : '')} onClick={() => setTab('accounts')}>حسابات الاستلام والطرق</button></div>
    {tab === 'proofs' ? <Proofs /> : <Accounts />}</>;
}

function Proofs() {
  const [st, setSt] = useState('submitted'); const r = useFetch<any>('/admin/payment-proofs?status=' + st); const { run, busy } = useAction(); const [img, setImg] = useState('');
  const confirm = (id: string) => window.confirm('أؤكد أنني استلمت المبلغ فعلياً في حساب وسيطك؟') && run(() => api(`/admin/payment-proofs/${id}/confirm`, { body: {} }), 'تم تأكيد الدفع').then(r.reload);
  const reject = (id: string) => { const reason = prompt('سبب الرفض (يصل للعميل):'); if (reason) run(() => api(`/admin/payment-proofs/${id}/reject`, { body: { reason } }), 'تم الرفض').then(r.reload); };
  return <><div className="chips" style={{ marginTop: 8 }}>{[['submitted', 'بانتظار المراجعة'], ['confirmed', 'المؤكّدة'], ['rejected', 'المرفوضة'], ['all', 'الكل']].map(([k, v]) => <button key={k} className={'chip' + (st === k ? ' on' : '')} onClick={() => setSt(k)}>{v}</button>)}</div>
    <Async r={r}>{d => d.proofs.length ? <div className="tablewrap"><table className="t"><thead><tr><th>الطلب</th><th>المبلغ</th><th>الطريقة</th><th>المحوِّل / المرجع</th><th>الإيصال</th><th>الحالة</th><th></th></tr></thead><tbody>{d.proofs.map((p: any) => <tr key={p.id}>
      <td><b className="num">{p.order_number}</b><div className="muted small">{p.buyer_name} · <span dir="ltr">{p.buyer_phone}</span></div><div className="muted small">{dt(p.submitted_at)}</div></td>
      <td className="num"><b>{money(p.amount, p.currency)}</b></td><td>{p.method_name}</td>
      <td>{p.sender_name}{p.sender_phone && <div className="muted small num" dir="ltr">{p.sender_phone}</div>}<div className="num bold" dir="ltr">{p.reference}</div></td>
      <td>{p.receipt_url ? <button className="btn ghost sm" onClick={() => setImg(p.receipt_url)}>عرض</button> : '—'}</td>
      <td><Status map={PROOF_STATUS} v={p.status} />{p.reject_reason && <div className="muted small">{p.reject_reason}</div>}</td>
      <td>{p.status === 'submitted' && <div className="row"><button className="btn sm" disabled={busy} onClick={() => confirm(p.id)}>تأكيد</button><button className="btn sm danger" disabled={busy} onClick={() => reject(p.id)}>رفض</button></div>}</td></tr>)}</tbody></table></div> : <div className="card empty">لا إثباتات.</div>}</Async>
    {img && <Modal title="إيصال التحويل" onClose={() => setImg('')}><img src={img} alt="إيصال التحويل" style={{ maxWidth: '100%', borderRadius: 8 }} /></Modal>}</>;
}

function Accounts() {
  const r = useFetch<any>('/admin/payment-accounts'); const { run, busy } = useAction();
  const [f, setF] = useState({ method: '', account_name: '', account_number: '', instructions: '' });
  const add = async (e: React.FormEvent) => { e.preventDefault(); const ok = await run(() => api('/admin/payment-accounts', { body: f }), 'تمت إضافة الحساب'); if (ok) { setF({ ...f, account_name: '', account_number: '', instructions: '' }); r.reload(); } };
  return <Async r={r}>{d => <div className="stack" style={{ marginTop: 8 }}>
    <div className="alert">أضف حساب/محفظة وسيطك لكل طريقة، ثم فعّل الطريقة ليراها العملاء عند الدفع. المبالغ تصل لحسابك وتحوّلها أنت للتجار لاحقاً.</div>
    {d.methods.map((m: any) => { const accs = d.accounts.filter((a: any) => a.method === m.code); return <div key={m.code} className="card stack">
      <div className="row between"><b>{m.name_ar}</b><div className="row"><span className={'badge ' + (m.is_enabled ? 'ok' : '')}>{m.is_enabled ? 'مفعّلة للعملاء' : 'غير مفعّلة'}</span>
        <button className="btn sm secondary" disabled={busy} onClick={() => run(() => api(`/admin/payment-methods/${m.code}/enable`, { body: { enabled: !m.is_enabled } }), m.is_enabled ? 'تم التعطيل' : 'تم التفعيل').then(r.reload)}>{m.is_enabled ? 'تعطيل' : 'تفعيل'}</button></div></div>
      {accs.length ? accs.map((a: any) => <div key={a.id} className="card flat row between"><div><b>{a.account_name}</b> · <span className="num" dir="ltr">{a.account_number}</span>{a.instructions && <div className="muted small">{a.instructions}</div>}</div>
        <button className="btn sm ghost" disabled={busy} onClick={() => run(() => api(`/admin/payment-accounts/${a.id}`, { method: 'PATCH', body: { is_active: !a.is_active } }), 'تم').then(r.reload)}>{a.is_active ? 'إيقاف' : 'تفعيل الحساب'}</button></div>) : <div className="muted small">لا حسابات لهذه الطريقة بعد.</div>}</div>; })}
    <form className="card stack" onSubmit={add}><h3 style={{ margin: 0 }}>إضافة حساب استلام</h3>
      <Field label="الطريقة"><select className="input" required value={f.method} onChange={e => setF({ ...f, method: e.target.value })}><option value="">اختر…</option>{d.methods.map((m: any) => <option key={m.code} value={m.code}>{m.name_ar}</option>)}</select></Field>
      <Field label="اسم الحساب (باسم من؟)"><input className="input" required minLength={2} value={f.account_name} onChange={e => setF({ ...f, account_name: e.target.value })} /></Field>
      <Field label="رقم الحساب / المحفظة"><input className="input" dir="ltr" required minLength={3} value={f.account_number} onChange={e => setF({ ...f, account_number: e.target.value })} /></Field>
      <Field label="تعليمات للعميل (اختياري)"><input className="input" maxLength={500} value={f.instructions} onChange={e => setF({ ...f, instructions: e.target.value })} placeholder="مثال: اكتب رقم الطلب في ملاحظة التحويل" /></Field>
      <button className="btn" disabled={busy}><Icon name="plus" size={16} /> إضافة</button></form></div>}</Async>;
}
