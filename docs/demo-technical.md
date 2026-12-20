# عرض المحكّمين: الملحق التقني

للتجهيز والأعطال فقط، لا يُقرأ أمام المحكّمين. سكربت المناقشة (٣٠ دقيقة، سبعة أشخاص) في [demo-script.md](demo-script.md).

## البيئة المستضافة

| المكوّن | التفصيل |
| --- | --- |
| الموقع | Render (خطة free)، خدمة `naba-al-safa-honey-passport`، نشر تلقائي من `main` |
| الـ API | Supabase Edge Function `api`، تُنشر بـ `npx supabase functions deploy api --no-verify-jwt` |
| قاعدة البيانات | مشروع Supabase المستضاف `naba-al-safa`، كل الـ migrations مطبّقة |
| المساعد | أي نقطة نهاية متوافقة مع OpenAI. الإعداد الحالي Groq بالنموذج `openai/gpt-oss-120b` |

أسرار الـ Edge Function: `HONEY_AI_API_KEY` و`HONEY_AI_BASE_URL` و`HONEY_AI_MODEL` و`HONEY_PROXY_SECRET`. متغيرات Render: `HONEY_PROXY_SECRET` (نفس القيمة) و`HONEY_CLIENT_IP_HEADER=cf-connecting-ip`. لا تضع قيماً سرية في الـ repo أو في المحادثات.

## بيانات العرض

الملف [supabase/demo-judges.sql](../supabase/demo-judges.sql) يملأ مشروع العرض. تشغيله مكرراً آمن. يضيف:

- ١٢٠ زائراً **محاكى** (٤٠ لكل رسالة)، ودرجات ثقة قبل/بعد وطلبات عيّنات (بدون بيانات اتصال).
- ١٢ عبوة جديدة للدفعة `DEMO-001`: الأربع الأولى ممسوحة (ثلاث منها بتقييم موثق)، والثماني الباقية **غير ممسوحة** للتجربة.

الصفوف المحاكاة تبدأ معرّفات زوارها بـ `d3300000-0000-4000-8000-`. أوامر الحذف في آخر الملف. أرقام اللوحة محاكاة وتُقدَّم هكذا.

`supabase db query` تقبل أمراً واحداً في كل استدعاء، فعلى المستضاف نفّذ كل جملة في ملف منفصل بـ `-f`، أو استعمل `psql` محلياً.

## البطاقات المطبوعة

```powershell
cd web
node scripts/demo-cards.mjs --base https://naba-al-safa-honey-passport.onrender.com --code <٤٨ خانة hex>
```

الناتج في `demo-cards/qr-cards.html` (مجلد خارج git). البطاقتان بنفس الرابط تماماً، ولهذا تُنتج الثانية تحذير التكرار. كل رمز يُستهلك بأول مسح، فبعد كل جولة ولّد البطاقات برمز غير ممسوح. لمعرفة الرموز المتبقية:

```sql
select package_number, code from honey.package_codes pc
where issuance_id = '30000000-0000-4000-8000-0000000000d3'
  and not exists (select 1 from honey.scan_events s where s.package_code_id = pc.id)
order by 1;
```

أول مسح للرمز بعد فتح صفحة الجواز لا يحدث تلقائياً: الصفحة تعرض الحالة فقط، والتسجيل يتم بزر «سجّل مسح العبوة».

## الرادار

يقرأ عدّادات المسح الحقيقية كل ثلاث ثوانٍ ويحوّل الزيادة إلى نقاط، ويعرض التوقيت ونوع المسح فقط (لا موقع). وضع المحاكاة (`/radar?demo=1`) موسوم بوضوح ولا يقرأ بيانات. نسخة ثابتة بدون خادم:

```powershell
cd web
npx vite build --mode demo   # الناتج في web/dist-demo، وانسخ demo.html باسم index.html
```

افتحها من استضافة ثابتة، لا من `file://` (المتصفح يمنع تحميل الـ modules).

## حدود وأعطال معروفة

- **المساعد:** عشرة أسئلة في الدقيقة لكل عميل، و٣٠ لكل عبوة، و٣٠٠ عالمياً. التجاوز يرد 429. الأخطاء من مزوّد النموذج تظهر للمستخدم كـ `assistant_unavailable` فقط.
- **Render free** تنام بعد الخمول، فأول طلب بطيء.
- حد المسح المريب خمس مرات (`suspiciousScans` في `scan-verdict.ts`).

## فحص سريع قبل الدخول

```powershell
npm run test:radar
npm run test:api:unit
cd web; npm run build
```
