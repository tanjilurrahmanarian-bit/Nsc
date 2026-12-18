import { useEffect } from 'react'
import { sb } from './lib'

const makeId = () => crypto.randomUUID()

function getStoredId(storage, key) {
  try {
    let value = storage.getItem(key)
    if (!value) {
      value = makeId()
      storage.setItem(key, value)
    }
    return value
  } catch {
    return makeId()
  }
}

function getDevice(ua) {
  if (/ipad|tablet/i.test(ua)) return 'Tablet'
  if (/mobile|android|iphone|ipod/i.test(ua)) return 'Mobile'
  return 'Desktop'
}

function getBrowser(ua) {
  if (/Edg\//.test(ua)) return 'Edge'
  if (/Firefox\//.test(ua)) return 'Firefox'
  if (/SamsungBrowser\//.test(ua)) return 'Samsung Internet'
  if (/Chrome\//.test(ua) && !/Chromium\//.test(ua)) return 'Chrome'
  if (/Safari\//.test(ua) && !/Chrome\//.test(ua)) return 'Safari'
  return 'Other'
}

function getOS(ua) {
  if (/Android/i.test(ua)) return 'Android'
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS'
  if (/Windows/i.test(ua)) return 'Windows'
  if (/Mac OS/i.test(ua)) return 'macOS'
  if (/Linux/i.test(ua)) return 'Linux'
  return 'Other'
}

export default function VisitorTracker() {
  useEffect(() => {
    if (window.location.pathname.replace(/\/+$/, '') === '/admin') return

    const visitorId = getStoredId(window.localStorage, 'nsc_analytics_visitor')
    const sessionId = getStoredId(window.sessionStorage, 'nsc_analytics_session')
    const ua = navigator.userAgent || ''
    let referrerHost = null
    try {
      referrerHost = document.referrer ? new URL(document.referrer).hostname : null
    } catch {
      referrerHost = null
    }

    const ping = () => {
      sb.rpc('visitor_ping', {
        p_session_id: sessionId,
        p_visitor_id: visitorId,
        p_page_path: window.location.pathname,
        p_referrer_host: referrerHost,
        p_device_type: getDevice(ua),
        p_browser: getBrowser(ua),
        p_os: getOS(ua),
      }).then(({ error }) => {
        if (error && import.meta.env.DEV) console.warn('Visitor analytics ping failed:', error.message)
      })
    }

    ping()
    const heartbeat = window.setInterval(ping, 30000)
    return () => window.clearInterval(heartbeat)
  }, [])

  return null
}
