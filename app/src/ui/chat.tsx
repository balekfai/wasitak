import React, { useEffect, useRef, useState } from 'react';
import { api, useAction, dt } from './common';
import { Icon } from './icons';
import { playWasitakSound } from './push';

// محادثة الطلب بين العميل والمندوب: فحص كل 4 ثوانٍ أثناء فتحها فقط (لا يعمل في تبويب مخفي)
export function ChatBox({ orderId, who }: { orderId: string; who: 'buyer' | 'agent' }) {
  const [d, setD] = useState<{ available: boolean; can_send: boolean; other_name: string | null } | null>(null);
  const [msgs, setMsgs] = useState<any[]>([]); const [text, setText] = useState(''); const { run, busy } = useAction();
  const last = useRef(0); const list = useRef<HTMLDivElement>(null); const first = useRef(true);
  const load = async () => {
    try {
      const r = await api(`/chat/order/${orderId}?after=${last.current}`);
      setD({ available: r.available, can_send: r.can_send, other_name: r.other_name });
      if (r.messages.length) {
        last.current = Math.max(last.current, ...r.messages.map((m: any) => m.id));
        setMsgs(x => [...x, ...r.messages.filter((m: any) => !x.some(y => y.id === m.id))]);
        const fresh = r.messages.filter((m: any) => !m.mine); if (!first.current && fresh.length) { try { navigator.vibrate?.(120); } catch {} playWasitakSound(1e9 + fresh[fresh.length - 1].id); }
      }
      first.current = false;
    } catch {}
  };
  useEffect(() => {
    load(); const h = setInterval(() => { if (!document.hidden) load(); }, 4000); return () => clearInterval(h);
  }, [orderId]);
  useEffect(() => { const el = list.current; if (el) el.scrollTop = el.scrollHeight; }, [msgs.length]);
  const send = async () => {
    const body = text.trim(); if (!body || busy) return;
    const ok = await run(() => api(`/chat/order/${orderId}`, { body: { body } }));
    if (ok) { setText(''); load(); }
  };
  if (!d) return <div className="muted small">جارٍ تحميل المحادثة…</div>;
  if (!d.available) return <div className="alert">ستتمكن من مراسلة المندوب فور إسناد طلبك له.</div>;
  return <div className="chat" aria-label="مراسلة الطلب">
    <div className="chatlist" ref={list}>{msgs.length ? msgs.map(m => <div key={m.id} className={'msg' + (m.mine ? ' mine' : '')}><div>{m.body}</div><span className="muted small">{dt(m.created_at)}</span></div>)
      : <div className="muted small" style={{ margin: 'auto' }}>{who === 'buyer' ? `ابدأ المحادثة مع ${d.other_name || 'المندوب'} (مثلاً: وصف مكانك أو أقرب معلم).` : `ابدأ المحادثة مع ${d.other_name || 'العميل'}.`}</div>}</div>
    {d.can_send ? <form className="row" style={{ flexWrap: 'nowrap' }} onSubmit={e => { e.preventDefault(); send(); }}>
      <input className="input grow" value={text} maxLength={1000} onChange={e => setText(e.target.value)} placeholder="اكتب رسالتك…" aria-label="نص الرسالة" />
      <button className="btn" disabled={busy || !text.trim()} aria-label="إرسال"><Icon name="send" size={16} /> إرسال</button></form>
      : <div className="small muted">انتهى التوصيل؛ المحادثة للقراءة فقط.</div>}
  </div>;
}
