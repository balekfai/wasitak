import React, { useEffect, useRef, useState } from 'react';
import { api, useFetch, useMe, useRoute, useToast, dt } from './common';
import { Icon } from './icons';
import { playWasitakSound } from './push';

// جرس الإشعارات: يفحص الخادم كل 15 ثانية، ويُظهر تنبيهاً فور وصول إشعار جديد
export function NotificationBell() {
  const { me } = useMe(); const { go } = useRoute(); const toast = useToast();
  const r = useFetch<any>(me?.user ? '/notifications' : null); const [open, setOpen] = useState(false);
  const seen = useRef<number | null>(null); const box = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!me?.user) return; const h = setInterval(r.reload, 15000); return () => clearInterval(h); }, [me?.user?.id]);
  useEffect(() => {
    const items: any[] = r.data?.items || []; if (!r.data) return;
    const top = items.length ? Number(items[0].id) : 0;
    if (seen.current !== null && top > seen.current) { const n = items[0]; try { navigator.vibrate?.(200); } catch {} playWasitakSound(Number(n.id)); toast(n.title + (n.body ? ' — ' + n.body : ''), 'ok'); }
    seen.current = Math.max(seen.current ?? 0, top);
  }, [r.data]);
  useEffect(() => { if (!open) return; const f = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); }; addEventListener('mousedown', f); return () => removeEventListener('mousedown', f); }, [open]);
  if (!me?.user) return null;
  const role = me.user.role; const unread = r.data?.unread || 0;
  const target = () => me.user!.is_staff ? '/admin/orders' : role === 'merchant' ? '/merchant/orders' : role === 'delivery_agent' ? '/agent' : '/orders';
  const click = async (n: any) => { if (!n.read_at) await api('/notifications/read', { body: { ids: [Number(n.id)] } }).catch(() => {}); r.reload(); setOpen(false); if (n.entity === 'payment_proof') go('/admin/payments'); else if (n.entity === 'complaint') go(me.user!.is_staff ? '/admin/complaints' : '/complaints'); else if (n.entity === 'order') go(role === 'buyer' && n.entity_id ? '/orders/' + n.entity_id : target()); };
  return <div className="bell" ref={box}>
    <button type="button" className="bellbtn" aria-label={`الإشعارات${unread ? ` (${unread} غير مقروء)` : ''}`} aria-expanded={open} onClick={() => setOpen(o => !o)}>
      <Icon name="bell" size={22} />{unread > 0 && <span className="cartbadge">{unread > 9 ? '9+' : unread}</span>}</button>
    {open && <div className="bellpanel" role="dialog" aria-label="الإشعارات">
      <div className="row between" style={{ padding: '10px 12px', borderBottom: '1px solid var(--line)' }}><b>الإشعارات</b>
        {unread > 0 && <button type="button" className="btn ghost sm" onClick={async () => { await api('/notifications/read', { body: {} }); r.reload(); }}>تحديد الكل كمقروء</button>}</div>
      {r.data?.items.length ? <div className="belllist">{r.data.items.map((n: any) => <button type="button" key={n.id} className={'bellitem' + (n.read_at ? '' : ' unread')} onClick={() => click(n)}>
        <b>{n.title}</b>{n.body && <span className="small">{n.body}</span>}<span className="muted small">{dt(n.created_at)}</span></button>)}</div>
        : <div className="empty" style={{ border: 0 }}>لا توجد إشعارات بعد.</div>}
    </div>}
  </div>;
}
