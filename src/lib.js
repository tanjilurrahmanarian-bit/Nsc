import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

if (!url || !anonKey) {
  throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_ANON_KEY. Copy .env.example to .env and fill in your Supabase values.')
}

export const sb = createClient(url, anonKey, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
})

export const getToken = () => {
  const key = 'nsc_device_token'
  let token = localStorage.getItem(key)
  if (!token) {
    token = crypto.randomUUID()
    localStorage.setItem(key, token)
  }
  return token
}

// Basic client-side masking only. This is not a moderation or safety system.
const LAT = /\b(fuck\w*|shit\w*|bitch\w*|asshole|bastard|slut|porn\w*|chudi\w*|chod\w*|magi|khanki\w*|harami\w*)\b/gi
const BN = /(চুদ\S*|মাগি\S*|খানকি\S*|হারামি\S*|বাল(?=\s|$))/g
export const clean = (value = '') =>
  String(value).replace(LAT, (m) => '*'.repeat(m.length)).replace(BN, (m) => '*'.repeat(m.length))

export const notify = async (token) => {
  const channel = sb.channel(`v:${token}`)
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Realtime notification timed out')), 8000)
      channel.subscribe((status) => {
        if (status === 'SUBSCRIBED') {
          clearTimeout(timeout)
          resolve()
        } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
          clearTimeout(timeout)
          reject(new Error(`Realtime status: ${status}`))
        }
      })
    })
    await channel.send({ type: 'broadcast', event: 'decision', payload: {} })
  } finally {
    await sb.removeChannel(channel)
  }
}
