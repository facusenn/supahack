// Supabase Edge Function: cierra una ronda de la Batalla de Bandas.
// Valida los puntajes, calcula el ganador del lado del servidor y lo guarda en `rounds`
// con la service role. El insert dispara Postgres Changes → todos los celulares se enteran.
import { createClient } from 'npm:@supabase/supabase-js@2'

const TEAMS = ['drums', 'bass', 'chords', 'melody'] as const
type TeamId = (typeof TEAMS)[number]

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405)

  let body: {
    round_no?: number
    scores?: Record<string, { points?: number; members?: number }>
    mvp?: string | null
    mvp_points?: number
  }
  try {
    body = await req.json()
  } catch {
    return json({ error: 'JSON inválido' }, 400)
  }

  // saneamiento: nada de puntajes absurdos ni equipos inventados
  const scores = {} as Record<TeamId, { points: number; members: number; groove: number }>
  for (const t of TEAMS) {
    const s = body.scores?.[t] ?? {}
    const points = Math.max(-5000, Math.min(50000, Math.round(Number(s.points) || 0)))
    const members = Math.max(0, Math.min(500, Math.round(Number(s.members) || 0)))
    scores[t] = { points, members, groove: Math.round((points / Math.max(1, members)) * 10) / 10 }
  }

  // ganador = más puntos por integrante
  const winner = TEAMS.reduce((best, t) => (scores[t].groove > scores[best].groove ? t : best), TEAMS[0])

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)
  const { data, error } = await supabase
    .from('rounds')
    .insert({
      round_no: Math.max(1, Math.round(Number(body.round_no) || 1)),
      winner,
      scores,
      mvp: typeof body.mvp === 'string' ? body.mvp.slice(0, 40) : null,
      mvp_points: Math.round(Number(body.mvp_points) || 0),
    })
    .select()
    .single()

  if (error) return json({ error: error.message }, 500)
  return json({ winner, round: data })
})
