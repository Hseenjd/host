import React, { useEffect, useMemo, useRef, useState } from 'react'
import { supabase, isConfigured } from './supabase'
import { MessageCircle, Users, Search, Settings, LogOut, Send, UserPlus, Check, X, Menu, Paperclip, Smile, ShieldCheck, Zap } from 'lucide-react'

const initials = (s='?') => s.trim().slice(0,1).toUpperCase()
const stamp = (s) => new Date(s).toLocaleTimeString('ar-IQ', {hour:'2-digit', minute:'2-digit'})

export default function App() {
  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)
  const [mode, setMode] = useState('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [username, setUsername] = useState('')
  const [fullName, setFullName] = useState('')
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [tab, setTab] = useState('chats')
  const [query, setQuery] = useState('')
  const [people, setPeople] = useState([])
  const [requests, setRequests] = useState([])
  const [friends, setFriends] = useState([])
  const [active, setActive] = useState(null)
  const [conversation, setConversation] = useState(null)
  const [messages, setMessages] = useState([])
  const [draft, setDraft] = useState('')
  const [mediaBusy, setMediaBusy] = useState(false)
  const [installPrompt, setInstallPrompt] = useState(null)
  const [recording, setRecording] = useState(false)
  const recorderRef = useRef(null)
  const chunksRef = useRef([])
  const [mobileMenu, setMobileMenu] = useState(false)
  const bottomRef = useRef(null)

  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({data}) => setSession(data.session))
    const {data:{subscription}} = supabase.auth.onAuthStateChange((_event, s) => setSession(s))
    return () => subscription.unsubscribe()
  }, [])

  useEffect(() => { if (session?.user) loadProfile() }, [session])
  useEffect(() => { if (profile) { loadSocial(); } }, [profile])
  useEffect(() => {
    const handler = (event) => { event.preventDefault(); setInstallPrompt(event) }
    window.addEventListener('beforeinstallprompt', handler)
    return () => window.removeEventListener('beforeinstallprompt', handler)
  }, [])
  useEffect(() => { bottomRef.current?.scrollIntoView({behavior:'smooth'}) }, [messages])

  async function loadProfile() {
    const {data, error} = await supabase.from('profiles').select('*').eq('id', session.user.id).maybeSingle()
    if (error) setNotice(error.message)
    setProfile(data)
  }
  async function loadSocial() {
    const uid = session.user.id
    const [{data: req}, {data: rel}] = await Promise.all([
      supabase.from('friendships').select('id, requester_id, profiles!friendships_requester_id_fkey(id,username,display_name,avatar_url)').eq('addressee_id', uid).eq('status','pending'),
      supabase.from('friendships').select('id,requester_id,addressee_id,status, requester:profiles!friendships_requester_id_fkey(id,username,display_name,avatar_url), addressee:profiles!friendships_addressee_id_fkey(id,username,display_name,avatar_url)').eq('status','accepted')
    ])
    setRequests(req || [])
    setFriends((rel || []).map(r => r.requester_id === uid ? r.addressee : r.requester).filter(Boolean))
  }
  async function authenticate(e) {
    e.preventDefault(); setBusy(true); setNotice('')
    try {
      if (mode === 'register') {
        const clean = username.trim().toLowerCase()
        if (!/^[a-z0-9_]{3,20}$/.test(clean)) throw new Error('اسم المستخدم: 3–20 حرفاً إنجليزياً أو رقماً أو _')
        const {error} = await supabase.auth.signUp({email, password, options:{data:{username:clean, display_name:fullName.trim() || clean}}})
        if (error) throw error
        setNotice('تم إنشاء الحساب. إذا كان تأكيد البريد مفعّلاً، افتح رسالة التأكيد ثم سجّل الدخول.')
        setMode('login')
      } else {
        const {error} = await supabase.auth.signInWithPassword({email, password})
        if (error) throw error
      }
    } catch(err) { setNotice(err.message || 'حدث خطأ') } finally { setBusy(false) }
  }
  async function logout() { await supabase.auth.signOut(); setProfile(null); setActive(null); setConversation(null) }
  async function searchPeople(e) {
    e?.preventDefault()
    if (!query.trim()) return setPeople([])
    const {data,error} = await supabase.from('profiles').select('id,username,display_name,avatar_url').ilike('username', `${query.trim().replace(/^@/,'')}%`).neq('id',session.user.id).limit(15)
    if (error) setNotice(error.message)
    setPeople(data || [])
  }
  async function addFriend(id) {
    const {error} = await supabase.from('friendships').insert({requester_id:session.user.id, addressee_id:id})
    setNotice(error ? error.message : 'تم إرسال طلب الصداقة')
    if (!error) setPeople(p => p.filter(x => x.id !== id))
  }
  async function answerRequest(id, accept) {
    const {error} = await supabase.from('friendships').update({status:accept?'accepted':'rejected'}).eq('id',id)
    if (error) setNotice(error.message); else loadSocial()
  }
  async function openChat(person) {
    setActive(person); setTab('chats')
    const uid = session.user.id
    const {data: mine, error: mineErr} = await supabase.from('conversation_members').select('conversation_id, conversations!inner(id,is_group,title,updated_at)').eq('user_id',uid)
    if (mineErr) { setNotice(mineErr.message); return }
    let found = null
    for (const item of mine || []) {
      const {data: members} = await supabase.from('conversation_members').select('user_id').eq('conversation_id',item.conversation_id)
      if (members?.length === 2 && members.some(m=>m.user_id===person.id)) { found = item.conversations; break }
    }
    if (!found) {
      const {data:newConv,error} = await supabase.from('conversations').insert({created_by:uid,is_group:false}).select().single()
      if (error) { setNotice(error.message); return }
      const {error:memberErr} = await supabase.from('conversation_members').insert([{conversation_id:newConv.id,user_id:uid},{conversation_id:newConv.id,user_id:person.id}])
      if (memberErr) { setNotice(memberErr.message); return }
      found = newConv
    }
    setConversation(found)
    const {data:msgs,error} = await supabase.from('messages').select('id,content,sender_id,created_at,media_url,media_type').eq('conversation_id',found.id).order('created_at')
    if (error) setNotice(error.message)
    setMessages(msgs || [])
    supabase.channel(`chat-${found.id}`).on('postgres_changes',{event:'INSERT',schema:'public',table:'messages',filter:`conversation_id=eq.${found.id}`},payload=>{
      setMessages(prev => prev.some(m=>m.id===payload.new.id)?prev:[...prev,payload.new])
    }).subscribe()
  }
  async function sendAttachment(file) {
    if (!file || !conversation) return
    if (file.size > 50 * 1024 * 1024) return setNotice('الحد الأقصى للملف 50MB')
    setMediaBusy(true)
    try {
      const ext = file.name.split('.').pop() || 'bin'
      const path = `${session.user.id}/${conversation.id}/${crypto.randomUUID()}.${ext}`
      const { error: uploadError } = await supabase.storage.from('chat-media').upload(path, file, { upsert: false })
      if (uploadError) throw uploadError
      const { data } = supabase.storage.from('chat-media').getPublicUrl(path)
      const kind = file.type.startsWith('image/') ? 'image' : file.type.startsWith('video/') ? 'video' : file.type.startsWith('audio/') ? 'audio' : 'file'
      const { error } = await supabase.from('messages').insert({
        conversation_id: conversation.id, sender_id: session.user.id,
        content: file.name, media_url: data.publicUrl, media_type: kind
      })
      if (error) throw error
    } catch (err) { setNotice(err.message || 'تعذر رفع الملف') }
    finally { setMediaBusy(false) }
  }
  async function startVoiceRecording() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      const recorder = new MediaRecorder(stream)
      recorderRef.current = recorder; chunksRef.current = []
      recorder.ondataavailable = e => { if (e.data.size) chunksRef.current.push(e.data) }
      recorder.onstop = async () => {
        stream.getTracks().forEach(t => t.stop())
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' })
        await sendAttachment(new File([blob], `voice-${Date.now()}.webm`, { type: blob.type }))
      }
      recorder.start(); setRecording(true)
    } catch { setNotice('اسمح باستخدام المايكروفون حتى تسجل رسالة صوتية') }
  }
  function stopVoiceRecording() {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
    setRecording(false)
  }
  async function installApp() {
    if (!installPrompt) return
    installPrompt.prompt()
    await installPrompt.userChoice
    setInstallPrompt(null)
  }
  async function sendMessage(e) {
    e.preventDefault()
    if (!draft.trim() || !conversation) return
    const content = draft.trim(); setDraft('')
    const {error} = await supabase.from('messages').insert({conversation_id:conversation.id,sender_id:session.user.id,content})
    if (error) { setNotice(error.message); setDraft(content) }
  }
  async function updateProfile(e) {
    e.preventDefault()
    const {error} = await supabase.from('profiles').update({display_name:fullName.trim()}).eq('id',session.user.id)
    if (error) setNotice(error.message); else {setNotice('تم تحديث الاسم');loadProfile()}
  }
  if (!isConfigured) return <SetupScreen />
  if (!session) return <main className="auth-wrap"><div className="auth-card"><Brand/><div className="auth-copy"><h1>{mode==='login'?'مرحباً بعودتك':'أنشئ حسابك في CODE'}</h1><p>مساحتك الخاصة للتواصل مع الأصدقاء.</p></div><form onSubmit={authenticate} className="auth-form">
    {mode==='register' && <><label>اسم العرض<input value={fullName} onChange={e=>setFullName(e.target.value)} placeholder="اسمك"/></label><label>اسم المستخدم<input required value={username} onChange={e=>setUsername(e.target.value)} placeholder="username"/></label></>}
    <label>البريد الإلكتروني<input required type="email" value={email} onChange={e=>setEmail(e.target.value)} placeholder="you@example.com"/></label>
    <label>كلمة المرور<input required minLength="8" type="password" value={password} onChange={e=>setPassword(e.target.value)} placeholder="8 أحرف على الأقل"/></label>
    <button className="primary wide" disabled={busy}>{busy?'يرجى الانتظار…':mode==='login'?'تسجيل الدخول':'إنشاء الحساب'}</button>
  </form><button className="link-btn" onClick={()=>{setMode(mode==='login'?'register':'login');setNotice('')}}>{mode==='login'?'ليس لديك حساب؟ أنشئ حساباً':'لديك حساب؟ سجّل الدخول'}</button>{notice&&<p className="notice">{notice}</p>}</div></main>
  return <div className="app-shell">
    <aside className={`sidebar ${mobileMenu?'show':''}`}><Brand compact/><div className="side-label">القائمة</div>
      <button className={`nav-item ${tab==='chats'?'selected':''}`} onClick={()=>{setTab('chats');setMobileMenu(false)}}><MessageCircle size={19}/> المحادثات</button>
      <button className={`nav-item ${tab==='friends'?'selected':''}`} onClick={()=>{setTab('friends');setMobileMenu(false)}}><Users size={19}/> الأصدقاء <span className="count">{requests.length||''}</span></button>
      <button className={`nav-item ${tab==='search'?'selected':''}`} onClick={()=>{setTab('search');setMobileMenu(false)}}><Search size={19}/> اكتشف أشخاصاً</button>
      <div className="side-bottom"><div className="mini-profile"><div className="avatar">{initials(profile?.display_name||profile?.username)}</div><div className="profile-text"><b>{profile?.display_name||profile?.username||'عضو CODE'}</b><small>@{profile?.username}</small></div><button title="تسجيل الخروج" onClick={logout}><LogOut size={17}/></button></div></div>
    </aside>
    <main className="main-area"><header className="topbar"><button className="icon-btn mobile-only" onClick={()=>setMobileMenu(!mobileMenu)}><Menu/></button><div><b>{tab==='chats'?'الرسائل':tab==='friends'?'الأصدقاء':'اكتشف أشخاصاً'}</b><small>CODE · تواصل بلا حدود</small></div><div className="top-actions"><span className="online-dot"/> متصل الآن {installPrompt && <button className="install-btn" onClick={installApp}>تثبيت CODE</button>}</div></header>
      {notice&&<div className="toast" onClick={()=>setNotice('')}>{notice}<button><X size={15}/></button></div>}
      <div className="workspace">
        {tab==='chats' && <><section className="chat-list"><div className="section-head"><h2>محادثاتك</h2><span>{friends.length}</span></div><div className="searchbox"><Search size={17}/><input placeholder="ابحث عن صديق…" value={query} onChange={e=>setQuery(e.target.value)} onKeyDown={e=>e.key==='Enter'&&searchPeople()}/></div>{friends.map(f=><button key={f.id} className={`friend-row ${active?.id===f.id?'active':''}`} onClick={()=>openChat(f)}><div className="avatar">{initials(f.display_name||f.username)}</div><div><b>{f.display_name||f.username}</b><small>@{f.username}</small></div><span className="presence"/></button>)}{!friends.length&&<div className="empty-small">لا توجد محادثات بعد.<br/>أضف أصدقاء للبدء.</div>}</section>
          <section className="chat-panel">{active&&conversation?<><div className="chat-head"><div className="avatar">{initials(active.display_name||active.username)}</div><div><b>{active.display_name||active.username}</b><small>@{active.username}</small></div><span className="spacer"/><ShieldCheck size={18}/></div><div className="messages">{messages.map(m=><div key={m.id} className={`message ${m.sender_id===session.user.id?'mine':''}`}>{m.media_url && m.media_type==='image' ? <img className="message-media" src={m.media_url} alt={m.content}/> : m.media_url && m.media_type==='video' ? <video className="message-media" controls src={m.media_url}/> : m.media_url && m.media_type==='audio' ? <audio controls src={m.media_url}/> : m.media_url ? <a href={m.media_url} target="_blank" rel="noreferrer">{m.content}</a> : <div>{m.content}</div>}<small>{stamp(m.created_at)}</small></div>)}{!messages.length&&<div className="empty-chat">ابدأ المحادثة برسالة لطيفة 👋</div>}<div ref={bottomRef}/></div><form className="composer" onSubmit={sendMessage}><label className="tool-btn" title="إرسال صورة أو فيديو أو ملف"><Paperclip size={19}/><input hidden type="file" accept="image/*,video/*,audio/*,.pdf,.doc,.docx" onChange={e=>{sendAttachment(e.target.files?.[0]);e.target.value=''}}/></label><input value={draft} onChange={e=>setDraft(e.target.value)} placeholder={mediaBusy?'جارٍ رفع الملف…':'اكتب رسالتك هنا…'} /><button type="button" className={`tool-btn ${recording?'recording':''}`} title={recording?'إيقاف التسجيل':'تسجيل رسالة صوتية'} onClick={recording?stopVoiceRecording:startVoiceRecording}>{recording?'■':'🎙'}</button><button className="send-btn" disabled={!draft.trim()}><Send size={18}/></button></form></>:<div className="welcome"><div className="welcome-logo"><MessageCircle size={38}/></div><h2>أهلاً بك في CODE</h2><p>اختر صديقاً من القائمة لبدء المحادثة.</p><span><Zap size={15}/> مساحة أصدقائك، بطريقتك</span></div>}</section></>}
        {tab==='friends'&&<section className="content-page"><div className="section-head"><div><h2>طلبات الصداقة</h2><p>راجع الطلبات الواردة إليك.</p></div><span>{requests.length}</span></div>{requests.map(r=><div className="request-row" key={r.id}><div className="avatar">{initials(r.profiles?.display_name||r.profiles?.username)}</div><div className="grow"><b>{r.profiles?.display_name||r.profiles?.username}</b><small>@{r.profiles?.username}</small></div><button className="accept" onClick={()=>answerRequest(r.id,true)}><Check size={17}/> قبول</button><button className="reject" onClick={()=>answerRequest(r.id,false)}><X size={17}/> رفض</button></div>)}{!requests.length&&<div className="empty-state">لا توجد طلبات صداقة جديدة.</div>}<div className="section-head gap-top"><div><h2>أصدقاؤك</h2><p>الأشخاص الذين تتواصل معهم.</p></div></div>{friends.map(f=><div className="request-row" key={f.id}><div className="avatar">{initials(f.display_name||f.username)}</div><div className="grow"><b>{f.display_name||f.username}</b><small>@{f.username}</small></div><button className="secondary" onClick={()=>openChat(f)}>مراسلة</button></div>)}</section>}
        {tab==='search'&&<section className="content-page"><h2>اكتشف أشخاصاً</h2><p>ابحث باستخدام اسم المستخدم.</p><form className="discover-form" onSubmit={searchPeople}><div className="searchbox"><Search size={18}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="مثال: rayfin"/></div><button className="primary">بحث</button></form>{people.map(p=><div className="request-row" key={p.id}><div className="avatar">{initials(p.display_name||p.username)}</div><div className="grow"><b>{p.display_name||p.username}</b><small>@{p.username}</small></div><button className="secondary" onClick={()=>addFriend(p.id)}><UserPlus size={17}/> إضافة</button></div>)}{!people.length&&<div className="empty-state">اكتب اسم مستخدم للعثور على أصدقائك.</div>}</section>}
      </div>
    </main>
  </div>
}

function Brand({compact=false}) { return <div className={`brand ${compact?'compact':''}`}><div className="brand-mark">C</div><div><b>CODE</b>{!compact&&<small>FRIENDS · CHAT · COMMUNITY</small>}</div></div> }
function SetupScreen(){return <main className="setup-wrap"><div className="setup-card"><Brand/><div className="setup-icon"><Settings size={25}/></div><h1>خطوة إعداد واحدة قبل التشغيل</h1><p>اربط المشروع بمشروع Supabase الخاص بك حتى تعمل الحسابات والرسائل فعلياً.</p><ol><li>أنشئ مشروعاً جديداً في Supabase.</li><li>نفّذ ملف <code>supabase/schema.sql</code> من SQL Editor.</li><li>انسخ <code>.env.example</code> إلى <code>.env</code> وأضف رابط المشروع ومفتاح anon/publishable.</li><li>شغّل الأوامر الموضحة في README.</li></ol><div className="notice">لا تضع مفتاح service_role في الواجهة أو في ملف .env الخاص بالمتصفح.</div></div></main>}
