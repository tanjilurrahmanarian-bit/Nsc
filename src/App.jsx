import { useCallback, useEffect, useState } from 'react'
import { sb, getToken } from './lib'
import Verify from './Verify'
import Chat from './Chat'
import GroupChat from './GroupChat'
import Admin from './Admin'
import VisitorTracker from './VisitorTracker'
import SocialHome from './SocialHome'

export default function App() {
  const isAdmin = window.location.pathname === '/admin' || window.location.pathname === '/admin/'
  return <><VisitorTracker />{isAdmin ? <Admin /> : <Main />}</>
}

function Main() {
  // Keep the chat layout inside the visible area when Android's keyboard opens.
  useEffect(() => {
    const viewport = window.visualViewport
    const updateHeight = () => {
      const height = viewport?.height || window.innerHeight
      document.documentElement.style.setProperty('--app-height', height + 'px')
    }
    updateHeight()
    viewport?.addEventListener('resize', updateHeight)
    viewport?.addEventListener('scroll', updateHeight)
    window.addEventListener('resize', updateHeight)
    return () => {
      viewport?.removeEventListener('resize', updateHeight)
      viewport?.removeEventListener('scroll', updateHeight)
      window.removeEventListener('resize', updateHeight)
      document.documentElement.style.removeProperty('--app-height')
    }
  }, [])

  const [token] = useState(getToken)
  const [status, setStatus] = useState('loading')
  const [online, setOnline] = useState(0)
  const [chatMode, setChatMode] = useState('personal')
  const [appMode, setAppMode] = useState('chat')
  const [statusError, setStatusError] = useState('')
  const refresh = useCallback(async () => {
    const { data, error } = await sb.rpc('get_status', { t: token })
    if (error) { setStatusError(error.message); setStatus('error'); return }
    setStatusError('')
    setStatus(data || 'none')
  }, [token])

  useEffect(() => {
    refresh()
    const channel = sb.channel('lobby', { config: { presence: { key: token } } })
      .on('presence', { event: 'sync' }, () => setOnline(Object.keys(channel.presenceState()).length))
      .subscribe(async (state) => {
        if (state === 'SUBSCRIBED') await channel.track({ online_at: new Date().toISOString() })
      })
    const poll = setInterval(refresh, 5000)
    return () => { clearInterval(poll); sb.removeChannel(channel) }
  }, [refresh, token])

  const done = () => { setStatus('pending'); refresh() }

  return (
    <main className={status === 'approved' ? "h-[var(--app-height,100dvh)] min-h-0 overflow-hidden bg-[#07130f] p-0 text-[#e6f1eb]" : "min-h-screen bg-[#f4f7fc] px-4 py-8 text-slate-900 sm:py-12"}>
      <div className={status === 'approved' ? (chatMode === 'group' ? "mx-auto flex h-[var(--app-height,100dvh)] min-h-0 w-full max-w-none flex-col overflow-hidden bg-[#07130f]" : "mx-auto flex h-[var(--app-height,100dvh)] min-h-0 w-full max-w-5xl flex-col overflow-hidden bg-[#07130f] md:px-3 md:py-3") : "mx-auto flex min-h-[80vh] max-w-5xl flex-col overflow-hidden rounded-[2rem] border border-white bg-white shadow-[0_24px_80px_-30px_rgba(23,54,100,.22)] md:flex-row"}>
        {status !== 'approved' && <section className="relative flex flex-col justify-between overflow-hidden bg-gradient-to-br from-[#10264d] via-[#173d76] to-[#2563a8] p-7 text-white md:w-[42%] md:p-10">
          <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full border border-white/10" />
          <div className="pointer-events-none absolute -bottom-32 -left-20 h-72 w-72 rounded-full border border-white/10" />
          <div className="relative">
            <div className="mb-12 flex items-center gap-3">
              <img src="/logo.svg" alt="Narsingdi Science College logo" className="block h-24 w-24 shrink-0 object-contain sm:h-28 sm:w-28" />
              <div><p className="font-semibold tracking-wide">NSC STRANGERS</p><p className="text-xs text-blue-100/70">Narsingdi Science College</p></div>
            </div>
            <p className="mb-3 text-xs font-semibold uppercase tracking-[.24em] text-blue-200">Your campus. Your community.</p>
            <h1 className="max-w-sm text-4xl font-semibold leading-[1.12] tracking-tight sm:text-5xl">Meet someone new, one chat at a time.</h1>
            <p className="mt-5 max-w-sm text-sm leading-7 text-blue-100/80">A simple space for verified NSC students to connect, share thoughts and make campus friendships.</p>
          </div>
          <div className="relative mt-12 flex items-center justify-between border-t border-white/15 pt-5 text-xs text-blue-100/75">
            <span>Student community, built for NSC</span>
            <span className="rounded-full bg-white/10 px-3 py-1.5">{online} online</span>
          </div>
        </section>}

        <section className={status === 'approved' ? (chatMode === 'group' ? "flex h-full min-h-0 flex-1 flex-col overflow-hidden p-0" : "flex min-h-0 flex-1 flex-col overflow-hidden p-3 pb-2 sm:p-5 md:min-h-0") : "flex min-h-[560px] flex-1 flex-col justify-center p-5 sm:p-9 md:p-12"}>
          {status === 'loading' && <div className="m-auto text-center"><div className="mx-auto mb-4 h-8 w-8 animate-spin rounded-full border-2 border-blue-100 border-t-blue-600" /><p className="text-sm text-slate-500">Checking your student status…</p></div>}
          {status === 'error' && <div className="m-auto max-w-sm text-center"><h2 className="text-xl font-semibold">Connection issue</h2><p className="mt-2 text-sm text-slate-500">{statusError}</p><button onClick={refresh} className="mt-5 rounded-xl bg-slate-900 px-5 py-3 text-sm font-medium text-white">Try again</button></div>}
          {status === 'none' && <Verify token={token} onDone={done} />}
          {status === 'rejected' && <Verify token={token} rejected onDone={done} />}
          {status === 'pending' && <div className="m-auto max-w-sm text-center"><div className="mx-auto mb-5 grid h-16 w-16 place-items-center rounded-2xl bg-amber-50 text-2xl">⌛</div><h2 className="text-2xl font-semibold">Request under review</h2><p className="mt-3 text-sm leading-6 text-slate-500">Your student card has been submitted. Once an NSC admin approves it, you can start connecting with other students.</p><p className="mt-6 text-xs text-slate-400">This page updates automatically.</p></div>}
          {status === 'approved' && (appMode === 'social' ? <SocialHome onLegacyChat={() => setAppMode('chat')} /> : (chatMode === 'group' ? <GroupChat token={token} onBack={() => setChatMode('personal')} /> : <>
<header className="mb-3 flex shrink-0 items-center gap-3 rounded-2xl border border-white/10 bg-[#102019] px-3 py-2.5">
              <img src="/logo.svg" alt="Narsingdi Science College logo" className="h-12 w-12 shrink-0 object-contain" />
              <div className="min-w-0">
                <p className="truncate text-sm font-bold tracking-wide text-[#e6f1eb]">NSC STRANGERS</p>
                <p className="truncate text-xs text-[#9bb2a5]">Narsingdi Science College</p>
              </div>
              <div className="ml-auto flex shrink-0 flex-col items-end gap-1">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-900/70 bg-emerald-950/60 px-2.5 py-1 text-[11px] font-semibold text-emerald-300"><span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />{online} active</span>
                <span className="rounded-full bg-white/10 px-2.5 py-1 text-[11px] text-[#b9d0c3]">NSC</span>
              </div>
            </header>
            <div className="mb-3 grid shrink-0 grid-cols-2 gap-2 rounded-2xl border border-white/5 bg-[#102019] p-1.5">
              <button onClick={() => setChatMode('personal')} className={`rounded-xl px-3 py-3 text-sm font-semibold transition ${chatMode === 'personal' ? 'bg-[#e4f0e9] text-[#102019] shadow-sm' : 'text-[#9bb2a5]'}`}>💬 Personal Chat</button>
              <button onClick={() => setChatMode('group')} className={`rounded-xl px-3 py-3 text-sm font-semibold transition ${chatMode === 'group' ? 'bg-[#e4f0e9] text-[#102019] shadow-sm' : 'text-[#9bb2a5]'}`}>🌐 Anonymous Group</button>
            </div>
            <div className="mb-2 flex justify-end"><button onClick={() => setAppMode('social')} className="rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white">✨ Open NSC Social</button></div>
            <Chat token={token} online={online} />
          </>))}
        </section>
      </div>
      {status !== 'approved' && <p className="mx-auto mt-5 max-w-5xl text-center text-xs text-slate-400">Please be respectful. Never share passwords, private contact details or sensitive information with strangers.</p>}
    </main>
  )
}
