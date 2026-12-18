import { useState } from 'react'
import { sb } from './lib'

const MAX_BYTES = 4 * 1024 * 1024
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp']

export default function Verify({ token, rejected, onDone }) {
  const [batch, setBatch] = useState("HSC '26")
  const [file, setFile] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [scanMessage, setScanMessage] = useState('')

  const chooseFile = (candidate) => {
    setError('')
    setScanMessage('')
    if (!candidate) { setFile(null); return }
    if (!ALLOWED_TYPES.includes(candidate.type)) {
      setFile(null)
      setError('Please choose a JPG, PNG, or WebP image.')
      return
    }
    if (candidate.size > MAX_BYTES) {
      setFile(null)
      setError('Image must be 4 MB or smaller.')
      return
    }
    setFile(candidate)
  }

  const submit = async (event) => {
    event.preventDefault()
    if (!file) return setError('Please choose a photo of your NSC ID card.')
    setBusy(true)
    setError('')
    setScanMessage('Secure server-side OCR is checking your ID card…')

    try {
      const form = new FormData()
      form.append('token', token)
      form.append('batch', batch)
      form.append('file', file)

      const response = await fetch('/api/verify-id', { method: 'POST', body: form })
      const result = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(result.error || 'Could not submit verification. Please try again.')

      setScanMessage(result.message || 'Your verification request was submitted.')
      setFile(null)
      onDone()
    } catch (e) {
      setError(e?.message || 'Could not submit verification. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="flex-1 space-y-5 overflow-y-auto p-5">
      <div>
        <h2 className="text-xl font-semibold">Verify you're an NSC student</h2>
        {rejected && <p className="mt-2 rounded-lg bg-red-50 p-3 text-sm text-red-700">Your last submission was rejected. Please upload a clearer photo.</p>}
      </div>
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm text-slate-600">
        🔒 Your ID image is private. It is stored in private Supabase storage and processed by OCR on the NSC Strangers Vercel server. It is not sent to an external OCR provider. Admins may keep it for verification records and review it again later.
      </div>
      <div className="rounded-xl border border-blue-100 bg-blue-50 p-3 text-sm text-blue-900">
        Server-side OCR checks for “Narsingdi Science College”, college code “3031” and EIIN “134201”. A match can automatically approve the account. An NSC admin can still reject an approved account after reviewing the ID card.
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium" htmlFor="batch">Batch</label>
        <select id="batch" value={batch} onChange={(e) => setBatch(e.target.value)}
          className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm">
          <option>HSC '26</option><option>HSC '27</option><option>Other</option>
        </select>
      </div>
      <div>
        <label className="mb-1 block text-sm font-medium" htmlFor="id-card">Student ID card photo</label>
        <input id="id-card" type="file" accept="image/jpeg,image/png,image/webp"
          onChange={(e) => chooseFile(e.target.files?.[0] || null)}
          className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-slate-700" />
        <p className="mt-1 text-xs text-slate-400">JPG, PNG, or WebP · Maximum 4 MB</p>
      </div>
      {file && <p className="text-sm text-slate-500">Selected: {file.name}</p>}
      {scanMessage && <p role="status" className="text-sm text-blue-800">{scanMessage}</p>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <button disabled={busy || !file} className="w-full rounded-xl bg-slate-900 py-3 font-medium text-white disabled:opacity-50">
        {busy ? 'Scanning & submitting…' : 'Submit for verification'}
      </button>
    </form>
  )
}
