import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { sb, clean } from './lib'

const asMessage = (row) => ({
  id: row.id,
  author: row.author_label,
  text: row.content,
  replyTo: row.reply_to,
  replyAuthor: row.reply_author_label,
  replyText: row.reply_content,
  at: row.created_at,
})

export default function GroupChat({ token }) {
  const [messages, setMessages] = useState([])
  const [draft, setDraft] = useState('')
  const [reply, setReply] = useState(null)
  const [online, setOnline] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reporting, setReporting] = useState(null)
  const [reason, setReason] = useState('Inappropriate or harmful message')
  const channelRef = useRef(null)
  const bottomRef = useRef(null)
  const inputRef = useRef(null)
  const seen = useRef(new Set())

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
        addMessage(row)
        const channel = channelRef.current
        if (channel) {
          const result = await channel.send({ type: 'broadcast', event: 'new-message', payload: { message: row } })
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
    <div className="flex min-h-[560px] flex-1 flex-col">
      <header className="mb-4 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="grid h-12 w-12 place-items-center rounded-2xl bg-indigo-50 text-2xl">🌐</div>
          <div><p className="text-[11px] font-bold uppercase tracking-[.18em] text-indigo-700">NSC community room</p><h2 className="text-2xl font-bold tracking-tight">Anonymous Group</h2><p className="text-xs text-slate-500">Everyone here is an approved student</p></div>
        </div>
        <span className="rounded-full border border-emerald-100 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700">{online} online</span>
      </header>
      <p className="mb-3 rounded-xl border border-indigo-100 bg-indigo-50/70 px-3 py-2 text-xs leading-5 text-indigo-900">Messages are visible to all approved members and remain available when you return. Your real identity and student ID are hidden from other students, but authorized NSC admins can review messages and the related verification ID card for safety.</p>
      {error && <p role="status" className="mb-3 rounded-xl border border-amber-100 bg-amber-50 p-3 text-sm text-amber-800">{error}</p>}
      <div className="min-h-[300px] flex-1 space-y-3 overflow-y-auto overscroll-contain rounded-2xl border border-slate-100 bg-slate-50/80 p-3 sm:p-4" aria-live="polite">
        {messages.length === 0 && <div className="grid min-h-48 place-items-center text-center"><div><div className="mb-2 text-3xl">👋</div><p className="text-sm font-semibold text-slate-700">Start the conversation</p><p className="mt-1 text-xs text-slate-400">Be respectful and keep personal details private.</p></div></div>}
        {messages.map((m) => <article key={m.id} className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          <div className="mb-1 flex items-center justify-between gap-2"><span className="text-xs font-bold text-indigo-700">{m.author}</span><time className="text-[10px] text-slate-400">{new Date(m.at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}</time></div>
          {m.replyText && <div className="mb-2 rounded-lg border-l-2 border-indigo-300 bg-slate-50 px-3 py-2 text-xs text-slate-500"><b>{m.replyAuthor || 'Anonymous'}:</b> {m.replyText}</div>}
          <p className="whitespace-pre-wrap break-words text-sm leading-6 text-slate-700">{m.text}</p>
          <div className="mt-2 flex justify-end gap-3"><button onClick={() => { setReply(m); inputRef.current?.focus() }} className="text-xs font-semibold text-indigo-700">Reply</button><button onClick={() => setReporting(m)} className="text-xs text-slate-400 hover:text-red-600">Report</button></div>
        </article>)}
        <div ref={bottomRef} />
      </div>
      {reply && <div className="mt-2 flex items-center justify-between gap-2 rounded-xl bg-indigo-50 px-3 py-2 text-xs text-indigo-900"><span className="min-w-0 truncate">Replying to <b>{reply.author}</b>: {reply.text}</span><button onClick={() => setReply(null)} className="font-bold">✕</button></div>}
      <form onSubmit={send} className="mt-3 flex items-center gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-sm focus-within:border-indigo-300 focus-within:ring-4 focus-within:ring-indigo-50">
        <input ref={inputRef} value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={1000} placeholder="Write to everyone…" autoComplete="off" className="min-w-0 flex-1 bg-transparent px-2 py-2 text-base outline-none placeholder:text-slate-400 sm:text-sm" aria-label="Write a group message" />
        <button type="submit" disabled={!draft.trim() || busy} onPointerDown={(e) => e.preventDefault()} className="grid h-11 min-w-11 place-items-center rounded-xl bg-indigo-700 px-4 text-sm font-semibold text-white disabled:opacity-40">{busy ? '…' : 'Send'}</button>
      </form>
      <p className="mt-2 text-center text-[10px] text-slate-400">Please don't share phone numbers, addresses, passwords or private documents.</p>
      {reporting && <div className="fixed inset-0 z-30 grid place-items-center bg-slate-950/50 p-4"><form onSubmit={report} className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl"><h3 className="text-lg font-bold">Report message</h3><p className="mt-1 text-sm text-slate-500">The admin team can review this message.</p><select value={reason} onChange={(e) => setReason(e.target.value)} className="mt-4 w-full rounded-xl border border-slate-200 p-3 text-sm"><option>Inappropriate or harmful message</option><option>Harassment or bullying</option><option>Sharing private information</option><option>Spam</option><option>Other safety concern</option></select><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setReporting(null)} className="rounded-xl px-4 py-2 text-sm text-slate-600">Cancel</button><button className="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white">Submit report</button></div></form></div>}
    </div>
  )
}
