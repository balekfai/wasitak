import React, { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';
import { RouterProvider, MeProvider, ToastProvider, CartProvider, useRoute, useMe, homeFor, match, Loading, Link } from './common';
import { BuyerLayout, Home, Shop, ProductPage, CartPage, Checkout, Orders, OrderDetail, Account, AuthPage } from './buyer';
import { MerchantApp } from './merchant';
import { AdminApp } from './admin';
import { AgentApp } from './agent';
import { PushBridge } from './push';
import { MyComplaints } from './support';

// فتح التطبيق من الأيقونة: الرابط يكون «/?source=pwa» أو «/account» (آيفون يحفظ الصفحة التي كنت فيها وقت الإضافة).
// نعيد المستخدم إلى آخر صفحة كان فيها إن كانت تناسب حسابه، وإلا إلى لوحته (تاجر/مندوب/إدارة). مرة واحدة فقط عند التحميل الأول.
function LaunchRestore() {
  const { path, search, go } = useRoute(); const { me } = useMe(); const done = useRef(false);
  useEffect(() => {
    if (!me) return; const first = !done.current; done.current = true; const u = me.user; if (!u) return;
    const home = homeFor(u);
    if (first) {
      const launch = path === '/account' || (path === '/' && search.get('source') === 'pwa');
      const nav = (performance.getEntriesByType('navigation')[0] as any)?.type;
      if (launch && nav === 'navigate') {
        let last = ''; try { last = localStorage.getItem('ws_last') || ''; } catch {}
        const area = ['/admin', '/merchant', '/agent'].find(a => last.startsWith(a));
        if (last && (area ? home.startsWith(area) : home === '/')) { go(last, true); return; }
        if (home !== '/') { go(home, true); return; }
      }
    }
    if (path === '/account' && home !== '/') go(home, true);   // التاجر/المندوب/الإدارة: لا شيء لهم في «حسابي»
  }, [me, path]);
  return null;
}

function App() {
  const { path, go } = useRoute(); const { me } = useMe(); const u = me?.user;
  // توجيه تلقائي حسب نوع الحساب: الموظف/التاجر/المندوب لا يتصفحون واجهة المشتري من الجذر
  useEffect(() => { if (u && path === '/login') go(homeFor(u), true); }, [u, path]);
  if (!me) return <div className="wrap" style={{ paddingTop: 40 }}><Loading /></div>;
  const lr = <LaunchRestore />;
  if (path.startsWith('/admin')) return <>{lr}<PushBridge /><AdminApp /></>;
  if (path.startsWith('/merchant')) return <>{lr}<PushBridge /><MerchantApp /></>;
  if (path.startsWith('/agent')) return <>{lr}<PushBridge /><AgentApp /></>;
  let m: any, page: React.ReactNode;
  if (path === '/') page = <Home />;
  else if (path === '/shop') page = <Shop />;
  else if ((m = match('/product/:id', path))) page = <ProductPage id={m.id} key={m.id} />;
  else if (path === '/cart') page = <CartPage />;
  else if (path === '/checkout') page = <Checkout />;
  else if (path === '/orders') page = <Orders />;
  else if ((m = match('/orders/:id', path))) page = <OrderDetail id={m.id} />;
  else if (path === '/account') page = <Account />;
  else if (path === '/complaints') page = <MyComplaints />;
  else if (path === '/login') page = <AuthPage initial="login" key="l" />;
  else if (path === '/register') page = <AuthPage initial="register" key="r" />;
  else page = <div className="card empty"><h2>الصفحة غير موجودة</h2><Link href="/" className="btn">العودة للرئيسية</Link></div>;
  return <>{lr}<PushBridge /><BuyerLayout>{page}</BuyerLayout></>;
}

createRoot(document.getElementById('root')!).render(
  <RouterProvider><ToastProvider><MeProvider><CartProvider><App /></CartProvider></MeProvider></ToastProvider></RouterProvider>);

// PWA: تسجيل عامل الخدمة (تثبيت التطبيق على الهاتف)
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('/sw.js').catch(() => {});
