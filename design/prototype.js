const main = document.querySelector('#main');
const dialog = document.querySelector('#dialog');
const logo = 'assets/naba-al-safa-original.png';
const count = new Intl.NumberFormat('ar-QA-u-nu-arab');
const percent = new Intl.NumberFormat('ar-QA-u-nu-arab', { style: 'percent', maximumFractionDigits: 1 });
const movements = matchMedia('(prefers-reduced-motion: reduce)');
let staffPreview = false;
let activePage;
let photoObserver;

const icons = {
  qr: '<path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5"/><rect x="8" y="8" width="3" height="3" rx=".3"/><path d="M15 8h2v2m-9 5v2h2m4-3h3v3"/>',
  mountain: '<path d="m2.5 18 6.4-11 3.4 5.8 2.8-4.6 6.4 9.8H2.5Z"/><path d="m7 10.4 2 1.1 1.8-.8"/>',
  document: '<path d="M6 2.7h8l4 4v14.6H6zM14 2.7v4h4M9 12h6m-6 4h6"/>',
  drop: '<path d="M12 2.7c2.7 4.1 6.5 7.9 6.5 12a6.5 6.5 0 0 1-13 0c0-4.1 3.8-7.9 6.5-12Z"/><path d="M9 15a3 3 0 0 0 3 3"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/>',
  caution: '<path d="M10.6 4.2 3.1 18a1.4 1.4 0 0 0 1.2 2h15.4a1.4 1.4 0 0 0 1.2-2L13.4 4.2a1.6 1.6 0 0 0-2.8 0Z"/><path d="M12 9v4.2m0 3.3h.01"/>',
  unknown: '<circle cx="12" cy="12" r="9"/><path d="M9.4 9.1c.2-3 5.5-3 5.5.1 0 1.5-2.9 2-2.9 3.7m0 3.7h.01"/>',
  people: '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2m1-15a3 3 0 0 1 0 6m2 3a4 4 0 0 1 3 4v2"/>',
  chart: '<path d="M4 4v16h16M8 15l3-4 3 2 4-6"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
};

function icon(name) {
  return `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">${icons[name]}</svg>`;
}

const variants = {
  origin: { label: 'المنشأ الفلسطيني', title: 'عسل سدر فلسطيني', accent: 'من نبع الصفا', body: 'تعرّف على عسل السدر من فلسطين. كل عبوة تحمل رمزاً يوصلك إلى منشئها وتفاصيل دفعتها.' },
  lab_report: { label: 'شفافية الفحص', title: 'تعرّف على دفعة العسل', accent: 'واطّلع على تقريرها', body: 'افتح جواز العبوة لتجد بيانات الدفعة وتقرير الفحص الذي يرفعه المنتج عند توفره.' },
  tasting: { label: 'تجربة الطعم', title: 'تذوّق عسل السدر', accent: 'من نبع الصفا', body: 'جرّب عسل السدر الفلسطيني مع عيّنة، واستكشف منشأه ومعلومات دفعته في جواز العبوة.' },
};

const statuses = {
  registered: { icon: 'check', title: 'الرمز مسجّل', description: 'يرتبط رمز العبوة بالدفعة المعروضة أدناه.' },
  previously_scanned: { icon: 'caution', title: 'سبق مسح هذا الرمز', description: 'قد يكون شخصٌ ما قد مسح العبوة نفسها من قبل. راجع رقم الدفعة على العبوة، وتواصل مع البائع إذا لاحظت اختلافاً.' },
  unknown: { icon: 'unknown', title: 'الرمز غير معروف', description: 'ما في دفعة منشورة مرتبطة بهذا الرمز. أعد مسح الرمز على العبوة أو تواصل مع البائع.' },
};

const scenes = [
  ['صفحة الهبوط', [
    ['المنشأ الفلسطيني', '#landing?variant=origin'], ['شفافية الفحص', '#landing?variant=lab_report'],
    ['تجربة الطعم', '#landing?variant=tasting'], ['طلب عيّنة ناجح', '#landing?section=sample&state=success'],
    ['تعذّر إرسال الطلب', '#landing?section=sample&state=error'],
  ]],
  ['جواز العسل', [
    ['رمز مسجّل', '#passport?status=registered'], ['رمز سبق مسحه', '#passport?status=previously_scanned'],
    ['رمز غير معروف', '#passport?status=unknown'], ['تقرير غير متاح', '#passport?state=no-report'],
    ['تحميل الجواز', '#passport?state=loading'], ['تعذّر عرض الجواز', '#passport?state=error'],
  ]],
  ['لوحة التحكم', [
    ['بيانات تجريبية', '#dashboard'], ['حجم زيارات محدود', '#dashboard?state=low'],
    ['لا توجد بيانات', '#dashboard?state=empty'], ['تحميل المؤشرات', '#dashboard?state=loading'],
    ['تعذّر عرض المؤشرات', '#dashboard?state=error'],
  ]],
  ['دخول الفريق', [['شاشة تسجيل الدخول', '#login'], ['خطأ تسجيل الدخول', '#login?state=error']]],
];

function readPage() {
  const [path, search] = location.hash.slice(1).split('?');
  const params = new URLSearchParams(search);
  const route = ['landing', 'passport', 'dashboard', 'login'].includes(path) ? path : 'landing';
  return {
    route,
    variant: Object.hasOwn(variants, params.get('variant')) ? params.get('variant') : 'origin',
    scan: Object.hasOwn(statuses, params.get('status')) ? params.get('status') : 'registered',
    state: params.get('state'),
    section: params.get('section'),
  };
}

function photo(stem, alt, { hero = false, reveal = false, marked = false, eager = false } = {}) {
  return `<figure class="photo${hero ? ' hero-photo' : ''}"${reveal ? ' data-reveal' : ''}>
    <img src="assets/${stem}-768.webp" srcset="assets/${stem}-768.webp 768w, assets/${stem}-1440.webp 1440w"
      sizes="(max-width: 639px) calc(100vw - 32px), 630px" width="1440" height="1080"
      alt="${alt}"${hero ? ' fetchpriority="high"' : eager ? '' : ' loading="lazy"'} decoding="async">
    ${marked ? `<img class="jar-mark" src="${logo}" alt="" width="741" height="733">` : ''}
    ${hero ? `<svg class="hero-mark" viewBox="0 0 100 100" aria-hidden="true">
      <defs><linearGradient id="gold" x2="1" y2="1" gradientUnits="objectBoundingBox"><stop stop-color="#fff1bd"/><stop offset=".62" stop-color="#ffc778"/><stop offset="1" stop-color="#d58d37"/></linearGradient></defs>
      <path class="drop" fill="url(#gold)" d="M50 28c8 13 14 19 14 28a14 14 0 0 1-28 0c0-9 6-15 14-28Z"/>
      <path class="hex" pathLength="100" fill="none" stroke="url(#gold)" stroke-width="1.25" d="m50 16 29 17v34L50 84 21 67V33Z"/>
    </svg>` : ''}
    <figcaption class="photo-caption">${marked ? 'تصميم عبوة تجريبي' : 'صورة توضيحية'}</figcaption>
  </figure>`;
}

function nav(page) {
  const active = page.route === 'login' ? 'dashboard' : page.route;
  const navLink = (forPage, href, label) =>
    `<a href="${href}"${active === forPage ? ' aria-current="page"' : ''}>${label}</a>`;
  document.querySelector('#header').innerHTML = `<div class="shell mast-inner">
    <a class="brand" href="#landing" aria-label="نبع الصفا، الصفحة الرئيسية">
      <img src="${logo}" width="741" height="733" alt="">
      <div><span class="brand-title">نبع الصفا</span><span class="brand-sub">للعسل الطبيعي</span></div>
    </a>
    <nav class="nav" aria-label="التنقّل الرئيسي">
      ${navLink('landing', '#landing', 'الرئيسية')}
      ${navLink('passport', '#passport', 'جواز العسل')}
      ${navLink('dashboard', staffPreview ? '#dashboard' : '#login', 'لوحة التحكم')}
    </nav>
    <div class="mast-actions"><a class="button secondary" href="#landing?section=sample" data-scroll="sample">اطلب عيّنة</a></div>
  </div>`;
  document.querySelector('#footer').innerHTML = `<div class="shell foot-inner">
    <p class="small">نبع الصفا للعسل الطبيعي <span aria-hidden="true">·</span> نموذج تفاعلي تجريبي</p>
    <div class="foot-links">
      <a href="#passport">جواز العسل</a>
      <a href="#login">دخول الفريق</a>
      <button type="button" class="button text-button" data-dialog="scenes">حالات العرض</button>
    </div>
  </div>`;
}

function sampleForm(state) {
  return `<div>
    <div id="sample-result" aria-live="polite">${state === 'success' ? sampleSuccess() : state === 'error' ? sampleError() : ''}</div>
    <form id="sample-form" class="sample-form"${state === 'success' ? ' hidden' : ''} novalidate>
      <div class="field">
        <label for="sample-name">الاسم الكامل</label>
        <input id="sample-name" name="name" autocomplete="off" maxlength="120" required aria-describedby="name-error"
          placeholder="مثال: زائر تجريبي">
        <div class="error-copy" id="name-error" hidden></div>
      </div>
      <div class="form-grid">
        <div class="field">
          <label for="sample-channel">طريقة التواصل</label>
          <select id="sample-channel" name="channel"><option value="email">البريد الإلكتروني</option><option value="phone">الهاتف</option></select>
        </div>
        <div class="field">
          <label id="contact-label" for="sample-contact">البريد الإلكتروني</label>
          <input id="sample-contact" name="contact" dir="ltr" type="email" inputmode="email" required
            placeholder="name@example.invalid" autocomplete="off" maxlength="254" aria-describedby="contact-error">
          <div class="error-copy" id="contact-error" hidden></div>
        </div>
      </div>
      <button class="button primary" type="submit">اطلب عيّنة</button>
    </form>
  </div>`;
}

function sampleSuccess() {
  return `<div class="message success" tabindex="-1">${icon('check')}<strong>تم إرسال طلب العيّنة التجريبي</strong>يمكنك تجربة صفحة الجواز أو إعادة تعبئة النموذج.</div>
    <button class="button text-button" type="button" data-action="reset-sample" style="color:#ffdb9b">تجربة طلب جديد</button>`;
}

function sampleError() {
  return '<div class="message error" tabindex="-1"><strong>تعذّر إرسال الطلب</strong>بيانات النموذج ما زالت موجودة. حاول الإرسال مرة أخرى.</div>';
}

function renderLanding(page) {
  const variant = variants[page.variant];
  return `<section class="shell hero" aria-labelledby="page-title">
    <div class="hero-copy">
      <p class="eyebrow">نبع الصفا للعسل الطبيعي</p>
      <h1 class="display" id="page-title" tabindex="-1">${variant.title}<span>${variant.accent}</span></h1>
      <p>${variant.body}</p>
      <div class="cta-row">
        <a href="#landing?section=sample" class="button primary" data-scroll="sample">اطلب عيّنة</a>
        <a href="#passport" class="button secondary">${icon('qr')}جرّب جواز العسل</a>
      </div>
    </div>
    ${photo('sidr-jar-mockup', 'تصميم تجريبي لعبوة زجاجية من عسل السدر مع ملصق نبع الصفا', { hero: true, marked: true })}
  </section>
  <div class="shell proofs" aria-label="محتويات جواز العسل">
    ${[
      ['mountain', 'منشأ العسل', 'بلد المنشأ وتفاصيل الدفعة'],
      ['qr', 'رمز لكل عبوة', 'جواز رقمي عند مسح الرمز'],
      ['document', 'بيانات الفحص', 'تقرير الدفعة عند توفره'],
    ].map(([symbol, title, caption]) => `<div class="proof"><span class="icon-tile">${icon(symbol)}</span><div><strong>${title}</strong><span>${caption}</span></div></div>`).join('')}
  </div>
  <section class="shell route-section" aria-labelledby="route-title">
    ${photo('sidr-honey-detail', 'عسل كهرماني يتدفق من ملعقة خشبية إلى وعاء حجري', { reveal: true })}
    <div>
      <p class="eyebrow">جواز العسل</p>
      <h2 class="section-title display" id="route-title">من العبوة إلى الدفعة</h2>
      <p class="subtle">افتح كاميرا هاتفك وامسح رمز العبوة. يعرّفك الجواز بحالة الرمز ويعرض بيانات دفعتها.</p>
      <ul class="route-list">
        <li>${icon('qr')}امسح الرمز على العبوة.</li>
        <li>${icon('mountain')}اقرأ المنشأ ورقم الدفعة وتواريخ الإنتاج.</li>
        <li>${icon('document')}افتح تقرير الفحص إذا أرفقه المنتج.</li>
      </ul>
      <a href="#passport" class="button secondary">عرض جواز تجريبي</a>
    </div>
  </section>
  <section class="shell sample-wrap" id="sample" aria-labelledby="sample-title">
    <div>
      <p class="eyebrow">تجربة عسل السدر</p>
      <h2 class="section-title display" id="sample-title" tabindex="-1">اطلب عيّنة</h2>
      <p>اختر كيف تحب نتواصل معك بخصوص العيّنة.</p>
      <p class="small">النموذج للعرض. استخدم بيانات تجريبية.</p>
    </div>
    ${sampleForm(page.state)}
  </section>`;
}

function pageTitle(title, subtitle, trailing = '') {
  return `<div class="page-heading"><div><h1 class="display" id="page-title" tabindex="-1">${title}</h1>
    <p class="subtle">${subtitle}</p></div>${trailing}</div>`;
}

function loading(label, destination) {
  return `<div class="card">
    <div aria-busy="true" aria-label="${label}" class="skeleton"><span></span><span></span><span></span></div>
    <a class="button secondary" href="${destination}">إكمال التحميل التجريبي</a>
  </div>`;
}

function fetchError(description, retry) {
  return `<div class="card empty"><h2>تعذّر عرض البيانات</h2><p class="subtle">${description}</p>
    <a class="button secondary" href="${retry}">حاول مرة أخرى</a></div>`;
}

function passportFields() {
  return `<dl class="field-list">
    <div><dt>رقم الدفعة</dt><dd><bdi dir="ltr">DEMO-001</bdi></dd></div>
    <div><dt>بلد المنشأ</dt><dd>فلسطين</dd></div>
    <div><dt>تاريخ الحصاد</dt><dd><time datetime="2026-09-01">١ سبتمبر ٢٠٢٦</time></dd></div>
    <div><dt>تاريخ التعبئة</dt><dd><time datetime="2026-09-14">١٤ سبتمبر ٢٠٢٦</time></dd></div>
  </dl>`;
}

function showGallery(selected) {
  const choice = selected === 'honey' ? 'honey' : 'jar';
  return `<div class="gallery" aria-label="صور الدفعة التجريبية">
    <div id="gallery-photo">${choice === 'jar'
      ? photo('sidr-jar-mockup', 'صورة العبوة التجريبية لعسل السدر', { marked: true, eager: true })
      : photo('sidr-honey-detail', 'صورة توضيحية لقوام العسل', { eager: true })}</div>
    <div class="gallery-controls">
      <button type="button" class="button secondary" data-photo="jar" aria-pressed="${choice === 'jar'}">صورة العبوة</button>
      <button type="button" class="button secondary" data-photo="honey" aria-pressed="${choice === 'honey'}">تفاصيل العسل</button>
    </div>
  </div>`;
}

function renderPassport(page) {
  const heading = pageTitle('جواز العسل', 'منشأ العبوة وتفاصيل دفعتها', '<span class="pill demo-pill">عبوة تجريبية</span>');
  if (page.state === 'loading') return `<section class="narrow inner-page">${heading}${loading('يجري تحميل جواز العسل', '#passport')}</section>`;
  if (page.state === 'error') return `<section class="narrow inner-page">${heading}${fetchError('جرّب فتح الجواز مرة أخرى.', '#passport')}</section>`;
  const status = statuses[page.scan];
  const banner = `<div class="status ${page.scan}">${icon(status.icon)}<div><h2>${status.title}</h2><p>${status.description}</p></div></div>`;
  if (page.scan === 'unknown') {
    return `<section class="narrow inner-page">${heading}${banner}
      <div class="card empty"><h2>تحقّق من الرمز على العبوة</h2><p class="subtle">امسح رمز العبوة مجدداً بكاميرا الهاتف وافتح الرابط الذي يظهر.</p>
      <a class="button secondary" href="#landing">العودة للرئيسية</a></div></section>`;
  }
  const report = page.state === 'no-report'
    ? '<h2>تقرير الفحص غير متاح</h2><p class="subtle">لم يرفق المنتج تقرير فحص لهذه الدفعة بعد.</p>'
    : '<h2>تقرير فحص الدفعة</h2><p class="subtle">معاينة توضيحية للمرفق الذي يرفعه المنتج.</p><button type="button" class="button secondary" data-dialog="report">عرض نموذج التقرير</button>';
  return `<section class="narrow inner-page">${heading}${banner}
    <div class="passport-grid">
      <div class="passport-info">
        <article class="card batch-title">
          <p class="eyebrow">تفاصيل الدفعة</p><h2>عسل السدر الفلسطيني</h2>
          <p class="subtle">نبع الصفا للعسل الطبيعي</p>
          ${passportFields()}
        </article>
        <article class="card evidence-row"><span class="icon-tile">${icon('document')}</span>
          <div>${report}</div>
        </article>
      </div>
      ${showGallery('jar')}
    </div>
  </section>`;
}

const analytics = {
  7: { variants: [[61, 6], [54, 8], [48, 4]], scans: [['٢٣–٢٤ نوفمبر', 32, 6], ['٢٥–٢٦ نوفمبر', 41, 9], ['٢٧–٢٩ نوفمبر', 34, 12]] },
  30: { variants: [[240, 24], [218, 32], [192, 18]], scans: [['٣١ أكتوبر', 15, 3], ['١–٧ نوفمبر', 91, 17], ['٨–١٤ نوفمبر', 112, 22], ['١٥–٢١ نوفمبر', 137, 25], ['٢٢–٢٩ نوفمبر', 174, 35]] },
  90: { variants: [[720, 73], [685, 96], [611, 59]], scans: [['سبتمبر', 418, 72], ['أكتوبر', 479, 86], ['نوفمبر', 514, 99]] },
};

function analyticsData(days, state) {
  if (state === 'low') return { variants: [[8, 1], [7, 2], [6, 0]],
    scans: [['٢٣–٢٤ نوفمبر', 2, 1], ['٢٥–٢٦ نوفمبر', 3, 1], ['٢٧–٢٩ نوفمبر', 4, 1]] };
  if (state === 'empty') return { variants: [[0, 0], [0, 0], [0, 0]], scans: [] };
  return analytics[days];
}

function dashboardMetrics(days, state) {
  const data = analyticsData(days, state);
  const [visitors, requests] = data.variants.reduce(([v, r], [pv, pr]) => [v + pv, r + pr], [0, 0]);
  const scans = data.scans.reduce((sum, [, first, repeat]) => sum + first + repeat, 0);
  const values = [
    ['people', 'الزوار الفريدون', count.format(visitors)],
    ['drop', 'طلبات العيّنات', count.format(requests)],
    ['chart', 'نسبة طلب العيّنة', visitors ? percent.format(requests / visitors) : '—'],
    ['qr', 'مسحات الرموز', count.format(scans)],
  ];
  return `<dl class="metrics" aria-label="ملخص المؤشرات">${values.map(([symbol, label, value]) =>
    `<div class="card"><dt>${icon(symbol)}${label}</dt><dd>${value}</dd></div>`).join('')}</dl>
    ${state === 'low'
      ? `<div class="status caution">${icon('caution')}<div><h2>حجم الزيارات محدود</h2><p>النسب وصفية حالياً. تحتاج المقارنة إلى زيارات أكثر قبل ترجيح رسالة.</p></div></div>` : ''}
    ${state === 'empty'
      ? '<div class="card empty"><h2>ما في بيانات للفترة المختارة</h2><p class="subtle">تظهر نتائج الرسائل والمسحات عند وصول زيارات جديدة.</p></div>'
      : `<div class="dashboard-grid">${comparison(data.variants)}${scanChart(data.scans)}</div>`}`;
}

function comparison(rows) {
  const themes = Object.values(variants);
  return `<article class="card">
    <div class="card-heading"><div><h2 id="variants-heading">أداء الرسائل</h2><p class="small subtle">نسبة الزوار الذين أرسلوا طلب عيّنة بعد مشاهدة الرسالة.</p></div></div>
    <div class="table-wrap" tabindex="0" role="region" aria-labelledby="variants-heading"><table class="data-table">
      <thead><tr><th scope="col">الرسالة</th><th scope="col">الزوار</th><th scope="col">الطلبات</th><th scope="col">النسبة</th></tr></thead>
      <tbody>${rows.map(([visitors, requests], index) => {
        const rate = visitors ? requests / visitors : 0;
        return `<tr><th scope="row">${themes[index].label}</th><td>${count.format(visitors)}</td><td>${count.format(requests)}</td>
          <td>${visitors ? percent.format(rate) : '—'}<div class="bar" aria-hidden="true"><span style="width:${rate * 100}%"></span></div></td></tr>`;
      }).join('')}</tbody>
    </table></div>
  </article>`;
}

function scanChart(rows) {
  const scanMax = Math.max(...rows.map(([, first, repeat]) => first + repeat));
  return `<article class="card">
    <div class="card-heading"><div><h2>نشاط مسح الرموز</h2><p class="small subtle">أول مسح ومسحات لاحقة لكل رمز.</p></div></div>
    <ul class="scan-chart" aria-label="المسحات حسب أجزاء الفترة المختارة">
      ${rows.map(([label, first, repeat]) => `<li aria-label="${label}، أول مسح ${count.format(first)}، مسح لاحق ${count.format(repeat)}">
        <span aria-hidden="true">${label}</span>
        <div class="scan-track" aria-hidden="true"><span class="scan-first" style="width:${first * 100 / scanMax}%"></span><span class="scan-repeat" style="width:${repeat * 100 / scanMax}%"></span></div>
        <span class="scan-number" aria-hidden="true">${count.format(first + repeat)}</span></li>`).join('')}
    </ul>
    <div class="legend"><span><i class="swatch" aria-hidden="true"></i>أول مسح</span><span><i class="swatch repeat" aria-hidden="true"></i>مسح لاحق</span></div>
  </article>`;
}

function renderDashboard(page) {
  const heading = pageTitle('لوحة التحكم', 'نتائج الرسائل التسويقية ونشاط جواز العسل', '<span class="pill demo-pill">بيانات تجريبية</span>');
  if (page.state === 'loading') return `<section class="shell inner-page">${heading}${loading('يجري تحميل المؤشرات', '#dashboard')}</section>`;
  if (page.state === 'error') return `<section class="shell inner-page">${heading}${fetchError('جرّب تحديث مؤشرات الفترة.', '#dashboard')}</section>`;
  return `<section class="shell inner-page">${heading}
    <div class="card-heading">
      <div class="periods" role="group" aria-label="الفترة الزمنية">
        ${[7, 30, 90].map((days) => `<button type="button" class="button secondary" data-period="${days}" aria-pressed="${days === 30}">${count.format(days)} ${days === 7 ? 'أيام' : 'يوماً'}</button>`).join('')}
      </div>
      <a class="button text-button" href="#login" data-action="sign-out">${staffPreview ? 'تسجيل الخروج' : 'دخول الفريق'}</a>
    </div>
    <div id="dashboard-data" aria-live="polite">${dashboardMetrics(30, page.state)}</div>
  </section>`;
}

function renderLogin(page) {
  return `<div class="narrow inner-page">
    <section class="auth-layout" aria-labelledby="page-title">
      <div class="card auth-content">
        <form id="login-form" class="auth-form" novalidate>
          <p class="eyebrow">مساحة الفريق</p>
          <h1 class="display" id="page-title" tabindex="-1">تسجيل الدخول</h1>
          <p class="subtle">ادخل إلى مؤشرات جواز العسل وتجربة الرسائل.</p>
          <p class="small subtle">للعرض فقط. استخدم بريداً وكلمة مرور تجريبيين.</p>
          <div id="login-result" aria-live="polite">${page.state === 'error'
            ? '<div class="message error" tabindex="-1">تعذّر تسجيل الدخول. راجع البيانات وحاول مرة أخرى.</div>' : ''}</div>
          <div class="field">
            <label for="login-email">البريد الإلكتروني</label>
            <input id="login-email" name="email" type="email" dir="ltr" autocomplete="off" required
              placeholder="team@example.invalid" aria-describedby="login-email-error">
            <div class="error-copy" id="login-email-error" hidden></div>
          </div>
          <div class="field">
            <label for="login-password">كلمة المرور</label>
            <input id="login-password" name="password" type="password" dir="ltr" autocomplete="off" required aria-describedby="login-password-error">
            <div class="error-copy" id="login-password-error" hidden></div>
          </div>
          <div class="cta-row">
            <button type="submit" class="button primary">تسجيل الدخول</button>
            <a class="button secondary" href="#dashboard" data-action="demo-session">عرض لوحة تجريبية</a>
          </div>
        </form>
      </div>
      <div class="auth-visual">${photo('sidr-honey-detail', 'تفاصيل عسل السدر في صورة توضيحية', { eager: true })}</div>
    </section>
  </div>`;
}

function scrollToSection(id) {
  const section = document.getElementById(id);
  if (!section) return;
  (section.querySelector('[tabindex="-1"]') || section).focus({ preventScroll: true });
  section.scrollIntoView({ block: 'start', behavior: movements.matches ? 'instant' : 'smooth' });
}

function bindPhotoReveal() {
  photoObserver?.disconnect();
  if (movements.matches || !('IntersectionObserver' in window)) return;
  photoObserver = new IntersectionObserver((entries) => {
    entries.forEach(({ target, isIntersecting }) => {
      if (!isIntersecting) return;
      target.classList.add('reveal-on');
      photoObserver.unobserve(target);
    });
  }, { threshold: .2 });
  main.querySelectorAll('[data-reveal]').forEach((item) => photoObserver.observe(item));
}

function render(initial = false) {
  activePage = readPage();
  const views = { landing: renderLanding, passport: renderPassport, dashboard: renderDashboard, login: renderLogin };
  nav(activePage);
  main.innerHTML = views[activePage.route](activePage);
  const heading = document.querySelector('#page-title');
  document.title = `${activePage.route === 'landing' ? 'جواز العسل' : heading.textContent.trim()} | نبع الصفا`;
  bindPhotoReveal();
  if (dialog.open) dialog.close();
  if (activePage.section === 'sample' && activePage.route === 'landing') {
    requestAnimationFrame(() => scrollToSection('sample'));
  } else if (!initial) {
    window.scrollTo({ top: 0, behavior: 'instant' });
    heading.focus({ preventScroll: true });
  }
}

function openModal(name) {
  const contents = name === 'report'
    ? '<span class="pill demo-pill">مستند توضيحي</span><p class="subtle">هذه معاينة لتصميم صفحة التقرير. يُعرض ملف المختبر الذي يرفعه المنتج في النسخة المتصلة بالبيانات.</p>'
      + `<div class="report-fields">${passportFields()}</div>`
    : `<p class="subtle">تنقّل بين الرسائل والحالات التجريبية للنموذج.</p>
      <div class="scene-list">${scenes.map(([label, links]) => `<section><h3>${label}</h3>
        ${links.map(([text, href]) => `<a href="${href}" data-scene>${text}</a>`).join('')}</section>`).join('')}</div>`;
  dialog.innerHTML = `<div class="dialog-head"><h2 id="dialog-title">${name === 'report' ? 'نموذج تقرير فحص الدفعة' : 'حالات العرض'}</h2>
    <form method="dialog"><button class="button secondary" aria-label="إغلاق" autofocus>${icon('close')}</button></form></div>${contents}`;
  dialog.showModal();
}

function showError(field, errorId, message = '') {
  const error = document.getElementById(errorId);
  error.textContent = message;
  error.hidden = !message;
  if (message) field.setAttribute('aria-invalid', 'true');
  else field.removeAttribute('aria-invalid');
  return !message;
}

function updateContact() {
  const phone = document.querySelector('#sample-channel').value === 'phone';
  const input = document.querySelector('#sample-contact');
  document.querySelector('#contact-label').textContent = phone ? 'رقم الهاتف' : 'البريد الإلكتروني';
  input.value = '';
  input.type = phone ? 'tel' : 'email';
  input.inputMode = phone ? 'tel' : 'email';
  input.placeholder = phone ? '+974 0000 0000' : 'name@example.invalid';
  showError(input, 'contact-error');
}

async function submitSample(form) {
  const { name, contact, channel } = form.elements;
  const validName = showError(name, 'name-error', name.value.trim() ? '' : 'أدخل الاسم الكامل.');
  const phone = channel.value === 'phone';
  const validContact = phone
    ? /^\+[1-9][0-9]{7,14}$/.test(contact.value.replaceAll(' ', ''))
    : contact.value !== '' && contact.validity.valid;
  showError(contact, 'contact-error', validContact ? '' : phone
    ? 'أدخل رقم هاتف دولياً يبدأ برمز البلد، مثل ‎+974.' : 'أدخل بريداً إلكترونياً صالحاً.');
  if (!validName || !validContact) {
    (validName ? contact : name).focus();
    return;
  }

  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = 'جارٍ الإرسال…';
  form.setAttribute('aria-busy', 'true');
  const result = document.querySelector('#sample-result');
  result.textContent = '';
  await new Promise(resolve => setTimeout(resolve, 480));
  if (!form.isConnected) return;
  form.reset();
  updateContact();
  form.removeAttribute('aria-busy');
  form.hidden = true;
  button.disabled = false;
  button.textContent = 'اطلب عيّنة';
  result.innerHTML = sampleSuccess();
  result.querySelector('[tabindex]').focus();
}

async function submitLogin(form) {
  const { email, password } = form.elements;
  const validEmail = showError(email, 'login-email-error', email.value && email.validity.valid ? '' : 'أدخل بريداً إلكترونياً صالحاً.');
  const validPassword = showError(password, 'login-password-error', password.value ? '' : 'أدخل كلمة مرور تجريبية.');
  if (!validEmail || !validPassword) {
    (validEmail ? password : email).focus();
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = 'جارٍ تسجيل الدخول…';
  await new Promise(resolve => setTimeout(resolve, 360));
  if (!form.isConnected) return;
  form.reset();
  staffPreview = true;
  location.hash = '#dashboard';
}

document.addEventListener('click', (event) => {
  const element = event.target.closest('a, button');
  if (!element) return;
  if (element.matches('[data-scroll]')) {
    const target = element.dataset.scroll;
    if (document.getElementById(target)) {
      event.preventDefault();
      scrollToSection(target);
    }
  } else if (element.matches('[data-scene]')) {
    dialog.close();
    if (element.hash === location.hash) render();
  } else if (element.matches('[data-dialog]')) {
    openModal(element.dataset.dialog);
  } else if (element.matches('[data-period]')) {
    document.querySelectorAll('[data-period]').forEach((button) => button.setAttribute('aria-pressed', String(button === element)));
    document.querySelector('#dashboard-data').innerHTML = dashboardMetrics(Number(element.dataset.period), activePage.state);
  } else if (element.matches('[data-photo]')) {
    const { photo: selection } = element.dataset;
    const gallery = document.querySelector('.gallery');
    gallery.outerHTML = showGallery(selection);
    document.querySelector(`[data-photo="${selection}"]`).focus();
  } else if (element.dataset.action === 'reset-sample') {
    document.querySelector('#sample-result').textContent = '';
    document.querySelector('#sample-form').hidden = false;
    document.querySelector('#sample-name').focus();
  } else if (element.dataset.action === 'demo-session') {
    staffPreview = true;
  } else if (element.dataset.action === 'sign-out') {
    staffPreview = false;
  }
});

document.addEventListener('change', (event) => {
  if (event.target.id === 'sample-channel') updateContact();
});

document.addEventListener('submit', (event) => {
  if (event.target.id === 'sample-form') {
    event.preventDefault();
    submitSample(event.target);
  } else if (event.target.id === 'login-form') {
    event.preventDefault();
    submitLogin(event.target);
  }
});

window.addEventListener('hashchange', () => render());
render(true);
