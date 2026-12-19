import Busboy from 'busboy'
import { createClient } from '@supabase/supabase-js'
import { createWorker } from 'tesseract.js'
import { randomUUID } from 'node:crypto'

export const config = {
  api: { bodyParser: false },
  maxDuration: 60,
}

const MAX_BYTES = 1024 * 1024
const allowed = new Set(['image/jpeg', 'image/png', 'image/webp'])

function parseForm(req) {
  return new Promise((resolve, reject) => {
    let parser
    try {
      parser = Busboy({
        headers: req.headers,
        limits: { fileSize: MAX_BYTES, files: 1, fields: 2, fieldSize: 256 },
      })
    } catch {
      reject(new Error('Invalid upload form.'))
      return
    }

    const fields = {}
    let fileBuffer = null
    let mimeType = ''
    let tooLarge = false
    let fileCount = 0

    parser.on('field', (name, value) => { fields[name] = value })
    parser.on('file', (name, stream, info) => {
      fileCount += 1
      if (name !== 'file' || fileCount > 1 || !allowed.has(info.mimeType)) {
        stream.resume()
        return
      }
      mimeType = info.mimeType
      const chunks = []
      stream.on('data', (chunk) => chunks.push(chunk))
      stream.on('limit', () => { tooLarge = true })
      stream.on('end', () => { fileBuffer = Buffer.concat(chunks) })
    })
    parser.on('error', () => reject(new Error('Could not read the uploaded form.')))
    parser.on('close', () => {
      if (tooLarge) return reject(new Error('Compressed image must be 1 MB or smaller.'))
      if (!fileBuffer) return reject(new Error('Choose a JPG, PNG, or WebP ID-card image.'))
      resolve({ fields, fileBuffer, mimeType })
    })
    req.pipe(parser)
  })
}

function hasValidImageSignature(buffer, mimeType) {
  if (mimeType === 'image/jpeg') return buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
  if (mimeType === 'image/png') return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  if (mimeType === 'image/webp') return buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP'
  return false
}

const normalize = (value = '') => String(value).toLowerCase().replace(/[^a-z0-9]/g, '')

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST')
    return res.status(405).json({ error: 'Method not allowed.' })
  }

  const origin = req.headers.origin
  const host = req.headers.host
  if (origin) {
    try {
      if (new URL(origin).host !== host) return res.status(403).json({ error: 'Origin not allowed.' })
    } catch {
      return res.status(403).json({ error: 'Origin not allowed.' })
    }
  }

  const supabaseUrl = process.env.VITE_SUPABASE_URL
  const anonKey = process.env.VITE_SUPABASE_ANON_KEY
  const ocrSecret = process.env.NSC_OCR_APPROVAL_SECRET
  if (!supabaseUrl || !anonKey || !ocrSecret) {
    return res.status(500).json({ error: 'Server verification is not configured yet.' })
  }

  let parsed
  try {
    parsed = await parseForm(req)
  } catch (error) {
    return res.status(400).json({ error: error.message })
  }

  const { fields, fileBuffer, mimeType } = parsed
  const token = fields.token
  const batch = fields.batch
  if (typeof token !== 'string' || token.length < 20 || token.length > 100 ||
      typeof batch !== 'string' || !batch.trim() || batch.length > 40) {
    return res.status(400).json({ error: 'Invalid verification details.' })
  }
  if (!hasValidImageSignature(fileBuffer, mimeType)) {
    return res.status(400).json({ error: 'The selected file is not a valid supported image.' })
  }

  const extension = 'jpg'
  const path = `${randomUUID()}.${extension}`
  const supabase = createClient(supabaseUrl, anonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  })

  let worker
  let scanMatched = false
  let confidence = 0
  try {
    if (process.env.OCR_SPACE_API_KEY) {
      const ocrForm = new FormData()
      ocrForm.append('apikey', process.env.OCR_SPACE_API_KEY)
      ocrForm.append('language', 'eng')
      ocrForm.append('OCREngine', '2')
      ocrForm.append('isOverlayRequired', 'false')
      ocrForm.append('file', new Blob([fileBuffer], { type: 'image/jpeg' }), 'id-card.jpg')
      const ocrResponse = await fetch('https://api.ocr.space/parse/image', {
        method: 'POST',
        body: ocrForm,
        signal: AbortSignal.timeout(25000),
      })
      if (!ocrResponse.ok) throw new Error('OCR provider request failed.')
      const ocrResult = await ocrResponse.json()
      if (ocrResult.IsErroredOnProcessing) throw new Error('OCR provider could not process the image.')
      const recognizedText = (ocrResult.ParsedResults || []).map((item) => item.ParsedText || '').join(' ')
      const text = normalize(recognizedText)
      scanMatched = text.includes(normalize('Narsingdi Science College')) &&
        text.includes('3031') && text.includes('134201')
    } else {
      worker = await createWorker('eng', 1, {
        langPath: 'https://tessdata.projectnaptha.com/4.0.0_best',
        // Node.js loads the core from the installed package; vercel.json includes its WASM assets.
        logger: () => {},
      })
      const { data } = await worker.recognize(fileBuffer)
      const text = normalize(data.text)
      confidence = Number(data.confidence) || 0
      scanMatched = text.includes(normalize('Narsingdi Science College')) &&
        text.includes('3031') && text.includes('134201') && confidence >= 55
    }
  } catch (error) {
    console.error('Server OCR failed:', error?.message || 'unknown error')
  } finally {
    if (worker) {
      try { await worker.terminate() } catch {}
    }
  }

  const { error: uploadError } = await supabase.storage.from('id-cards').upload(path, fileBuffer, {
    contentType: mimeType,
    cacheControl: '0',
    upsert: false,
  })
  if (uploadError) return res.status(500).json({ error: 'Could not securely save the ID-card image.' })

  const { error: submitError } = await supabase.rpc('submit_verification', {
    t: token,
    b: batch.trim(),
    p: path,
  })
  if (submitError) {
    await supabase.storage.from('id-cards').remove([path])
    return res.status(400).json({ error: submitError.message })
  }

  if (scanMatched) {
    // This privileged client exists only inside the serverless function.
    // Never expose SUPABASE_SERVICE_ROLE_KEY to browser code or VITE_* variables.
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY
    if (serviceRoleKey) {
      const adminSupabase = createClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false, autoRefreshToken: false },
      })
      const { data, error: approvalError } = await adminSupabase.rpc('auto_approve_verification', {
        t: token,
        p: path,
        s: ocrSecret,
      })
      if (!approvalError && data === true) {
        return res.status(200).json({ status: 'approved', message: 'OCR matched the required college details. Your account is approved.' })
      }
      console.error('Automatic approval was not completed:', approvalError?.message || 'No matching pending request.')
    } else {
      console.error('Automatic approval unavailable: SUPABASE_SERVICE_ROLE_KEY is not configured.')
    }
  }

  return res.status(200).json({
    status: 'pending',
    message: scanMatched
      ? 'OCR matched, but automatic approval could not be completed. Your request has been sent for admin review.'
      : 'Some required details could not be verified by OCR. Your request has been sent for admin review.',
  })
}
