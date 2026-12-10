import { createClient, type SupabaseClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY

export const isSupabaseConfigured = Boolean(
  url && anonKey && url.startsWith('http') && !url.includes('TU-PROYECTO'),
)

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url!, anonKey!, {
      auth: { persistSession: true, autoRefreshToken: true },
      realtime: { params: { eventsPerSecond: 30 } },
    })
  : null

export const ROOM = 'room:rosario'

export const THUMB_BUCKET = 'snapshots'

/** URL pública de la miniatura de un snapshot (bucket público, archivo <id>.jpg). */
export function thumbUrl(id: string): string | null {
  if (!supabase) return null
  return supabase.storage.from(THUMB_BUCKET).getPublicUrl(`${id}.jpg`).data.publicUrl
}

/** Supabase Auth anónima: identidad real sin pantalla de login. Si está desactivada, seguimos igual. */
let anonPromise: Promise<boolean> | null = null
export function ensureAnonAuth(): Promise<boolean> {
  if (!supabase) return Promise.resolve(false)
  if (!anonPromise) {
    const client = supabase
    anonPromise = (async () => {
      const { data } = await client.auth.getSession()
      if (data.session) return true
      const { error } = await client.auth.signInAnonymously()
      if (error) console.info('[supajam] auth anónima no disponible:', error.message)
      return !error
    })()
  }
  return anonPromise
}
