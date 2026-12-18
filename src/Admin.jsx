import { useCallback, useEffect, useRef, useState } from 'react'
import { sb, notify } from './lib'
import VisitorAnalytics from './VisitorAnalytics'

export default function Admin() {
  const [session, setSession] = useState(null)
  const authCheckRef = useRef(0)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [items, setItems] = useState([])
  const [socialProfiles, setSocialProfiles] = useState([])
  const [socialOcrReviews, setSocialOcrReviews] = useState([])
  const [reports, setReports] = useState([])
  const [groupReports, setGroupReports] = useState([])
  const [chatLogs, setChatLogs] = useState([])
  const [groupReads, setGroupReads] = useState([])
  const [expandedReads, setExpandedReads] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [tab, setTab] = useState('requests')
  const [preview, setPreview] = useState(null)
  const [previewBusy, setPreviewBusy] = useState(false)

  const load = useCallback(async () => {
    if (!session || session.user?.app_metadata?.role !== 'admin') return
    setLoading(true); setError('')
    const [{ data: v, error: ve }, { data: r, error: re }, { data: gr, error: gre }, { data: logs, error: le }, { data: reads, error: readError }, { data: profiles, error: profileError }, { data: ocrReviews, error: ocrError }] = await Promise.all([
      sb.from('verifications').select('*').order('created_at', { ascending: false }),
      sb.from('reports').select('*').order('created_at', { ascending: false }),
      sb.from('group_reports').select('*').order('created_at', { ascending: false }),
      sb.rpc('admin_get_chat_logs'),
      sb.rpc('admin_get_group_message_reads'),
      sb.from('social_profiles').select('user_id,full_name,username,bio,college_id,batch,student_id_card_path,verification_status,created_at').order('created_at', { ascending: false }),
      sb.from('social_id_ocr_reviews').select('user_id,extracted_text,ocr_status,confidence,completed_at'),
    ])
    if (ve || re || gre || le || readError || profileError || ocrError) setError(ve?.message || re?.message || gre?.message || le?.message || readError?.message || profileError?.message || ocrError?.message)
    setItems(v || []); setReports(r || []); setGroupReports(gr || []); setChatLogs(logs || []); setGroupReads(reads || []); setSocialProfiles(profiles || []); setSocialOcrReviews(ocrReviews || []); setLoading(false)
  }, [session])

  useEffect(() => {
    let active = true

    const validateSession = async (nextSession) => {
      const checkId = ++authCheckRef.current
      if (!nextSession) {
        if (active && checkId === authCheckRef.current) setSession(null)
        return
      }

      // Verify the identity and trusted app_metadata claim with Supabase,
      // rather than trusting a cached session or user-editable user_metadata.
      const { data, error: userError } = await sb.auth.getUser()
      if (!active || checkId !== authCheckRef.current) return

      const verifiedUser = data?.user
      if (
        userError ||
        !verifiedUser ||
        verifiedUser.id !== nextSession.user?.id ||
        verifiedUser.app_metadata?.role !== 'admin'
      ) {
        setSession(null)
        setError('This account does not have the NSC admin role. Use an authorized admin account.')
        return
      }

      setError('')
      setSession(nextSession)
    }

    sb.auth.getSession().then(({ data, error: sessionError }) => {
      if (sessionError) {
        setSession(null)
        setError(sessionError.message)
        return
      }
      void validateSession(data.session)
    })

    const { data: listener } = sb.auth.onAuthStateChange((_event, nextSession) => {
      // Defer the network verification until after the auth callback returns.
      Promise.resolve().then(() => validateSession(nextSession))
    })

    return () => {
      active = false
      authCheckRef.current += 1
      listener.subscription.unsubscribe()
    }
  }, [])

  useEffect(() => { load() }, [load])

  const login = async (event) => {
    event.preventDefault(); setError('')
    const { data, error: authError } = await sb.auth.signInWithPassword({ email, password })
    if (authError) { setError(authError.message); return }
    if (data.user?.app_metadata?.role !== 'admin') {
      setSession(null)
      setError('This account does not have the NSC admin role.')
      return
    }
    setSession(data.session)
  }

  const decide = async (item, decision) => {
    setError('')
    const { error: updateError } = await sb.from('verifications').update({ status: decision }).eq('id', item.id)
    if (updateError) { setError(updateError.message); return }
    setPreview(null)
    try { await notify(item.device_token) } catch (e) { setError(`Decision saved, but notification failed: ${e.message}`) }
    load()
  }

  const showSocialCard = async (profile) => {
    if (!profile.student_id_card_path) { setError('Student ID card has not been submitted yet.'); return }
    setError(''); setPreviewBusy(true); setPreview({ item: { batch: profile.batch || profile.full_name }, url: null })
    const { data, error: imageError } = await sb.storage.from('social-id-cards').createSignedUrl(profile.student_id_card_path, 120)
    if (imageError) { setPreview(null); setError(`Could not open private student ID card: ${imageError.message}`) }
    else setPreview({ item: { batch: profile.batch || profile.full_name }, url: data.signedUrl })
    setPreviewBusy(false)
  }

  const decideSocial = async (userId, decision) => {
    setError('')
    const { error: updateError } = await sb.from('social_profiles').update({ verification_status: decision }).eq('user_id', userId)
    if (updateError) { setError(updateError.message); return }
    await load()
  }

  const showCard = async (item) => {
    if (!item.image_path) { setError('No ID card image is attached to this request.'); return }
    setError('')
    setPreviewBusy(true)
    setPreview({ item, url: null })
    const { data, error: imageError } = await sb.storage.from('id-cards').createSignedUrl(item.image_path, 120)
    if (imageError) {
      setPreview(null)
      setError(`Could not load the private ID image: ${imageError.message}`)
    } else {
      setPreview({ item, url: data.signedUrl })
    }
    setPreviewBusy(false)
  }

  if (!session) return <main className="grid min-h-screen place-items-center bg-slate-100 p-4"><form onSubmit={login} className="w-full max-w-sm rounded-3xl bg-white p-7 shadow-xl"><div className="mb-6"><p className="text-xs font-semibold uppercase tracking-[.2em] text-blue-700">NSC Strangers</p><h1 className="mt-2 text-2xl font-semibold">Admin sign in</h1><p className="mt-1 text-sm text-slate-500">Authorized administrators only.</p></div><label className="mb-1 block text-sm font-medium">Email</label><input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="mb-4 w-full rounded-xl border p-3 text-sm" /><label className="mb-1 block text-sm font-medium">Password</label><input type="password" required value={password} onChange={(e) => setPassword(e.target.value)} className="w-full rounded-xl border p-3 text-sm" />{error && <p className="mt-3 text-sm text-red-600">{error}</p>}<button className="mt-5 w-full rounded-xl bg-slate-900 py-3 text-sm font-medium text-white">Sign in</button><a href="/" className="mt-4 block text-center text-sm text-slate-500 underline">Back to website</a></form></main>

  return <main className="min-h-screen bg-slate-50 p-4 sm:p-8"><div className="mx-auto max-w-5xl"><header className="flex flex-wrap items-center justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-[.2em] text-blue-700">NSC Strangers</p><h1 className="mt-1 text-2xl font-semibold">Admin dashboard</h1><p className="text-sm text-slate-500">{session.user.email}</p></div><button onClick={() => sb.auth.signOut()} className="rounded-xl border bg-white px-4 py-2 text-sm">Sign out</button></header>
    <nav className="mt-7 flex gap-2"><button onClick={() => setTab('requests')} className={`rounded-xl px-4 py-2 text-sm ${tab === 'requests' ? 'bg-blue-700 text-white' : 'bg-white'}`}>Student requests ({items.filter(x => x.status === 'pending').length})</button><button onClick={() => setTab('socialProfiles')} className={`rounded-xl px-4 py-2 text-sm ${tab === 'socialProfiles' ? 'bg-blue-700 text-white' : 'bg-white'}`}>Social verification ({socialProfiles.filter(x => x.verification_status === 'pending').length})</button><button onClick={() => setTab('reports')} className={`rounded-xl px-4 py-2 text-sm ${tab === 'reports' ? 'bg-blue-700 text-white' : 'bg-white'}`}>Reports ({reports.length})</button><button onClick={() => setTab('groupReports')} className={`rounded-xl px-4 py-2 text-sm ${tab === 'groupReports' ? 'bg-blue-700 text-white' : 'bg-white'}`}>Group reports ({groupReports.length})</button><button onClick={() => setTab('chatLogs')} className={`rounded-xl px-4 py-2 text-sm ${tab === 'chatLogs' ? 'bg-blue-700 text-white' : 'bg-white'}`}>Chat logs ({chatLogs.length})</button><button onClick={() => setTab('visitors')} className={`rounded-xl px-4 py-2 text-sm ${tab === 'visitors' ? 'bg-blue-700 text-white' : 'bg-white'}`}>Visitors</button><button onClick={load} className="ml-auto rounded-xl border bg-white px-4 py-2 text-sm">Refresh</button></nav>
    {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
    {loading && <p className="py-8 text-center text-sm text-slate-500">Loading…</p>}
    {tab === 'visitors' && <VisitorAnalytics />}
    {tab === 'socialProfiles' && <section className="mt-4 space-y-3">{socialProfiles.map((profile) => <article key={profile.user_id} className="rounded-2xl border border-slate-200 bg-white p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-semibold text-slate-900">{profile.full_name} <span className="font-normal text-slate-400">@{profile.username}</span></p><p className="mt-1 text-xs text-slate-500">{profile.college_id || 'College not set'}{profile.batch ? ` · ${profile.batch}` : ''}</p><p className="mt-1 text-xs text-slate-400">Applied {new Date(profile.created_at).toLocaleString()}</p></div><span className={`rounded-full px-3 py-1 text-xs ${profile.verification_status === 'verified' ? 'bg-emerald-50 text-emerald-700' : profile.verification_status === 'rejected' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}>{profile.verification_status}</span></div>{profile.bio && <p className="mt-3 text-sm text-slate-600">{profile.bio}</p>}{(() => { const review = socialOcrReviews.find(item => item.user_id === profile.user_id); return <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs font-bold uppercase tracking-wide text-slate-600">OCR review</p><span className={`rounded-full px-2 py-1 text-xs font-semibold ${review?.ocr_status === 'completed' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{review?.ocr_status || 'not_started / manual review'}</span></div>{review?.confidence != null && <p className="mt-1 text-xs text-slate-500">OCR confidence: {review.confidence}%</p>}<pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-white p-3 text-xs text-slate-700">{review?.extracted_text || 'No readable text extracted. Please inspect the original ID card manually.'}</pre><p className="mt-2 text-[11px] text-slate-500">OCR is only an aid. Confirm the card image before accepting or rejecting.</p></div> })()}<div className="mt-4 flex flex-wrap gap-2">{profile.student_id_card_path && <button onClick={() => showSocialCard(profile)} className="rounded-lg border border-blue-200 px-4 py-2 text-sm font-semibold text-blue-700">View private student ID</button>}{!profile.student_id_card_path && <span className="text-xs font-medium text-amber-700">Student ID not submitted</span>}{profile.verification_status !== 'verified' && <button disabled={!profile.student_id_card_path} onClick={() => decideSocial(profile.user_id, 'verified')} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-40">Fully Accept</button>}{profile.verification_status !== 'rejected' && <button onClick={() => decideSocial(profile.user_id, 'rejected')} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white">Reject</button>}</div></article>)}{!socialProfiles.length && !loading && <p className="rounded-2xl bg-white p-8 text-center text-sm text-slate-500">No social profiles submitted yet.</p>}</section>}
    {tab === 'requests' && <section className="mt-4 space-y-3">{items.map((item) => <article key={item.id} className="rounded-2xl border border-slate-200 bg-white p-5"><div className="flex flex-wrap items-center justify-between gap-2"><div><p className="font-medium">{item.batch}</p><p className="text-xs text-slate-400">{new Date(item.created_at).toLocaleString()}</p></div><span className={`rounded-full px-3 py-1 text-xs ${item.status === 'approved' ? 'bg-emerald-50 text-emerald-700' : item.status === 'rejected' ? 'bg-red-50 text-red-700' : 'bg-amber-50 text-amber-700'}`}>{item.status}</span></div><div className="mt-3 flex flex-wrap gap-2">{item.image_path && <button onClick={() => showCard(item)} className="rounded-lg border px-3 py-2 text-sm">View ID card</button>}{item.status !== 'approved' && <button onClick={() => decide(item, 'approved')} className="rounded-lg bg-emerald-600 px-4 py-2 text-sm text-white">Approve</button>}{item.status !== 'rejected' && <button onClick={() => decide(item, 'rejected')} className="rounded-lg bg-red-600 px-4 py-2 text-sm text-white">Reject</button>}</div></article>)}{!items.length && !loading && <p className="rounded-2xl bg-white p-8 text-center text-sm text-slate-500">No student requests yet.</p>}</section>}
    {tab === 'chatLogs' && (
      <section className="mt-4 space-y-3">
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">Confidential admin-only records. Do not share screenshots or student ID-card details. Student ID images are opened through short-lived private links.</div>
        {chatLogs.map((log) => (
          <article key={log.message_id} className="rounded-2xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className={`rounded-full px-2.5 py-1 text-xs font-bold ${log.chat_type === 'Personal' ? 'bg-blue-50 text-blue-700' : 'bg-indigo-50 text-indigo-700'}`}>{log.chat_type} chat</span>
                <span className="text-sm font-semibold text-slate-800">{log.author_label}</span>
              </div>
              <time className="text-xs text-slate-400">{new Date(log.created_at).toLocaleString()}</time>
            </div>
            <p className="mt-3 whitespace-pre-wrap break-words rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{log.content}</p>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-slate-500">Batch: {log.batch || 'Not available'}{log.room_id ? ` · Room: ${log.room_id.slice(0,8)}` : ''}</div>
              {log.image_path && <button onClick={() => showCard({ batch: log.batch, image_path: log.image_path })} className="rounded-lg border border-blue-200 px-3 py-2 text-xs font-semibold text-blue-700">View student ID card</button>}
            </div>
            {log.chat_type === 'Group' && (
              <div className="mt-3 w-full border-t pt-3">
                <button onClick={() => setExpandedReads(expandedReads === log.message_id ? null : log.message_id)} className="rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-xs font-semibold text-indigo-800">Seen by {groupReads.filter((read) => read.message_id === log.message_id).length} · {expandedReads === log.message_id ? 'Hide viewers' : 'View readers'}</button>
                {expandedReads === log.message_id && (
                  <div className="mt-2 space-y-2 rounded-xl bg-slate-50 p-3">
                    {groupReads.filter((read) => read.message_id === log.message_id).map((read, index) => (
                      <div key={read.message_id + '-' + index} className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div><p className="font-semibold text-slate-800">{read.reader_label}</p><p className="text-slate-500">{read.reader_batch || 'Batch unavailable'} · Viewed {new Date(read.read_at).toLocaleString()}</p></div>
                        {read.reader_image_path && <button onClick={() => showCard({ batch: read.reader_batch, image_path: read.reader_image_path })} className="rounded-lg border border-blue-200 px-3 py-2 font-semibold text-blue-700">View ID card</button>}
                      </div>
                    ))}
                    {!groupReads.some((read) => read.message_id === log.message_id) && <p className="text-xs text-slate-500">No viewers recorded yet.</p>}
                  </div>
                )}
              </div>
            )}
          </article>
        ))}
        {!chatLogs.length && !loading && <p className="rounded-2xl bg-white p-8 text-center text-sm text-slate-500">No saved chat messages yet. New messages will appear here.</p>}
      </section>
    )}
    {tab === 'groupReports' && <section className="mt-4 space-y-3">{groupReports.map((report) => <article key={report.id} className="rounded-2xl border border-slate-200 bg-white p-5"><div className="flex flex-wrap items-center justify-between gap-2"><p className="font-medium">{report.reason}</p><p className="text-xs text-slate-400">{new Date(report.created_at).toLocaleString()}</p></div><p className="mt-3 rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{report.message_snapshot}</p><p className="mt-2 text-xs text-slate-400">Message ID: {report.message_id || 'deleted'}</p></article>)}{!groupReports.length && !loading && <p className="rounded-2xl bg-white p-8 text-center text-sm text-slate-500">No group reports yet.</p>}</section>}
    {tab === 'reports' && <section className="mt-4 space-y-3">{reports.map((report) => <article key={report.id} className="rounded-2xl border bg-white p-5"><div className="flex justify-between gap-3"><p className="font-medium">{report.reason}</p><p className="text-xs text-slate-400">{new Date(report.created_at).toLocaleString()}</p></div><div className="mt-3 space-y-2">{(report.last_messages || []).map((m, i) => <p key={i} className="rounded-lg bg-slate-50 p-2 text-sm text-slate-600">{m.text}</p>)}</div></article>)}{!reports.length && !loading && <p className="rounded-2xl bg-white p-8 text-center text-sm text-slate-500">No reports submitted.</p>}</section>}
  </div>
  {preview && <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4" role="dialog" aria-modal="true" aria-label="Student ID card preview" onClick={() => setPreview(null)}><div className="w-full max-w-3xl rounded-2xl bg-white p-4 shadow-2xl" onClick={(e) => e.stopPropagation()}><div className="mb-3 flex items-center justify-between gap-3"><div><h2 className="font-semibold">Student ID card</h2><p className="text-xs text-slate-500">{preview.item.batch} · Private admin preview</p></div><button onClick={() => setPreview(null)} className="rounded-lg border px-3 py-2 text-sm">Close</button></div>{previewBusy || !preview.url ? <div className="grid min-h-64 place-items-center text-sm text-slate-500">Loading secure image…</div> : <img src={preview.url} alt="Submitted student ID card" className="mx-auto max-h-[75vh] w-auto max-w-full rounded-lg object-contain" />}</div></div>}
  </main>
}
