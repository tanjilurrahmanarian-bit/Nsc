import { useState } from 'react'
import { createWorker } from 'tesseract.js'
import { sb } from './lib'

const MAX_BYTES = 6 * 1024 * 1024
const ALLOWED_TYPES = ['image/jpeg', 'image/png', 'image/webp']

const normalize = (value = '') => String(value).toLowerCase().replace(/[^a-z0-9]/g, '')
const checkCardText = (value = '') => {
  const text = normalize(value)
  return {
    college: text.includes(normalize('Narsingdi Science College')),
    collegeCode: text.includes('3031'),
    eiin: text.includes('134201'),
  }
}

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
      setError('Image must be under 6 MB.')
      return
    }
    setFile(candidate)
  }

  const submit = async (event) => {
    event.preventDefault()
    if (!file) return setError('Please choose a photo of your NSC ID card.')
    setBusy(true)
    setError('')
    setScanMessage('Scanning card text…')

    let scan = null
    let worker = null
    try {
      worker = await createWorker('eng')
      const { data } = await worker.recognize(file)
      scan = checkCardText(data.text)
    } catch {
      // OCR is a preliminary aid only; an unreadable scan must not block manual review.
      scan = null
    } finally {
      if (worker) await worker.terminate()
    }

    if (scan) {
      const matched = Object.values(scan).every(Boolean)
      setScanMessage(matched
        ? 'Preliminary scan found the college name, college code and EIIN. Your request will still need admin review.'
        : 'Some required details were not detected clearly. You can still submit the card for manual admin review.')
    } else {
      setScanMessage('Automatic text scan was unavailable. You can still submit the card for manual admin review.')
    }

    const extension = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg'
    const path = `${crypto.randomUUID()}.${extension}`

    try {
      const { error: uploadError } = await sb.storage.from('id-cards').upload(path, file, {
        contentType: file.type,
        cacheControl: '0',
        upsert: false,
      })
      if (uploadError) throw uploadError

      const { error: submitError } = await sb.rpc('submit_verification', {
        t: token,
        b: batch,
        p: path,
      })
      if (submitError) {
        const { error: cleanupError } = await sb.storage.from('id-cards').remove([path])
        if (cleanupError) {
          throw new Error(`${submitError.message}. Also, the uploaded image could not be cleaned up: ${cleanupError.message}`)
        }
        throw submitError
      }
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
        🔒 Your ID image is private. Admins may keep it for verification records and can review it again later. Don't upload unrelated documents.
      </div>
      <div className="rounded-xl border border-blue-100 bg-blue-50 p-3 text-sm text-blue-900">
        The preliminary text scan checks for “Narsingdi Science College”, college code “3031” and EIIN “134201”. A match does not prove that a card is genuine; an NSC admin makes the final decision.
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
        <p className="mt-1 text-xs text-slate-400">JPG, PNG, or WebP · Maximum 6 MB</p>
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
