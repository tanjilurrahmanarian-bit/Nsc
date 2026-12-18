import { useCallback, useEffect, useMemo, useState } from 'react'
import { sb } from './lib'

const number = (value) => new Intl.NumberFormat().format(Number(value || 0))
const dateTime = (value) => new Date(value).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

export default function VisitorAnalytics() {
  const [summary, setSummary] = useState(null)
  const [visitors, setVisitors] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    const [stats, sessions] = await Promise.all([
      sb.rpc('admin_visitor_analytics'),
      sb.from('visitor_sessions').select('session_id, visitor_id, started_at, last_seen, page_path, referrer_host, device_type, browser, os').order('last_seen', { ascending: false }).limit(150),
    ])
    if (stats.error || sessions.error) {
      setError(stats.error?.message || sessions.error?.message || 'Could not load visitor analytics.')
    } else {
      setSummary(stats.data)
      setVisitors(sessions.data || [])
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    load()
    const timer = window.setInterval(load, 30000)
    return () => window.clearInterval(timer)
  }, [load])

  const filtered = useMemo(() => {
    const value = query.trim().toLowerCase()
    if (!value) return visitors
    return visitors.filter((item) => [item.page_path, item.device_type, item.browser, item.os, item.referrer_host, item.visitor_id].some((field) => String(field || '').toLowerCase().includes(value)))
  }, [visitors, query])

  const daily = summary?.daily || []
  const maxDaily = Math.max(1, ...daily.map((item) => Number(item.visitors || 0)))
  const cards = [
    { label: 'Total visits', value: summary?.total_sessions, note: 'Recorded browser sessions', icon: '↗' },
    { label: 'Unique visitors', value: summary?.unique_visitors, note: 'Pseudonymous visitor IDs', icon: '◉' },
    { label: "Today's visitors", value: summary?.today_visitors, note: 'Since local database day start', icon: '▦' },
    { label: 'Live visitors', value: summary?.live_visitors, note: 'Seen in the last 2 minutes', icon: '●', live: true },
  ]

  return <section className="mt-5 space-y-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-lg font-semibold text-slate-900">Visitor overview</h2><p className="mt-1 text-sm text-slate-500">Live activity refreshes every 30 seconds.</p></div>
      <button onClick={load} disabled={loading} className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm hover:bg-slate-50">{loading ? 'Refreshing…' : '↻ Refresh data'}</button>
    </div>

    {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}

    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {cards.map((card) => <article key={card.label} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between"><p className="text-sm font-medium text-slate-500">{card.label}</p><span className={card.live ? 'text-emerald-500' : 'text-blue-600'}>{card.icon}</span></div>
        <p className="mt-3 text-3xl font-bold tracking-tight text-slate-900">{loading && !summary ? '—' : number(card.value)}</p>
        <p className="mt-1 text-xs text-slate-400">{card.note}</p>
      </article>)}
    </div>

    <div className="grid gap-5 lg:grid-cols-[1.15fr_.85fr]">
      <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between gap-2"><div><h3 className="font-semibold text-slate-900">Visitor trend</h3><p className="mt-1 text-xs text-slate-500">Unique visitors · last 7 days</p></div><span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-700">7 days</span></div>
        <div className="mt-6 flex h-40 items-end gap-2 sm:gap-4">
          {daily.map((item) => <div key={item.day} className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-2">
            <span className="text-xs font-semibold text-slate-600">{number(item.visitors)}</span>
            <div className="flex h-28 w-full items-end overflow-hidden rounded-t-lg bg-slate-100"><div className="w-full rounded-t-lg bg-blue-600 transition-all" style={{ height: `${Math.max(5, Number(item.visitors || 0) / maxDaily * 100)}%` }} /></div>
            <span className="text-[10px] text-slate-400">{new Date(item.day).toLocaleDateString(undefined, { weekday: 'short' })}</span>
          </div>)}
          {!daily.length && <p className="m-auto text-sm text-slate-400">No visitor data yet.</p>}
        </div>
      </article>

      <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <h3 className="font-semibold text-slate-900">Device breakdown</h3><p className="mt-1 text-xs text-slate-500">Based on the latest 150 sessions</p>
        <div className="mt-5 space-y-4">
          {['Mobile', 'Desktop', 'Tablet', 'Unknown'].map((device) => {
            const count = visitors.filter((item) => item.device_type === device).length
            const percent = visitors.length ? Math.round(count / visitors.length * 100) : 0
            return <div key={device}><div className="mb-1.5 flex justify-between text-sm"><span className="text-slate-600">{device}</span><span className="font-semibold text-slate-800">{percent}%</span></div><div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className="h-full rounded-full bg-blue-600" style={{ width: `${percent}%` }} /></div></div>
          })}
        </div>
      </article>
    </div>

    <article className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 p-5">
        <div><h3 className="font-semibold text-slate-900">Recent visitor sessions</h3><p className="mt-1 text-xs text-slate-500">Anonymous technical details only · newest first</p></div>
        <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search device, browser, page…" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm outline-none focus:border-blue-400 sm:w-64" />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-left text-sm">
          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500"><tr><th className="px-5 py-3 font-semibold">Visitor ID</th><th className="px-5 py-3 font-semibold">Device / OS</th><th className="px-5 py-3 font-semibold">Browser</th><th className="px-5 py-3 font-semibold">Page</th><th className="px-5 py-3 font-semibold">Referrer</th><th className="px-5 py-3 font-semibold">Last active</th><th className="px-5 py-3 font-semibold">Status</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((item) => {
              const active = Date.now() - new Date(item.last_seen).getTime() < 120000
              return <tr key={item.session_id} className="hover:bg-slate-50/80">
                <td className="px-5 py-3 font-mono text-xs text-slate-600" title={item.visitor_id}>{item.visitor_id.slice(0, 8)}…</td>
                <td className="px-5 py-3"><p className="font-medium text-slate-700">{item.device_type}</p><p className="text-xs text-slate-400">{item.os}</p></td>
                <td className="px-5 py-3 text-slate-600">{item.browser}</td><td className="px-5 py-3 text-slate-600">{item.page_path}</td><td className="px-5 py-3 text-slate-500">{item.referrer_host || 'Direct'}</td>
                <td className="px-5 py-3 text-xs text-slate-500">{dateTime(item.last_seen)}</td>
                <td className="px-5 py-3"><span className={active ? 'rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-700' : 'rounded-full bg-slate-100 px-2.5 py-1 text-xs font-semibold text-slate-500'}>{active ? '● Live' : 'Offline'}</span></td>
              </tr>
            })}
            {!filtered.length && <tr><td colSpan="7" className="px-5 py-10 text-center text-sm text-slate-400">{loading ? 'Loading visitor sessions…' : 'No visitor sessions found.'}</td></tr>}
          </tbody>
        </table>
      </div>
      <div className="border-t border-slate-100 px-5 py-3 text-xs text-slate-400">Showing up to 150 recent sessions. Visitor IDs are random and cannot identify a person.</div>
    </article>
    <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-900">Privacy note: this dashboard does not collect names, email addresses, IP addresses, exact location, or student ID information. It records random visitor/session IDs and basic browser/device details only.</p>
  </section>
}
