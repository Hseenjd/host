import { useEffect, useRef, useState } from 'react'
import { createUserWithEmailAndPassword, onAuthStateChanged, signInWithEmailAndPassword, signOut, updateProfile } from 'firebase/auth'
import { addDoc, collection, limit, onSnapshot, orderBy, query, serverTimestamp } from 'firebase/firestore'
import { auth, db, isFirebaseConfigured } from './firebase'
import { MessageCircle, Send, LogOut, UserRound, LockKeyhole, Mail, Wifi, Users } from 'lucide-react'

const timeOf = (stamp) => stamp?.toDate ? stamp.toDate().toLocaleTimeString('ar-IQ', { hour: '2-digit', minute: '2-digit' }) : 'الآن'

export default function App() {
  const [user, setUser] = useState(null)
  const [mode, setMode] = useState('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [draft, setDraft] = useState('')
  const [messages, setMessages] = useState([])
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const bottomRef = useRef(null)

  useEffect(() => {
    if (!auth) return
    return onAuthStateChanged(auth, setUser)
  }, [])

  useEffect(() => {
    if (!user || !db) { setMessages([]); return }
    const q = query(collection(db, 'messages'), orderBy('createdAt', 'asc'), limit(150))
    return onSnapshot(q, snap => setMessages(snap.docs.map(d => ({ id: d.id, ...d.data() }))),
      err => setNotice(`تعذر تحميل الرسائل: ${err.message}`))
  }, [user])

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages])

  async function submitAuth(e) {
    e.preventDefault(); setBusy(true); setNotice('')
    try {
      if (mode === 'register') {
        const credential = await createUserWithEmailAndPassword(auth, email.trim(), password)
        await updateProfile(credential.user, { displayName: name.trim() || email.split('@')[0] })
        setNotice('تم إنشاء الحساب بنجاح.')
      } else {
        await signInWithEmailAndPassword(auth, email.trim(), password)
      }
    } catch (err) { setNotice(authError(err.code)) }
    finally { setBusy(false) }
  }

  async function send(e) {
    e.preventDefault()
    const content = draft.trim()
    if (!content || !user) return
    setDraft('')
    try {
      await addDoc(collection(db, 'messages'), {
        text: content,
        uid: user.uid,
        displayName: user.displayName || user.email.split('@')[0],
        createdAt: serverTimestamp(),
      })
    } catch (err) { setDraft(content); setNotice(`لم تُرسل الرسالة: ${err.message}`) }
  }

  if (!isFirebaseConfigured) return <Setup />

  if (!user) return <main className="auth-page"><section className="auth-card">
    <Brand /><div className="intro"><h1>{mode === 'login' ? 'أهلاً بعودتك' : 'انضم إلى CODE'}</h1><p>دردشة بسيطة وفورية مع الجميع.</p></div>
    <form onSubmit={submitAuth} className="auth-form">
      {mode === 'register' && <label><span><UserRound size={16}/> اسم العرض</span><input value={name} onChange={e=>setName(e.target.value)} placeholder="اكتب اسمك" maxLength={32} required /></label>}
      <label><span><Mail size={16}/> البريد الإلكتروني</span><input type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="name@example.com" autoComplete="email" required /></label>
      <label><span><LockKeyhole size={16}/> كلمة المرور</span><input type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="6 أحرف على الأقل" minLength={6} autoComplete={mode==='login'?'current-password':'new-password'} required /></label>
      <button className="primary" disabled={busy}>{busy?'يرجى الانتظار…':mode==='login'?'تسجيل الدخول':'إنشاء الحساب'}</button>
    </form>
    <button className="switch" onClick={()=>{setMode(mode==='login'?'register':'login');setNotice('')}}>{mode==='login'?'ليس لديك حساب؟ أنشئ حساباً':'لديك حساب؟ سجّل الدخول'}</button>
    {notice && <p className="notice">{notice}</p>}
  </section></main>

  return <main className="app-page"><header className="topbar"><Brand compact/><div className="online"><span/> <Wifi size={16}/> دردشة مباشرة</div><button className="logout" onClick={()=>signOut(auth)}><LogOut size={17}/> خروج</button></header>
    <section className="chat-card"><div className="chat-title"><div className="room-icon"><Users size={21}/></div><div><h1>غرفة CODE العامة</h1><p>مرحباً {user.displayName || user.email} — شارك رسائلك مع الجميع</p></div></div>
      <div className="messages">{messages.length===0 && <div className="empty"><MessageCircle size={34}/><b>ابدأ المحادثة</b><span>اكتب أول رسالة في غرفة CODE.</span></div>}
        {messages.map(m=><article key={m.id} className={`message ${m.uid===user.uid?'mine':''}`}><div className="message-meta"><b>{m.uid===user.uid?'أنت':(m.displayName||'مستخدم')}</b><time>{timeOf(m.createdAt)}</time></div><p>{m.text}</p></article>)}<div ref={bottomRef}/></div>
      <form className="composer" onSubmit={send}><input value={draft} onChange={e=>setDraft(e.target.value)} placeholder="اكتب رسالتك هنا…" maxLength={2000}/><button disabled={!draft.trim()} aria-label="إرسال"><Send size={19}/></button></form>
      {notice && <button className="notice-bar" onClick={()=>setNotice('')}>{notice} · اضغط للإغلاق</button>}
    </section><footer>CODE Messenger <span>•</span> يعمل بواسطة Firebase</footer>
  </main>
}

function Brand({compact=false}) { return <div className="brand"><div className="brand-mark"><MessageCircle size={22}/></div><div><b>CODE</b>{!compact&&<small>MESSENGER</small>}</div></div> }
function Setup(){return <main className="setup-page"><section className="setup-card"><Brand/><h1>باقي ربط Firebase</h1><p>التطبيق جاهز، فقط أضف إعدادات مشروع Firebase حتى تعمل الحسابات والرسائل.</p><ol><li>أنشئ مشروعاً من Firebase Console.</li><li>فعّل Authentication ثم Email/Password.</li><li>أنشئ Firestore Database.</li><li>انسخ بيانات Web App إلى ملف <code>.env</code>.</li><li>أضف قواعد Firestore الموجودة في <code>firestore.rules</code>.</li></ol><div className="hint">راجع ملف README.md داخل المشروع لمعرفة الخطوات بالتفصيل.</div></section></main>}
function authError(code){const errors={'auth/email-already-in-use':'هذا البريد مسجل مسبقاً.','auth/invalid-email':'البريد الإلكتروني غير صحيح.','auth/weak-password':'كلمة المرور ضعيفة.','auth/invalid-credential':'البريد أو كلمة المرور غير صحيحة.','auth/network-request-failed':'تحقق من اتصال الإنترنت.'};return errors[code]||'حدث خطأ. تحقق من إعدادات Firebase وحاول مجدداً.'}
