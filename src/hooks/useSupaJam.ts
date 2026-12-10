import { useCallback, useEffect, useRef, useState } from 'react'
import type { RealtimeChannel } from '@supabase/supabase-js'
import { ROOM, THUMB_BUCKET, ensureAnonAuth, isSupabaseConfigured, supabase } from '../lib/supabase'
import { TEAMS, type RoundRow, type TeamId, type TickPayload } from '../lib/band'
import {
  DEFAULT_STATE, shortId,
  type MovePayload, type Person, type PulsePayload, type Snapshot, type StageState,
} from '../lib/types'

export type Role = 'stage' | 'pad'
export type ConnStatus = 'connecting' | 'live' | 'local' | 'error'

type PulseListener = (p: PulsePayload) => void
type MoveListener = (m: MovePayload) => void
type SavedListener = (id: string) => void
type TickListener = (t: TickPayload, receivedAt: number) => void

export interface EndRoundInput {
  round_no: number
  scores: Record<TeamId, { points: number; members: number }>
  mvp: string | null
  mvp_points: number
}
export interface EndRoundResult { winner: TeamId; via: 'edge' | 'db' | 'local' }

/** Ganador = más puntos por integrante (equipos chicos no quedan en desventaja). */
export function computeWinner(scores: EndRoundInput['scores']): TeamId {
  let best: TeamId = 'drums'
  let bestG = -Infinity
  for (const t of TEAMS) {
    const s = scores[t.id] ?? { points: 0, members: 0 }
    const g = s.points / Math.max(1, s.members)
    if (g > bestG) { bestG = g; best = t.id }
  }
  return best
}
interface SnapshotEvt { id?: string; thumb?: boolean }

export const CLIENT_ID = shortId()

/**
 * Fallback local: si Supabase no está configurado, las pestañas del mismo
 * navegador se hablan por BroadcastChannel (abrí ?mode=stage y ?mode=pad lado a lado).
 */
const localBus: BroadcastChannel | null =
  typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('supajam-local') : null

type LocalMsg =
  | { event: 'pulse'; payload: PulsePayload }
  | { event: 'move'; payload: MovePayload }
  | { event: 'state'; payload: StageState }
  | { event: 'tick'; payload: TickPayload }

const VOTED_KEY = 'supajam:voted'
function loadVoted(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(VOTED_KEY) ?? '[]') as string[])
  } catch {
    return new Set()
  }
}

const sortSnaps = (a: Snapshot, b: Snapshot) => b.votes - a.votes || b.created_at.localeCompare(a.created_at)

export function useSupaJam(role: Role, author = 'Anon', team?: string) {
  const [status, setStatus] = useState<ConnStatus>(isSupabaseConfigured ? 'connecting' : 'local')
  const [people, setPeople] = useState<Person[]>([])
  const [remoteState, setRemoteState] = useState<StageState>(DEFAULT_STATE)
  const [snapshots, setSnapshots] = useState<Snapshot[]>([])
  const [snapError, setSnapError] = useState<string | null>(null)
  const [thumbTick, setThumbTick] = useState(0)
  const [latency, setLatency] = useState<number | null>(null)
  const [voted, setVoted] = useState<Set<string>>(loadVoted)
  const [rounds, setRounds] = useState<RoundRow[]>([])
  const [authed, setAuthed] = useState(false)
  const [pgChanges, setPgChanges] = useState(false)
  const [lastVia, setLastVia] = useState<EndRoundResult['via'] | null>(null)
  const tickListeners = useRef(new Set<TickListener>())
  const teamRef = useRef(team)
  teamRef.current = team

  const channelRef = useRef<RealtimeChannel | null>(null)
  const pulseListeners = useRef(new Set<PulseListener>())
  const moveListeners = useRef(new Set<MoveListener>())
  const savedListeners = useRef(new Set<SavedListener>())
  const authorRef = useRef(author)
  authorRef.current = author

  // medición de latencia ida y vuelta (self:true devuelve nuestros propios mensajes)
  const pending = useRef(new Map<number, number>())
  const nonce = useRef(0)
  const latRef = useRef<number | null>(null)

  const handlePulse = useCallback((p: PulsePayload) => {
    if (p.id === CLIENT_ID && p.n !== undefined) {
      const sent = pending.current.get(p.n)
      if (sent !== undefined) {
        pending.current.delete(p.n)
        const oneWay = (performance.now() - sent) / 2
        latRef.current = latRef.current === null ? oneWay : latRef.current * 0.7 + oneWay * 0.3
        setLatency(Math.round(latRef.current))
      }
    }
    pulseListeners.current.forEach((fn) => fn(p))
  }, [])

  const handleTick = useCallback((t: TickPayload) => {
    const at = performance.now()
    tickListeners.current.forEach((fn) => fn(t, at))
  }, [])

  const handleMove = useCallback((m: MovePayload) => {
    moveListeners.current.forEach((fn) => fn(m))
  }, [])

  // ---------- Snapshots (Postgres) ----------
  const refreshSnapshots = useCallback(async () => {
    if (!supabase) return
    const { data, error } = await supabase
      .from('snapshots')
      .select('*')
      .order('votes', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(40)
    if (error) {
      setSnapError(error.message)
      return
    }
    setSnapError(null)
    setSnapshots((data ?? []) as Snapshot[])
  }, [])

  const refreshRef = useRef(refreshSnapshots)
  refreshRef.current = refreshSnapshots

  const onSnapshotEvt = useCallback((e: SnapshotEvt) => {
    void refreshRef.current()
    if (e.thumb) setThumbTick((t) => t + 1)
    else if (e.id) savedListeners.current.forEach((fn) => fn(e.id!))
  }, [])

  // ---------- Canal Realtime: broadcast + presence ----------
  useEffect(() => {
    if (!supabase) {
      if (!localBus) return
      const onMsg = (e: MessageEvent<LocalMsg>) => {
        const msg = e.data
        if (msg.event === 'pulse') handlePulse(msg.payload)
        else if (msg.event === 'move') handleMove(msg.payload)
        else if (msg.event === 'state') setRemoteState(msg.payload)
        else if (msg.event === 'tick') handleTick(msg.payload)
      }
      localBus.addEventListener('message', onMsg)
      return () => localBus.removeEventListener('message', onMsg)
    }

    const client = supabase
    const ch = client.channel(ROOM, {
      config: { broadcast: { self: true, ack: false }, presence: { key: CLIENT_ID } },
    })

    const syncPeople = () => {
      const state = ch.presenceState<{ role?: Role; author?: string; team?: string }>()
      const list: Person[] = []
      for (const key of Object.keys(state)) {
        const m = state[key][state[key].length - 1]
        if (!m) continue
        list.push({ id: key, author: m.author ?? 'Anon', role: m.role === 'stage' ? 'stage' : 'pad', team: m.team })
      }
      setPeople(list)
    }

    ch.on('broadcast', { event: 'pulse' }, ({ payload }) => handlePulse(payload as PulsePayload))
      .on('broadcast', { event: 'move' }, ({ payload }) => handleMove(payload as MovePayload))
      .on('broadcast', { event: 'state' }, ({ payload }) => setRemoteState(payload as StageState))
      .on('broadcast', { event: 'tick' }, ({ payload }) => handleTick(payload as TickPayload))
      // Postgres Changes: cada ronda que se guarda llega sola a todos los clientes
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'rounds' }, ({ new: row }) => {
        setPgChanges(true)
        setRounds((r) => [row as RoundRow, ...r.filter((x) => x.id !== (row as RoundRow).id)].slice(0, 10))
      })
      .on('broadcast', { event: 'snapshot' }, ({ payload }) => onSnapshotEvt((payload ?? {}) as SnapshotEvt))
      .on('presence', { event: 'sync' }, syncPeople)
      .on('presence', { event: 'join' }, syncPeople)
      .on('presence', { event: 'leave' }, syncPeople)
      .subscribe(async (s) => {
        if (s === 'SUBSCRIBED') {
          setStatus('live')
          await ch.track({ role, author: authorRef.current, team: teamRef.current, at: Date.now() })
        } else if (s === 'CHANNEL_ERROR' || s === 'TIMED_OUT') {
          setStatus('error')
        } else if (s === 'CLOSED') {
          setStatus('connecting')
        }
      })

    channelRef.current = ch
    return () => {
      channelRef.current = null
      void client.removeChannel(ch)
    }
  }, [role, handlePulse, handleMove, handleTick, onSnapshotEvt])

  // Auth anónima (antes de cualquier escritura)
  useEffect(() => {
    void ensureAnonAuth().then(setAuthed)
  }, [])

  // historial de rondas
  useEffect(() => {
    if (!supabase) return
    void supabase
      .from('rounds')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(10)
      .then(({ data }) => { if (data) setRounds(data as RoundRow[]) })
  }, [])

  // re-track cuando cambia el alias (sin reconectar)
  useEffect(() => {
    const ch = channelRef.current
    if (!ch || status !== 'live') return
    const t = window.setTimeout(() => void ch.track({ role, author, team, at: Date.now() }), 400)
    return () => window.clearTimeout(t)
  }, [author, role, team, status])

  useEffect(() => {
    void refreshSnapshots()
  }, [refreshSnapshots])

  // ---------- API ----------
  const isLive = status === 'live'

  const send = useCallback(
    (event: 'pulse' | 'move' | 'state' | 'snapshot' | 'tick', payload: object) => {
      const ch = channelRef.current
      if (ch && isLive) {
        void ch.send({ type: 'broadcast', event, payload })
        return true
      }
      return false
    },
    [isLive],
  )

  const onPulse = useCallback((fn: PulseListener) => {
    pulseListeners.current.add(fn)
    return () => { pulseListeners.current.delete(fn) }
  }, [])

  const onMove = useCallback((fn: MoveListener) => {
    moveListeners.current.add(fn)
    return () => { moveListeners.current.delete(fn) }
  }, [])

  /** Se dispara en la Stage cuando alguien guarda un snapshot (para capturar la miniatura). */
  const onSnapshotSaved = useCallback((fn: SavedListener) => {
    savedListeners.current.add(fn)
    return () => { savedListeners.current.delete(fn) }
  }, [])

  const sendPulse = useCallback(
    (p: Omit<PulsePayload, 'id' | 'author' | 'n' | 'lat'>) => {
      const n = ++nonce.current
      pending.current.set(n, performance.now())
      if (pending.current.size > 50) pending.current.delete(pending.current.keys().next().value!)
      const payload: PulsePayload = {
        ...p,
        author: authorRef.current || 'Anon',
        id: CLIENT_ID,
        n,
        lat: latRef.current === null ? undefined : Math.round(latRef.current),
      }
      if (!send('pulse', payload)) {
        handlePulse(payload)
        localBus?.postMessage({ event: 'pulse', payload } satisfies LocalMsg)
      }
    },
    [send, handlePulse],
  )

  const sendMove = useCallback(
    (m: Omit<MovePayload, 'id' | 'author'>) => {
      const payload: MovePayload = { ...m, id: CLIENT_ID, author: authorRef.current || 'Anon' }
      if (!send('move', payload)) {
        handleMove(payload)
        localBus?.postMessage({ event: 'move', payload } satisfies LocalMsg)
      }
    },
    [send, handleMove],
  )

  const onTick = useCallback((fn: TickListener) => {
    tickListeners.current.add(fn)
    return () => { tickListeners.current.delete(fn) }
  }, [])

  const sendTick = useCallback(
    (t: TickPayload) => {
      if (!send('tick', t)) localBus?.postMessage({ event: 'tick', payload: t } satisfies LocalMsg)
    },
    [send],
  )

  /** Cierra la ronda: primero Edge Function (server-side), si no está deployada, insert directo. */
  const endRound = useCallback(async (input: EndRoundInput): Promise<EndRoundResult> => {
    const localWinner = computeWinner(input.scores)
    if (!supabase) return { winner: localWinner, via: 'local' }
    const fn = await supabase.functions.invoke<{ winner: TeamId }>('end-round', { body: input })
    if (!fn.error && fn.data?.winner) {
      setLastVia('edge')
      return { winner: fn.data.winner, via: 'edge' }
    }
    console.info('[supajam] end-round edge function no disponible, guardo directo:', fn.error?.message)
    const scores = Object.fromEntries(
      Object.entries(input.scores).map(([k, v]) => [k, { ...v, groove: Math.round((v.points / Math.max(1, v.members)) * 10) / 10 }]),
    )
    const { error } = await supabase.from('rounds').insert({
      round_no: input.round_no, winner: localWinner, scores, mvp: input.mvp, mvp_points: input.mvp_points,
    })
    setLastVia(error ? 'local' : 'db')
    return { winner: localWinner, via: error ? 'local' : 'db' }
  }, [])

  const broadcastState = useCallback(
    (s: StageState) => {
      if (!send('state', s)) localBus?.postMessage({ event: 'state', payload: s } satisfies LocalMsg)
    },
    [send],
  )

  const saveSnapshot = useCallback(
    async (s: StageState): Promise<{ ok: boolean; error?: string }> => {
      if (!supabase) return { ok: false, error: 'Supabase no configurado' }
      const { data, error } = await supabase
        .from('snapshots')
        .insert({
          author: authorRef.current || 'Anon',
          palette: s.palette,
          pattern: s.pattern,
          energy: Math.round(s.energy),
        })
        .select('id')
        .single()
      if (error) return { ok: false, error: error.message }
      send('snapshot', { id: (data as { id: string }).id } satisfies SnapshotEvt)
      return { ok: true }
    },
    [send],
  )

  const uploadThumb = useCallback(
    async (id: string, blob: Blob) => {
      if (!supabase) return
      const { error } = await supabase.storage
        .from(THUMB_BUCKET)
        .upload(`${id}.jpg`, blob, { contentType: 'image/jpeg', upsert: false })
      // "Duplicate" = otra Stage ya la subió → igual avisamos
      if (error && !/exist|duplicate/i.test(error.message)) {
        console.warn('[supajam] miniatura no subida:', error.message)
        return
      }
      setThumbTick((t) => t + 1)
      send('snapshot', { id, thumb: true } satisfies SnapshotEvt)
    },
    [send],
  )

  const vote = useCallback(
    async (snap: Snapshot) => {
      if (!supabase) return
      setSnapshots((list) => list.map((s) => (s.id === snap.id ? { ...s, votes: s.votes + 1 } : s)).sort(sortSnaps))
      setVoted((v) => {
        const next = new Set(v).add(snap.id)
        try { localStorage.setItem(VOTED_KEY, JSON.stringify([...next])) } catch { /* privado */ }
        return next
      })
      // voto atómico (supabase-upgrade.sql); si la función no existe, update clásico
      const rpc = await supabase.rpc('vote_snapshot', { snap_id: snap.id })
      if (rpc.error) {
        const { error } = await supabase.from('snapshots').update({ votes: snap.votes + 1 }).eq('id', snap.id)
        if (error) setSnapError(error.message)
      }
      send('snapshot', {} satisfies SnapshotEvt)
    },
    [send],
  )

  return {
    configured: isSupabaseConfigured,
    clientId: CLIENT_ID,
    status,
    people,
    online: people.filter((p) => p.role !== 'stage').length,
    latency,
    remoteState,
    snapshots,
    snapError,
    thumbTick,
    voted,
    onPulse,
    onMove,
    onSnapshotSaved,
    onTick,
    sendTick,
    endRound,
    rounds,
    authed,
    pgChanges,
    lastVia,
    sendPulse,
    sendMove,
    broadcastState,
    saveSnapshot,
    uploadThumb,
    vote,
    refreshSnapshots,
  }
}
