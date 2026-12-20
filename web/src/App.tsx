import { lazy, Suspense, useEffect, useLayoutEffect, useRef } from 'react';
import { Link, NavLink, Route, Routes, useLocation } from 'react-router';
import { logo } from './components/BrandPhoto';
import { Loading } from './components/Feedback';
import LandingPage from './features/landing/LandingPage';

const PassportPage = lazy(() => import('./features/passport/PassportPage'));
const StaffRoutes = lazy(() => import('./features/staff/StaffRoutes'));
const LoginPage = lazy(() => import('./features/staff/LoginPage'));
const DashboardPage = lazy(() => import('./features/staff/DashboardPage'));
const ProducerPage = lazy(() => import('./features/producer/ProducerPage'));
const RadarPage = lazy(() => import('./features/radar/RadarPage'));

function NotFound() {
  return <section className="narrow inner-page">
    <div className="card empty"><h1 className="display section-title">الصفحة غير موجودة</h1>
      <Link to="/" className="button secondary">العودة للرئيسية</Link>
    </div>
  </section>;
}

export default function App() {
  const { pathname, hash, key } = useLocation();
  const main = useRef<HTMLElement>(null);
  const firstRoute = useRef(true);
  const staff = pathname === '/dashboard' || pathname === '/login' || pathname === '/producer' || pathname === '/radar';
  const passport = pathname.startsWith('/p/');

  useLayoutEffect(() => {
    if (hash === '#sample' || hash === '#honey-passport' || hash === '#hero-heading') {
      const target = document.getElementById(hash.slice(1));
      target?.scrollIntoView();
      target?.focus({ preventScroll: true });
    } else if (hash !== '#main' && !firstRoute.current) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      main.current?.focus({ preventScroll: true });
    }
    firstRoute.current = false;
  }, [hash, key]);

  useEffect(() => {
    const title = pathname === '/login' ? 'تسجيل الدخول' : pathname === '/dashboard' ? 'لوحة التحكم' :
      pathname === '/producer' ? 'بوابة المنتج' : pathname === '/radar' ? 'رادار التحقق' : 'جواز العسل';
    document.title = `${title} | نبع الصفا`;
  }, [pathname]);

  return <>
    <a className="skip" href="#main">انتقل إلى المحتوى</a>
    <header className="masthead"><div className="shell mast-inner">
      <Link className="brand" to="/" aria-label="نبع الصفا، الصفحة الرئيسية">
        <img src={logo} alt="" width={741} height={733} />
        <div><span className="brand-title">نبع الصفا</span><span className="brand-sub">للعسل الطبيعي</span></div>
      </Link>
      <nav className="nav" aria-label="التنقّل الرئيسي">
        <NavLink to="/" end>الرئيسية</NavLink>
        <Link to={passport ? pathname : '/#honey-passport'} aria-current={passport ? 'page' : undefined}>جواز العسل</Link>
        <Link to="/dashboard" aria-current={staff ? 'page' : undefined}>لوحة التحكم</Link>
      </nav>
      <div className="mast-actions"><Link className="button secondary" to="/#sample">اطلب عيّنة</Link></div>
    </div></header>
    <main id="main" ref={main} tabIndex={-1}>
      <Suspense fallback={<div className="narrow inner-page"><Loading /></div>}>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/p/:code" element={<PassportPage />} />
          <Route element={<StaffRoutes />}>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/dashboard" element={<DashboardPage />} />
            <Route path="/producer" element={<ProducerPage />} />
            <Route path="/radar" element={<RadarPage />} />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </main>
    <footer className="page-foot"><div className="shell foot-inner">
      <p className="small">نبع الصفا للعسل الطبيعي</p>
      <div className="foot-links"><Link to="/#honey-passport">جواز العسل</Link><Link to="/producer">بوابة المنتج</Link><Link to="/login">دخول الفريق</Link></div>
    </div></footer>
  </>;
}
