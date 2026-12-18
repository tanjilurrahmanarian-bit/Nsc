import { useCallback, useEffect, useRef, useState } from 'react'
import { sb, clean } from './lib'

export default function Chat({ token }) {
  const [batchOnly, setBatchOnly] = useState(false)
  const [phase, setPhase] = useState('idle')
  const [room, setRoom] = useState(null)
  const [partner, setPartner] = useState(null)
  const [messages, setMessages] = useState([])
  const [draft, setDraft] = useState('')
  const [typing, setTyping] = useState(false)
  const [error, setError] = useState('')
  const [reportOpen, setReportOpen] = useState(false)
  const [reportReason, setReportReason] = useState('Inappropriate messages')
  const channelRef = useRef(null)
  const typingTimer = useRef(null)
  const bottomRef = useRef(null)
  const queueId = useRef(null)

  const leave = useCallback(async () => {
    if (queueId.current) await sb.rpc('leave_queue', { qid: queueId.current })
    if (channelRef.current) await sb.removeChannel(channelRef.current)
    channelRef.current = null
    queueId.current = null
    setRoom(null); setPartner(null); setMessages([]); setPhase('idle'); setTyping(false)
  }, [])

  const find = async () => {
    setError('')
    setPhase('searching')
    const qid = crypto.randomUUID()
    queueId.current = qid
    const { data, error: matchError } = await sb.rpc('join_queue', { t: token, qid, ob: batchOnly })
    if (matchError) { setError(matchError.message); setPhase('idle'); return }
    const match = Array.isArray(data) ? data[0] : data
    if (match?.r_room) {
      // Notify the student who was already waiting in their private queue channel.
      const waitingChannel = sb.channel(`q:${match.r_other}`)
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error('Match notification timed out')), 8000)
        waitingChannel.subscribe((state) => {
          if (state === 'SUBSCRIBED') { clearTimeout(timeout); resolve() }
          else if (state === 'CHANNEL_ERROR' || state === 'TIMED_OUT') {
            clearTimeout(timeout); reject(new Error(`Realtime status: ${state}`))
          }
        })
      })
      await waitingChannel.send({
        type: 'broadcast',
        event: 'matched',
        payload: { room: match.r_room, other: qid },
      })
      await sb.removeChannel(waitingChannel)
      await startRoom(match.r_room, match.r_other)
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
    const channel = sb.channel(`room:${roomId}`)
      .on('broadcast', { event: 'message' }, ({ payload }) => setMessages((m) => [...m, payload]))
      .on('broadcast', { event: 'typing' }, ({ payload }) => setTyping(payload.token !== token))
      .on('broadcast', { event: 'left' }, () => { setError('The other student has left the chat.'); leave() })
      .subscribe()
    channelRef.current = channel
  }

  useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [messages, typing])
  useEffect(() => () => { if (typingTimer.current) clearTimeout(typingTimer.current) }, [])

  const send = async (event) => {
    event.preventDefault()
    const value = draft.trim()
    if (!value || !channelRef.current || phase !== 'chatting') return
    const payload = { token, text: clean(value).slice(0, 500), at: Date.now() }
    await channelRef.current.send({ type: 'broadcast', event: 'message', payload })
    setMessages((m) => [...m, payload])
    setDraft('')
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
    <div className="flex h-full min-h-[520px] flex-col">
      <div className="mb-5 flex items-start justify-between gap-3">
        <div><p className="text-xs font-semibold uppercase tracking-[.18em] text-blue-600">NSC community</p><h2 className="mt-1 text-2xl font-semibold">Anonymous chat</h2><p className="mt-1 text-sm text-slate-500">Connect respectfully. Stay anonymous.</p></div>
        <span className="rounded-full bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-700">Verified</span>
      </div>
      {error && <p role="status" className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{error}</p>}
      {phase === 'idle' && <div className="my-auto rounded-2xl border border-slate-200 bg-slate-50 p-5">
        <h3 className="font-semibold">Ready to meet someone?</h3><p className="mt-1 text-sm leading-6 text-slate-500">We'll pair you with another verified student. You can leave whenever you want.</p>
        <label className="mt-5 flex items-center gap-2 text-sm text-slate-600"><input type="checkbox" checked={batchOnly} onChange={(e) => setBatchOnly(e.target.checked)} /> Match within my batch only</label>
        <button onClick={find} className="mt-5 w-full rounded-xl bg-blue-700 py-3 font-medium text-white hover:bg-blue-800">Find a stranger</button>
      </div>}
      {(phase === 'searching' || phase === 'waiting') && <div className="my-auto py-12 text-center"><div className="mx-auto mb-4 h-10 w-10 animate-spin rounded-full border-2 border-blue-100 border-t-blue-700" /><h3 className="font-semibold">{phase === 'searching' ? 'Finding a match…' : 'Waiting for another student…'}</h3><p className="mt-2 text-sm text-slate-500">Keep this page open. You can cancel any time.</p><button onClick={leave} className="mt-5 rounded-xl border border-slate-200 px-5 py-2.5 text-sm">Cancel</button></div>}
      {phase === 'chatting' && <>
        <div className="mb-3 flex items-center justify-between rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-800"><span>● Connected with another verified student</span><button onClick={() => setReportOpen(true)} className="underline">Report</button></div>
        <div className="flex-1 space-y-3 overflow-y-auto rounded-2xl bg-slate-50 p-3">
          {messages.map((m, i) => <div key={`${m.at}-${i}`} className={`flex ${m.token === token ? 'justify-end' : 'justify-start'}`}><p className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-6 ${m.token === token ? 'bg-blue-700 text-white' : 'border border-slate-200 bg-white text-slate-700'}`}>{m.text}</p></div>)}
          {typing && <p className="text-xs text-slate-400">Stranger is typing…</p>}<div ref={bottomRef} />
        </div>
        <form onSubmit={send} className="mt-3 flex gap-2"><input value={draft} onChange={(e) => onDraft(e.target.value)} maxLength={500} placeholder="Write a message…" className="min-w-0 flex-1 rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-blue-500" /><button className="rounded-xl bg-blue-700 px-5 text-sm font-medium text-white">Send</button></form>
        <div className="mt-3 flex justify-between"><button onClick={leave} className="text-sm text-slate-500 underline">Leave chat</button><button onClick={next} className="text-sm font-medium text-blue-700">Next stranger →</button></div>
      </>}
      {reportOpen && <div className="fixed inset-0 z-20 grid place-items-center bg-slate-950/40 p-4"><form onSubmit={report} className="w-full max-w-sm rounded-2xl bg-white p-5 shadow-xl"><h3 className="font-semibold">Report this chat</h3><p className="mt-1 text-sm text-slate-500">Share a reason so the admin can review it.</p><select value={reportReason} onChange={(e) => setReportReason(e.target.value)} className="mt-4 w-full rounded-lg border p-3 text-sm"><option>Inappropriate messages</option><option>Harassment or bullying</option><option>Sharing personal information</option><option>Other safety concern</option></select><div className="mt-5 flex justify-end gap-2"><button type="button" onClick={() => setReportOpen(false)} className="rounded-lg px-4 py-2 text-sm">Cancel</button><button className="rounded-lg bg-red-600 px-4 py-2 text-sm text-white">Submit report</button></div></form></div>}
    </div>
  )
}
