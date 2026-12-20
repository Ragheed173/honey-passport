import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import RadarPage from './features/radar/RadarPage';
import { StaffSession } from './features/staff/session';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/site.css';
import './styles/app.css';

/** Stand-alone, backend-free build of the radar in its labelled demo mode, for sharing as a static page. */
createRoot(document.getElementById('root')!).render(
  <MemoryRouter initialEntries={['/radar?demo=1']}>
    <header className="masthead"><div className="shell mast-inner">
      <div className="brand">
        <img src="./brand/naba-al-safa-original.png" alt="" width={741} height={733} />
        <div><span className="brand-title">نبع الصفا</span><span className="brand-sub">جواز العسل · عرض تجريبي</span></div>
      </div>
    </div></header>
    <main id="main"><StaffSession><RadarPage /></StaffSession></main>
  </MemoryRouter>,
);
