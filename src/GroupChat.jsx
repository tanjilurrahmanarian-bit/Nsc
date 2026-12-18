import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { sb, clean } from './lib'

const VAPID_PUBLIC_KEY = "BASVDjCBFggXeiySieQn6-1ttVXyIs4VWdn-NOHpfCBZpG6ofUrERCJ6qJrJyEimcx4igEPM_yO7ydZeu3clNhg";
const decodeVapidKey = (value) => {
  const padding = "=".repeat((4 - value.length % 4) % 4);
  const raw = atob((value + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (char) => char.charCodeAt(0));
};
const asMessage = (row) => ({
  id: row.id,
  isMine: row.is_mine === true,
  author: row.author_label,
  text: row.content,
  replyTo: row.reply_to,
  replyAuthor: row.reply_author_label,
  replyText: row.reply_content,
  at: row.created_at,
})

export default function GroupChat({ token, onBack }) {
  const [messages, setMessages] = useState([])
  const [draft, setDraft] = useState('')
  const [reply, setReply] = useState(null)
  const [online, setOnline] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [pushEnabled, setPushEnabled] = useState(false)
  const [pushBusy, setPushBusy] = useState(false)
  const [pushSupported, setPushSupported] = useState(true)
  const [reporting, setReporting] = useState(null)
  const [reason, setReason] = useState('Inappropriate or harmful message')
  const channelRef = useRef(null)
  const bottomRef = useRef(null)
  const messagesContainerRef = useRef(null)
  const readTracked = useRef(new Set())
  const inputRef = useRef(null)
  const seen = useRef(new Set())

  useEffect(() => {
    const supported = typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && window.isSecureContext;
    setPushSupported(supported);
    if (!supported) return;
    navigator.serviceWorker.register("/sw.js").then(async (registration) => {
      const existing = await registration.pushManager.getSubscription();
      if (existing) {
        const { error: saveError } = await sb.rpc("save_group_push_subscription", { t: token, sub: existing.toJSON() });
        if (!saveError) setPushEnabled(true);
      }
    }).catch((err) => console.warn("Push setup unavailable", err));
  }, [token]);

  const togglePush = async () => {
    if (!pushSupported || pushBusy) return;
    setPushBusy(true);
    setError("");
    try {
      const permission = Notification.permission === "granted" ? "granted" : await Notification.requestPermission();
      if (permission !== "granted") throw new Error("Notification permission was not granted. Please allow notifications in browser settings.");
      const registration = await navigator.serviceWorker.register("/sw.js");
      const current = await registration.pushManager.getSubscription();
      if (current && pushEnabled) {
        await sb.rpc("delete_group_push_subscription", { t: token, ep: current.endpoint });
        await current.unsubscribe();
        setPushEnabled(false);
      } else {
        const subscription = current || await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeVapidKey(VAPID_PUBLIC_KEY),
        });
        const { error: saveError } = await sb.rpc("save_group_push_subscription", { t: token, sub: subscription.toJSON() });
        if (saveError) throw saveError;
        setPushEnabled(true);
      }
    } catch (err) {
      setError(err.message || "Could not enable notifications on this device.");
    } finally {
      setPushBusy(false);
    }
  };

  const addMessage = useCallback((row) => {
    const msg = asMessage(row)
    if (!msg.id || seen.current.has(msg.id)) return
    seen.current.add(msg.id)
    setMessages((current) => [...current, msg].sort((a, b) => new Date(a.at) - new Date(b.at)))
  }, [])

  useEffect(() => {
    let active = true
    const channel = sb.channel('nsc-anonymous-lobby', {
      config: { presence: { key: token }, broadcast: { self: false } },
    })
      .on('broadcast', { event: 'new-message' }, ({ payload }) => {
        if (active && payload?.message) addMessage(payload.message)
      })
      .on('presence', { event: 'sync' }, () => {
        if (active) setOnline(Object.keys(channel.presenceState()).length)
      })
      .subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
          await channel.track({ online_at: new Date().toISOString() })
          const { data, error: loadError } = await sb.rpc('get_group_messages', { t: token, lim: 80 })
          if (!active) return
          if (loadError) setError(loadError.message)
          else {
            const rows = (data || []).slice().reverse()
            rows.forEach((row) => { seen.current.add(row.id) })
            setMessages(rows.map(asMessage))
          }
        }
      })
    channelRef.current = channel
    return () => {
      active = false
      channelRef.current = null
      sb.removeChannel(channel)
    }
  }, [token, addMessage])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [messages])

  useEffect(() => {
    const container = messagesContainerRef.current
    if (!container || typeof IntersectionObserver === 'undefined') return
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting || entry.intersectionRatio < 0.6) return
        const id = entry.target.getAttribute('data-message-id')
        const msg = messages.find((item) => item.id === id)
        if (!id || !msg || msg.isMine || readTracked.current.has(id)) return
        readTracked.current.add(id)
        void sb.rpc('mark_group_message_read', { t: token, mid: id })
          .then(({ error: readError }) => {
            if (readError) {
              readTracked.current.delete(id)
              console.warn('Could not save group read receipt', readError)
            }
          })
      })
    }, { root: container, threshold: 0.6 })
    container.querySelectorAll('[data-message-id]').forEach((node) => observer.observe(node))
    return () => observer.disconnect()
  }, [messages, token])

  const send = async (event) => {
    event.preventDefault()
    const value = clean(draft.trim()).slice(0, 1000)
    if (!value || busy) return
    setBusy(true)
    setError('')
    try {
      const { data, error: sendError } = await sb.rpc('post_group_message', {
        t: token, body: value, reply_id: reply?.id || null,
      })
      if (sendError) throw sendError
      const row = Array.isArray(data) ? data[0] : data
      if (row) {
        addMessage({ ...row, isMine: true })
        void sb.functions.invoke("group-push-notify", { body: { t: token, message_id: row.id } })
          .then(({ error: pushError }) => { if (pushError) console.warn("Group push notification failed", pushError) })
        const channel = channelRef.current
        if (channel) {
          const result = await channel.send({ type: 'broadcast', event: 'new-message', payload: { message: { ...row, is_mine: false } } })
          if (result === 'error' || result === 'timed out') setError('Message saved, but live delivery may be delayed. Refresh to sync.')
        }
      }
      setDraft('')
      setReply(null)
      requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }))
    } catch (e) {
      setError(e.message || 'Could not send message.')
    } finally {
      setBusy(false)
    }
  }

  const report = async (event) => {
    event.preventDefault()
    if (!reporting) return
    const { error: reportError } = await sb.rpc('report_group_message', {
      t: token, mid: reporting.id, why: reason,
    })
    if (reportError) setError(reportError.message)
    else setError('Report sent to the admin team.')
    setReporting(null)
  }

  return (
    <div className="relative flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-[#07130f] text-[#e6f1eb]">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#102019] px-3 py-2.5 shadow-lg">
        <div className="flex min-w-0 items-center gap-2">
          <button type="button" onClick={onBack} aria-label="Back to personal chat" className="grid h-10 w-9 shrink-0 place-items-center rounded-xl text-xl text-[#d6e8dc] hover:bg-white/10">‹</button>
          <div className="grid h-10 w-10 place-items-center rounded-full bg-gradient-to-br from-emerald-400 to-cyan-500 text-2xl text-white">🌐</div>
          <div><h2 className="text-base font-bold tracking-tight text-[#eef8f1] sm:text-lg">NSC Anonymous Group</h2><p className="mt-0.5 text-xs text-[#9bb2a5]">A shared space for verified students</p></div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button type="button" onClick={togglePush} disabled={!pushSupported || pushBusy} title={!pushSupported ? "Push notifications are not supported in this browser" : "Turn group message notifications on or off"} className={`rounded-full border px-3 py-2 text-[11px] font-semibold transition ${pushEnabled ? "border-emerald-700 bg-emerald-950 text-emerald-200" : "border-white/10 bg-[#17251e] text-[#c0d2c6]"} disabled:opacity-40`}>
            {pushBusy ? "…" : pushEnabled ? "🔔 On" : "🔔 Enable"}
          </button>
          <span className="rounded-full border border-emerald-900 bg-emerald-950/70 px-3 py-1.5 text-xs font-semibold text-emerald-300">{online} online</span>
        </div>
      </header>
      <p className="shrink-0 border-b border-white/5 bg-[#102019] px-3 py-1.5 text-[10px] leading-4 text-[#a9c0b3] sm:text-xs sm:leading-5">Messages are visible to approved members and remain available when you return. When a message is visible on your screen, its read receipt is recorded. Only authorized NSC admins can see who viewed a message and access the related private student ID card for safety.</p>
      {error && <p role="status" className="mb-3 rounded-xl border border-amber-100 bg-amber-50 p-3 text-sm text-amber-800">{error}</p>}
      <div ref={messagesContainerRef} className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain bg-[radial-gradient(#183126_1px,transparent_1px)] [background-size:28px_28px] px-3 py-3 sm:px-5" aria-live="polite">
        {messages.length === 0 && <div className="grid min-h-48 place-items-center text-center"><div><div className="mb-2 text-3xl">👋</div><p className="text-sm font-semibold text-slate-700">Start the conversation</p><p className="mt-1 text-xs text-slate-400">Be respectful and keep personal details private.</p></div></div>}
        {messages.map((m) => <article key={m.id} data-message-id={m.id} className={`group-message w-fit max-w-[78%] rounded-2xl border border-emerald-300/10 px-3 py-2 shadow-sm ${m.isMine ? "ml-auto rounded-tr-md bg-[#176b53]" : "mr-auto rounded-tl-md bg-[#193329]"}`}>
          <div className="mb-1 flex items-center justify-between gap-2"><span className="text-xs font-bold text-emerald-300">{m.author}</span><time className="text-[10px] text-[#9bb2a5]">{new Date(m.at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</time></div>
          {m.replyText && <div className="mb-2 rounded-lg border-l-2 border-emerald-400 bg-[#10251c] px-3 py-2 text-xs text-[#b5c9bc]"><b>{m.replyAuthor || 'Anonymous'}:</b> {m.replyText}</div>}
          <p className="whitespace-pre-wrap break-words text-sm leading-5 text-[#eff8f2]">{m.text}</p>
          <div className="mt-2 flex justify-end gap-3"><button onClick={() => { setReply(m); inputRef.current?.focus() }} className="text-xs font-semibold text-emerald-300">Reply</button><button onClick={() => setReporting(m)} className="text-xs text-[#9bb2a5] hover:text-rose-300">Report</button></div>
        </article>)}
        <div ref={bottomRef} />
      </div>
      {reply && <div className="mt-2 flex shrink-0 items-center justify-between gap-2 rounded-xl bg-[#17372a] px-3 py-2 text-xs text-[#d5e9dc]"><span className="min-w-0 truncate">Replying to <b>{reply.author}</b>: {reply.text}</span><button onClick={() => setReply(null)} className="font-bold">✕</button></div>}
      <form onSubmit={send} className="mx-3 mt-2 mb-[max(8px,env(safe-area-inset-bottom))] flex shrink-0 items-center gap-2 rounded-full border border-emerald-300/15 bg-[#12271d] p-1.5 shadow-[0_8px_28px_rgba(0,0,0,.35)] focus-within:border-emerald-800 sm:mx-5">
        <input ref={inputRef} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1000} placeholder="Type a message" autoComplete="off" className="min-w-0 flex-1 rounded-full bg-[#081a12] px-4 py-3 text-base text-white outline-none placeholder:text-[#9bb5a5] sm:text-sm" aria-label="Write a group message" />
        <button type="submit" disabled={!draft.trim() || busy} onPointerDown={(e) => e.preventDefault()} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-gradient-to-br from-emerald-400 to-emerald-600 text-xl font-bold text-white shadow-md shadow-emerald-950/60 disabled:opacity-40">{busy ? '…' : '➤'}</button>
      </form>
      <p className="shrink-0 px-3 pb-2 text-center text-[10px] text-slate-500">Please don't share phone numbers, addresses, passwords or private documents.</p>
      {reporting && <div className="fixed inset-0 z-30 grid place-items-center bg-slate-950/50 p-4"><form onSubmit={report} className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl"><h3 className="text-lg font-bold">Report message</h3><p className="mt-1 text-sm text-slate-500">The admin team can review this message.</p><select value={reason} onChange={(e) => setReason(e.target.value)} className="mt-4 w-full rounded-xl border border-slate-200 p-3 text-sm"><option>Inappropriate or harmful message</option><option>Harassment or bullying</option><option>Sharing private information</option><option>Spam</option><option>Other safety concern</option></select><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setReporting(null)} className="rounded-xl px-4 py-2 text-sm text-slate-600">Cancel</button><button className="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white">Submit report</button></div></form></div>}
    </div>
  )
}
