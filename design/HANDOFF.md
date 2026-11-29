# Naba Al-Safa Honey Passport

Arabic-first website design, motion specification, and interactive prototype for the Qatar pilot.

## Open the prototype

Open [index.html](index.html) in a browser. Keep the prototype files and the `assets/` directory together. The prototype runs locally and simulates the sample and staff sign-in flows with synthetic data. Select **حالات العرض** in the footer to reach every scenario directly.

| Journey | Main screen | Other states |
| --- | --- | --- |
| Landing and sample | [Palestinian origin](index.html#landing?variant=origin) | [Lab-report transparency](index.html#landing?variant=lab_report), [tasting](index.html#landing?variant=tasting), [sample success](index.html#landing?section=sample&state=success), [submission error](index.html#landing?section=sample&state=error) |
| Public passport | [Registered code](index.html#passport?status=registered) | [Previously scanned](index.html#passport?status=previously_scanned), [unknown](index.html#passport?status=unknown), [missing report](index.html#passport?state=no-report), [loading](index.html#passport?state=loading), [fetch error](index.html#passport?state=error) |
| Staff dashboard | [Overview](index.html#dashboard) | [Low volume](index.html#dashboard?state=low), [empty](index.html#dashboard?state=empty), [loading](index.html#dashboard?state=loading), [fetch error](index.html#dashboard?state=error) |
| Staff sign-in | [Form](index.html#login) | [Sign-in error](index.html#login?state=error). Enter a synthetic email and password or select **عرض لوحة تجريبية** to continue. |

## Visual system

The original mark anchors a warm editorial direction. The bee stays in the logo, a mountain icon identifies origin, and the amber droplet and hexagon share a single motion beside the jar. Brand photography uses sandstone, amber glass, and directional light. The application views use ivory surfaces and coffee text with separate green, ochre, and red status pairs.

The complete implementation tokens are in [tokens.css](tokens.css).

| Token group | Value or usage |
| --- | --- |
| Canvas and surface | Paper `#FBF6ED`, surface `#FFFDF9`, sand `#F1E5D4` |
| Text | Ink `#2C1A13`, secondary `#655044`, amber ink `#8B4711` |
| Primary action | Amber `#E4AE55` with ink lettering, hover `#DCA349` |
| Keyboard focus | Coffee amber `#8A4B16` on light surfaces, ivory `#FFF1CC` on the dark form |
| Status | Registered `#22543A` on `#E8F2E9`. Repeat scan `#76420D` on `#FBEDD5`. Unknown or error `#8D3429` on `#F9E9E5`. |
| Fonts | Noto Naskh Arabic 700 for expressive headings. Noto Sans Arabic for interface copy, controls and data. Body starts at 16 px. |
| Radius | Controls 11 px, cards 16 px, large photography and sections 26 px |
| Spacing | 4, 8, 12, 16, 24, 32, 48 and 64 px |

## Responsive layout

| Width | Layout |
| --- | --- |
| Up to 360 px | Compact the masthead and heading size while preserving action and status text. |
| 361–639 px | 16 px side gutters. Landing copy precedes photography and sample fields stack. Passport puts status and batch details first. Dashboard uses two metric cards per row and a single content column. |
| 640–959 px | 22 px side gutters. Landing and passport use split layouts. Dashboard comparison and scan activity stack vertically. |
| 960 px and wider | Editorial landing split, side-by-side passport details and imagery, four metric cards and two dashboard panels. Main shell is capped at 1248 px and passport content at 1072 px. |

The desktop screen exports use a 1440 px viewport. The mobile exports use a 390 px viewport. The layout is fluid between the breakpoints.

| Screen | Desktop | Mobile |
| --- | --- | --- |
| Landing | [1440 px](screens/landing-desktop.jpg) | [390 px](screens/landing-mobile.jpg) |
| Passport | [1440 px](screens/passport-desktop.jpg) | [390 px](screens/passport-mobile.jpg) |
| Dashboard | [1440 px](screens/dashboard-desktop.jpg) | [390 px](screens/dashboard-mobile.jpg) |
| Staff sign-in | [1440 px](screens/sign-in-desktop.jpg) | [390 px](screens/sign-in-mobile.jpg) |

## Component and copy contract

| Component | Interaction states and copy |
| --- | --- |
| Primary and secondary button | Rest, hover, pressed, keyboard focus and busy. All three landing messages use the same **اطلب عيّنة** label, image, form, and field order. |
| Sample form | **الاسم الكامل** and **طريقة التواصل** with **البريد الإلكتروني** or **رقم الهاتف**. Inline validation focuses the first invalid field. **جارٍ الإرسال…** blocks duplicate submission. **تم إرسال طلب العيّنة التجريبي** is announced. On **تعذّر إرسال الطلب**, keep the fields available for retry. |
| Status banner | **الرمز مسجّل** links the code to the displayed published batch. **سبق مسح هذا الرمز** uses an ochre caution banner with next steps. **الرمز غير معروف** shows recovery guidance without batch information. Status uses readable text and icons as well as color. |
| Batch and report | Keep the batch number, origin, harvest and packing dates in a definition list. Use **عرض نموذج التقرير** for the demo document dialog. Use **تقرير الفحص غير متاح** when the producer has uploaded no public report. |
| Photo gallery | **صورة العبوة** and **تفاصيل العسل** remain keyboard-accessible buttons with clear selected states. Captions label the packaging mockup and illustrative photography. |
| Metrics and comparison | Period control updates demo figures. Use an em dash when the conversion rate has no denominator. Show counts next to rates. **حجم الزيارات محدود** explains that figures are descriptive. The example figures illustrate the UI. Agree on an analysis threshold before reporting a winning message. |
| Sign-in | **تسجيل الدخول** with email and password, field validation, busy label, and a failure preview. Successful simulated sign-in opens the example dashboard. |
| Skeleton and empty layout | A labeled, busy container indicates loading. Empty views explain when results will appear. Error views provide a retry action. The scenario picker exposes these states for review. |

## Motion

| Motion | Trigger | Duration and easing | Reduced-motion behavior |
| --- | --- | --- | --- |
| Droplet settles | First render of the landing hero | 720 ms after 140 ms, `cubic-bezier(.45,0,.25,1)`. The droplet descends, slightly elongates and fades. | Droplet hidden and final outline visible immediately. |
| Hexagon draws | Begins during the droplet settle | 640 ms after 540 ms, `cubic-bezier(.2,.7,.25,1)`. Stroke builds once and remains in place. | Static completed outline. |
| Photo reveal | The secondary landing image is 20% visible | 420 ms, `cubic-bezier(.2,.7,.25,1)`. A 12 px settle and modest opacity change. | Photo fully visible with no movement. The same static state works if intersection observation is unavailable. |
| CTA feedback | Hover or press | 150 ms. Background shifts, and active press translates 1 px and scales to .98 with `cubic-bezier(.2,.7,.25,1)`. | Immediate background feedback without transform. |
| Loading placeholder | Displayed while the data view is busy | 1.15 s per cycle, `ease-in-out`. | Static placeholder with the same accessible loading label. |
| In-page navigation | Sample CTA or keyboard skip link | Native smooth scrolling. Target receives focus independently of motion. | Immediate scroll. |

The hero image, title, and action render immediately. Animation is decorative and does not delay input or advance scrolling.

## Accessibility

- Use `lang="ar"` and `dir="rtl"` on the document. Isolate batch codes, phone numbers and emails in left-to-right runs. Reserve Naskh for headings and use the interface font for dense Arabic text.
- On the paper background, ink measures 15.43:1, secondary text 7.01:1 and amber ink 6.49:1. The primary action measures 8.29:1. Status pairs range from 6.71:1 to 7.64:1. Show status with icon and language as well as color.
- The skip link, navigation, forms, gallery, period buttons and dialogs work by keyboard. Route changes focus the new heading. Errors focus the first field, and dialogs restore focus after close. Preserve a conspicuous focus ring and maintain approximately 44 px targets.
- Label each form field visibly, associate inline errors, and use an announcement region for success and failure. Keep charts available as text or semantic data. Support browser zoom and avoid horizontal page scrolling.

## Asset handoff

| Filename | Export size | Use and source |
| --- | --- | --- |
| `assets/naba-al-safa-original.png` | 741 × 733 | Supplied brand image preserved byte for byte. Used in the header and layered over the blank jar label in CSS. |
| `assets/sidr-jar-mockup-768.webp` and `assets/sidr-jar-mockup-1440.webp` | 768 × 576 and 1440 × 1080 | Generated packaging mockup. Use responsive sources. Keep the caption **تصميم عبوة تجريبي**. |
| `assets/sidr-honey-detail-768.webp` and `assets/sidr-honey-detail-1440.webp` | 768 × 576 and 1440 × 1080 | Generated editorial detail. Use the caption **صورة توضيحية**. |
| `fonts.css` and `assets/*-OFL.txt` | Two embedded Arabic WOFF2 variable faces | Noto Sans Arabic and Noto Naskh Arabic. Embedded so the prototype works from a local file. License texts are included. |
| Droplet and hexagon in `prototype.js` | 100 × 100 view box | Lightweight decorative paths. Keep the outline legible against the photograph. |
| `screens/*-desktop.jpg` and `screens/*-mobile.jpg` | 1440 px and 390 px wide | Full-page visual captures at the desktop and mobile reference widths. |

### Image generation briefs

Generated using built-in ImageGen. The original logo was composited separately with CSS.

> Use case: product-mockup. Generate one photorealistic editorial hero photograph for a premium Palestinian Sidr honey website. Landscape 4:3 proportion. One tall large hexagonal faceted clear glass honey jar, filled with dark translucent amber honey, lid in deep espresso bronze with fine metallic ridges, FRONT broad cream paper label completely blank with no text and no logo. Set on a wide round cut of rustic light sandstone surrounded by one small dry olive-like Sidr sprig and a wooden honey dipper lying horizontally low in foreground. Arab heritage food photography, natural material, realistic high-end art direction. Jar is centered horizontally and vertically with full lid and bottom visible, camera at jar label level, label remains straight/flat with only natural perspective. Warm caramel to deep mocha studio background with a shaft of soft sunlight entering from the upper right, natural shadows and highlights, warm but natural. Enough breathing room on all sides for website overlay in the corners. Midtone amber high contrast and crisp label. No text, letters, watermarks, hands, bees, branding, frames, or added graphics. This is a packaging mockup.

> Use case: photorealistic-natural. Landscape 4:3 photorealistic premium food detail for the site of a Palestinian Sidr honey brand. Close crop of a ridged wooden dipper tilted over a shallow irregular light stoneware bowl on matte warm limestone. A single dark amber thread of honey falls into the bowl, catching a glint of directional sunlight. Natural warm ivory and coffee earth tones. Inviting and refined, minimalist composition, artisanal food editorial photography, no typography, no logos, no jar, no people or hands, no graphic overlays, no border.

## Production integration

The mock data and preview controls live in `prototype.js`. For the production website, use the [backend database interface](../docs/backend-interface.md) for server-assigned landing messages, a read-only passport lookup, deliberately recorded scan events, protected evidence URLs, sample submissions, and staff authentication. Map each result to the same UI state. The loading and error screens reflect the production request states while the sample success and sign-in actions in the prototype use simulated responses.

## Verification

Checked in Chromium at 320, 390, 768, 960, 1280 and 1440 px, including route navigation, sample validation and retry, passport and report scenarios, staff sign-in, dashboard filters, reduced motion and local file loading. The mockup's logo was checked against the original aspect ratio, and the packaged logo matches the supplied file byte for byte.
