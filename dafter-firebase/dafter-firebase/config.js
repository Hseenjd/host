// الصق هنا إعدادات Firebase الخاصة بمشروع "دفتر الصف" (مشروع جديد، مو مشروع المتجر!)
// Firebase Console ← Project settings ← Your apps ← Web app ← Config
// هذي القيم عامة بطبيعتها، الحماية الحقيقية من ملف firestore.rules
const firebaseConfig = {
  apiKey: "PASTE_API_KEY_HERE",
  authDomain: "PASTE_PROJECT_ID.firebaseapp.com",
  projectId: "PASTE_PROJECT_ID",
  storageBucket: "PASTE_PROJECT_ID.firebasestorage.app",
  messagingSenderId: "PASTE_SENDER_ID",
  appId: "PASTE_APP_ID"
};
// اختياري: مفتاح reCAPTCHA v3 الخاص بـ Firebase App Check (يقلل التسجيل الوهمي). اتركه فارغاً لحد ما تفعّله.
window.APPCHECK_SITE_KEY = "";
