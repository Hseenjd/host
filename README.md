# CODE Messenger — Firebase Edition

نسخة مبسطة من CODE Messenger: تسجيل حساب بالبريد وكلمة المرور، وغرفة دردشة عامة فورية باستخدام Firebase Authentication وCloud Firestore.

## 1) إنشاء مشروع Firebase
1. افتح https://console.firebase.google.com وأنشئ مشروعاً.
2. من Project settings أضف Web App وانسخ إعدادات Firebase.
3. من Authentication > Sign-in method فعّل Email/Password.
4. من Firestore Database أنشئ قاعدة بيانات.
5. افتح تبويب Rules والصق محتوى الملف `firestore.rules` ثم اضغط Publish.

## 2) إعداد التطبيق محلياً
1. انسخ `.env.example` إلى ملف جديد اسمه `.env` في جذر المشروع.
2. ضع قيم Firebase الحقيقية بعد علامة `=` في كل سطر.
3. افتح الطرفية داخل مجلد المشروع وشغّل:

```bash
npm install
npm run dev
```

لإنشاء نسخة النشر:

```bash
npm run build
```

## 3) النشر على GitHub Pages
1. ارفع محتويات هذا المجلد إلى المستودع مع الحفاظ على المجلدات.
2. في GitHub افتح Settings > Secrets and variables > Actions > New repository secret.
3. أضف الأسرار الستة بالأسماء نفسها الموجودة في `.env.example`، وضع قيمة كل حقل من Firebase.
4. من Settings > Pages اختر GitHub Actions كمصدر النشر.
5. ادفع التغييرات إلى فرع `main`، ثم راقب تبويب Actions.

## ملاحظات
- هذه نسخة أولية بغرفة عامة واحدة؛ كل مستخدم مسجل يستطيع قراءة الرسائل وإرسال رسائله.
- لا تضع مفاتيح Admin أو Service Account داخل تطبيق المتصفح. إعدادات Firebase Web App مخصصة للتطبيق، والحماية الفعلية تكون بقواعد Firestore.
- قواعد Firestore تمنع تعديل الرسائل أو حذفها من العميل في هذه النسخة.
