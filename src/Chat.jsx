import { useCallback, useEffect, useRef, useState } from 'react'
import { sb, clean } from './lib'

export default function Chat({ token, online = 0 }) {
  const [batchOnly, setBatchOnly] = useState(false)
  const [pageOpen, setPageOpen] = useState(false)
  const [phase, setPhase] = useState('idle')
  const [room, setRoom] = useState(null)
  const [partner, setPartner] = useState(null)
  const [messages, setMessages] = useState([])
  const [draft, setDraft] = useState('')
  const [typing, setTyping] = useState(false)
  const [error, setError] = useState('')
  const [reportOpen, setReportOpen] = useState(false)
  const [reportReason, setReportReason] = useState('Inappropriate messages')
  const [sending, setSending] = useState(false)
  const channelRef = useRef(null)
  const typingTimer = useRef(null)
  const bottomRef = useRef(null)
  const inputRef = useRef(null)
  const queueId = useRef(null)

  const leave = useCallback(async () => {
    if (queueId.current) await sb.rpc('leave_queue', { qid: queueId.current })
    if (channelRef.current) await sb.removeChannel(channelRef.current)
    channelRef.current = null
    queueId.current = null
    setRoom(null); setPartner(null); setMessages([]); setDraft(''); setPhase('idle'); setTyping(false)
  }, [])

  const find = async () => {
    setPageOpen(true)
    setError('')
    setPhase('searching')
    const qid = crypto.randomUUID()
    queueId.current = qid
    const { data, error: matchError } = await sb.rpc('join_queue', { t: token, qid, ob: batchOnly })
    if (matchError) { setError(matchError.message); setPhase('idle'); return }
    const match = Array.isArray(data) ? data[0] : data
    if (match?.r_room) {
      const waitingChannel = sb.channel(`q:${match.r_other}`)
      try {
        await new Promise((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error('Match notification timed out')), 8000)
          waitingChannel.subscribe((state) => {
            if (state === 'SUBSCRIBED') { clearTimeout(timeout); resolve() }
            else if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') {
              clearTimeout(timeout); reject(new Error(`Realtime status: ${state}`))
            }
          })
        })
        await waitingChannel.send({ type: 'broadcast', event: 'matched', payload: { room: match.r_room, other: qid } })
        await startRoom(match.r_room, match.r_other)
      } catch (e) {
        setError(e.message || 'Could not connect. Please try again.')
        setPhase('idle')
      } finally {
        await sb.removeChannel(waitingChannel)
      }
      return
    }
    const channel = sb.channel(`q:${qid}`)
      .on('broadcast', { event: 'matched' }, ({ payload }) => startRoom(payload.room, payload.other))
      .subscribe()
    channelRef.current = channel
    setPhase('waiting')
  }

  const startRoom = async (roomId, other) => {
    if (channelRef.current) await sb.removeChannel(channelRef.current)
    queueId.current = null
    setRoom(roomId); setPartner(other); setMessages([]); setPhase('chatting')
    const channel = sb.channel(`room:${roomId}`, { config: { broadcast: { self: false } } })
      .on('broadcast', { event: 'message' }, ({ payload }) => setMessages((m) => [...m, payload]))
      .on('broadcast', { event: 'typing' }, ({ payload }) => setTyping(payload.token !== token))
      .on('broadcast', { event: 'left' }, () => { setError('The other student has left the chat.'); leave() })
      .subscribe()
    channelRef.current = channel
  }

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }) }, [messages, typing])
  useEffect(() => () => { if (typingTimer.current) clearTimeout(typingTimer.current) }, [])

  const send = async (event) => {
    event.preventDefault()
    const value = draft.trim()
    if (!value || !channelRef.current || phase !== 'chatting' || sending) return
    const payload = { token, text: clean(value).slice(0, 500), at: Date.now() }
    setSending(true)
    try {
      const { error: saveError } = await sb.rpc('save_private_chat_message', { t: token, rid: room, body: payload.text })
      if (saveError) throw saveError
      const result = await channelRef.current.send({ type: 'broadcast', event: 'message', payload })
      if (result === 'error' || result === 'timed out') throw new Error('Message saved for admin safety review, but delivery failed. Please try again.')
      setMessages((m) => [...m, payload])
      setDraft('')
      // Keep the mobile text field focused so the on-screen keyboard stays open.
      requestAnimationFrame(() => inputRef.current?.focus({ preventScroll: true }))
    } catch (e) {
      setError(e.message || 'Message could not be sent.')
    } finally {
      setSending(false)
    }
  }

  const onDraft = (value) => {
    setDraft(value)
    if (channelRef.current) channelRef.current.send({ type: 'broadcast', event: 'typing', payload: { token } })
    if (typingTimer.current) clearTimeout(typingTimer.current)
    typingTimer.current = setTimeout(() => setTyping(false), 1200)
  }

  const report = async (event) => {
    event.preventDefault()
    if (!room) return
    const { error: reportError } = await sb.from('reports').insert({
      room,
      reason: reportReason,
      last_messages: messages.slice(-6).map((m) => ({ text: m.text, at: m.at })),
    })
    if (reportError) { setError(reportError.message); return }
    setReportOpen(false)
    setError('Report submitted. Thank you for helping keep the community safer.')
    await leave()
  }

  const next = async () => {
    if (channelRef.current) await channelRef.current.send({ type: 'broadcast', event: 'left', payload: {} })
    await leave()
    find()
  }

  return (
    <div className={pageOpen ? "fixed inset-0 z-50 flex h-[100dvh] min-h-0 w-screen max-w-none flex-col overflow-hidden bg-[#07130f] text-[#e6f1eb]" : "relative flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[#07130f] text-[#e6f1eb] sm:rounded-[28px] sm:border sm:border-emerald-950"}>
      <div className={pageOpen ? "flex shrink-0 items-center justify-between gap-2 border-b border-white/10 bg-[#102019] px-3 py-2.5 shadow-lg" : "mb-3 flex shrink-0 items-center justify-between gap-3 rounded-[22px] border border-white/5 bg-[#102019] px-4 py-3 shadow-lg"}>
        <div className="flex min-w-0 items-center gap-2">
          {pageOpen && <button type="button" onClick={async () => { await leave(); setPageOpen(false) }} aria-label="Back to NSC Strangers" className="grid h-10 w-9 shrink-0 place-items-center rounded-xl text-2xl text-[#d6e8dc] hover:bg-white/10">‹</button>}
          <div className="grid h-12 w-12 place-items-center rounded-full bg-gradient-to-br from-emerald-400 to-rose-400 text-2xl text-white">✦</div>
          <div><h2 className="text-base font-bold tracking-tight text-[#eef8f1] sm:text-lg">Chatting with a stranger</h2><div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#9bb2a5]"><span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-emerald-400" /> Connected · NSC verified</span><span className="rounded-full border border-emerald-900/70 bg-emerald-950/60 px-2 py-1 text-[11px] font-semibold text-emerald-300">{online} active now</span></div></div>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-100 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-700"><span className="h-1.5 w-1.5 rounded-full bg-emerald-500" /> Verified</span>
      </div>
      {error && <p role="status" className="mb-3 rounded-xl border border-amber-100 bg-amber-50 p-3 text-sm text-amber-800">{error}</p>}
      {phase === 'idle' && <div className={pageOpen ? "min-h-0 flex-1 overflow-y-auto overscroll-contain bg-gradient-to-br from-blue-50 via-white to-indigo-50 p-4 sm:p-8" : "min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-3xl border border-blue-100 bg-gradient-to-br from-blue-50 via-white to-indigo-50 p-4 shadow-sm sm:p-8"}>
        <div className="mb-3 grid h-12 w-12 place-items-center rounded-2xl bg-white text-2xl shadow-sm sm:mb-5 sm:h-14 sm:w-14 sm:text-3xl">✨</div>
        <p className="mb-3 rounded-xl border border-amber-200 bg-amber-50 p-2.5 text-[11px] leading-4 text-amber-900 sm:p-3 sm:text-xs sm:leading-5">Privacy notice: messages in personal chats are saved for safety review. Only authorized NSC admins can access chat records and the related student verification ID card. Other students cannot view these records.</p><p className="text-[10px] font-bold uppercase tracking-[.14em] text-blue-700 sm:text-xs sm:tracking-[.18em]">Your next conversation starts here</p>
        <h3 className="mt-1 text-xl font-bold tracking-tight text-slate-900 sm:mt-2 sm:text-2xl">Ready to meet someone?</h3><p className="mt-1 max-w-sm text-xs leading-5 text-slate-600 sm:mt-2 sm:text-sm sm:leading-6">We'll pair you with another verified student. Keep things kind, respectful and safe. You can leave whenever you want.</p>
        <label className="mt-3 flex items-center gap-3 rounded-xl border border-slate-200 bg-white/80 p-2.5 text-xs text-slate-700 sm:mt-6 sm:p-3 sm:text-sm"><input type="checkbox" checked={batchOnly} onChange={(e) => setBatchOnly(e.target.checked)} className="h-4 w-4 accent-blue-700" /> Match within my batch only</label>
        <button onClick={find} className="mt-3 w-full rounded-xl bg-blue-700 py-3 font-semibold text-white shadow-lg shadow-blue-700/15 hover:bg-blue-800 sm:mt-4 sm:py-3.5">Find a stranger <span aria-hidden="true">→</span></button>
      </div>}
      {(phase === 'searching' || phase === 'waiting') && <div className="my-auto rounded-3xl border border-slate-200 bg-slate-50 px-6 py-14 text-center"><div className="mx-auto mb-5 h-12 w-12 animate-spin rounded-full border-[3px] border-blue-100 border-t-blue-700" /><h3 className="text-lg font-bold text-slate-900">{phase === 'searching' ? 'Finding a match…' : 'Waiting for another student…'}</h3><p className="mt-2 text-sm text-slate-500">Keep this page open. You can cancel any time.</p><button onClick={leave} className="mt-6 rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-100">Cancel search</button></div>}
      {phase === 'chatting' && <>
        <div className="mb-2 flex shrink-0 items-center justify-between px-2"><p className="text-xs text-[#81998c]">You are now chatting with a stranger. Say hi!</p><button onClick={() => setReportOpen(true)} className="rounded-lg px-3 py-1.5 text-xs text-[#a8bdb1] hover:bg-white/5">•••</button></div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain rounded-2xl border border-white/[0.04] bg-[radial-gradient(#183126_1px,transparent_1px)] [background-size:28px_28px] p-3 sm:p-4" aria-live="polite">
          {messages.length === 0 && <div className="grid min-h-48 place-items-center text-center"><div><div className="mb-2 text-3xl">👋</div><p className="text-sm font-semibold text-slate-700">Say hello!</p><p className="mt-1 text-xs text-slate-400">Your conversation starts here.</p></div></div>}
          {messages.map((m, i) => <div key={`${m.at}-${i}`} className={`flex ${m.token === token ? 'justify-end' : 'justify-start'}`}><div className={`max-w-[86%] rounded-2xl px-4 py-2.5 text-sm leading-6 shadow-sm ${m.token === token ? 'rounded-br-md bg-[#176b53] text-white' : 'rounded-bl-md border border-white/10 bg-[#17251e] text-[#e0ebe4]'}`}>{m.text}<p className={`mt-1 text-[10px] ${m.token === token ? 'text-blue-100' : 'text-slate-400'}`}>{new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</p></div></div>)}
          {typing && <p className="px-2 text-xs text-slate-400">Stranger is typing…</p>}<div ref={bottomRef} />
        </div>
        <form onSubmit={send} className="mt-3 flex shrink-0 items-center gap-2 rounded-full border border-white/[0.06] bg-[#102019] p-2 shadow-lg focus-within:border-emerald-800">
          <button type="button" onClick={next} className="shrink-0 rounded-full bg-[#e4f0e9] px-5 py-3 text-sm font-bold text-[#102019]">Next</button><input ref={inputRef} value={draft} onChange={(e) => onDraft(e.target.value)} maxLength={500} placeholder="Type a message" autoComplete="off" className="min-w-0 flex-1 rounded-full bg-[#0a1711] px-4 py-3 text-base text-[#e8f1eb] outline-none placeholder:text-[#71877a] sm:text-sm" aria-label="Write a message" />
          <button type="submit" disabled={!draft.trim() || sending} onPointerDown={(e) => e.preventDefault()} className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#176b53] text-lg font-bold text-white disabled:opacity-40">{sending ? '…' : '➤'}</button>
        </form>
        <div className="mt-2 flex shrink-0 items-center justify-between px-2 pb-1 text-[10px] text-[#647c6e]"><span>Keep it kind · Keep it anonymous</span><button onClick={leave} className="font-medium text-[#91a99a] hover:text-rose-300">Leave chat</button></div>
      </>}
      {reportOpen && <div className="fixed inset-0 z-20 grid place-items-center bg-slate-950/50 p-4 backdrop-blur-sm"><form onSubmit={report} className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-2xl"><h3 className="text-lg font-bold">Report this chat</h3><p className="mt-1 text-sm text-slate-500">Share a reason so the admin can review it.</p><select value={reportReason} onChange={(e) => setReportReason(e.target.value)} className="mt-4 w-full rounded-xl border border-slate-200 p-3 text-sm"><option>Inappropriate messages</option><option>Harassment or bullying</option><option>Sharing personal information</option><option>Other safety concern</option></select><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setReportOpen(false)} className="rounded-xl px-4 py-2 text-sm font-medium text-slate-600">Cancel</button><button className="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white">Submit report</button></div></form></div>}
    </div>
  )
}