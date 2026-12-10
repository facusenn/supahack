import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { Activity, Camera, ChevronRight, Heart, Play, Radio, Swords, Trophy, Users, Volume2, VolumeX, X } from 'lucide-react'
import { CLIENT_ID, useSupaJam, type EndRoundResult } from '../hooks/useSupaJam'
import { audio } from '../lib/audio'
import { VisualEngine } from '../lib/visuals'
import {
  DEFAULT_STATE, PALETTES, PALETTE_NAMES, PATTERNS, nextOf,
  type PatternName, type PulsePayload, type Snapshot, type StageState,
} from '../lib/types'
import {
  BATTLE_MS, RESULTS_MS, STEPS_PER_BAR, STEPS_PER_LOOP, STEP_MS, TEAMS, TEAM_IDS,
  accuracyAt, chordAtStep, notesFor, pointsFor, teamById,
  type GamePhase, type TeamId,
} from '../lib/band'
import StatusPill from './StatusPill'
import Thumb from './Thumb'

interface FeedItem { key: number; author: string; label: string; color: string; pts?: number }
interface Ranked { id: string; author: string; score: number; team?: string }
interface PatternEv { vel: number; from: number }

const SYNC_WINDOW_MS = 450
const SYNC_COOLDOWN_MS = 1800
const RANK_WINDOW_MS = 60_000
const LOOKAHEAD_MS = 120

let feedKey = 0

const zeroTeams = (): Record<TeamId, number> => ({ drums: 0, bass: 0, chords: 0, melody: 0 })
const emptyPatterns = () =>
  Object.fromEntries(TEAM_IDS.map((t) => [t, Array.from({ length: STEPS_PER_LOOP }, () => new Map<number, PatternEv>())])) as Record<TeamId, Map<number, PatternEv>[]>

function syncThreshold(online: number): number {
  return Math.max(3, Math.min(12, Math.round(online * 0.25)))
}

function median(xs: number[]): number | null {
  if (xs.length === 0) return null
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.floor(s.length / 2)]
}

const fmtTime = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

interface GameUI {
  phase: GamePhase
  remaining: number
  round: number
  points: Record<TeamId, number>
  groove: Record<TeamId, number>
  chord: string
  winner?: TeamId
  via?: EndRoundResult['via']
  mvp?: string
}

export default function StageView({ onSwitchMode }: { onSwitchMode: () => void }) {
  const jam = useSupaJam('stage', 'Stage')
  const { onPulse, onMove, onSnapshotSaved, uploadThumb, broadcastState, sendPulse, sendTick, endRound, status, people, online } = jam

  const canvasRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<VisualEngine | null>(null)
  const [state, setState] = useState<StageState>(DEFAULT_STATE)
  const stateRef = useRef(state)
  stateRef.current = state
  const onlineRef = useRef(online)
  onlineRef.current = online

  // miembros por equipo (Presence)
  const members = useMemo(() => {
    const m = zeroTeams()
    for (const p of people) if (p.role === 'pad' && p.team && p.team in m) m[p.team as TeamId]++
    return m
  }, [people])
  const membersRef = useRef(members)
  membersRef.current = members

  const [audioOn, setAudioOn] = useState(false)
  const [feed, setFeed] = useState<FeedItem[]>([])
  const [drawer, setDrawer] = useState(false)
  const [hits, setHits] = useState(0)
  const [syncBurst, setSyncBurst] = useState<{ n: number; key: number } | null>(null)
  const [ranking, setRanking] = useState<Ranked[]>([])
  const [roomLatency, setRoomLatency] = useState<number | null>(null)
  const [game, setGame] = useState<GameUI>({
    phase: 'lobby', remaining: 0, round: 0, points: zeroTeams(), groove: zeroTeams(), chord: 'Am',
  })

  const recent = useRef<{ id: string; t: number }[]>([])
  const lastSync = useRef(0)
  const hitLog = useRef<{ id: string; author: string; t: number }[]>([])
  const lats = useRef<number[]>([])

  // ---------- motor de juego (refs: nada de re-render por cada corchea) ----------
  const t0 = useRef(performance.now() + 300)
  const nextStep = useRef(0)
  const patterns = useRef(emptyPatterns())
  const g = useRef({
    phase: 'lobby' as GamePhase,
    phaseEnd: 0,
    round: 0,
    points: zeroTeams(),
    people: new Map<string, { author: string; team: TeamId; points: number }>(),
    stepHits: new Map<string, Set<string>>(),
    winner: undefined as TeamId | undefined,
    via: undefined as EndRoundResult['via'] | undefined,
    mvp: undefined as string | undefined,
  })

  const grooveNow = useCallback((): Record<TeamId, number> => {
    const out = zeroTeams()
    for (const t of TEAM_IDS) out[t] = Math.round((g.current.points[t] / Math.max(1, membersRef.current[t])) * 10) / 10
    return out
  }, [])

  // ---------- canvas + loop ----------
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const engine = new VisualEngine(canvas)
    engine.setTeams(TEAMS.map((t) => ({ id: t.id, color: t.color, label: t.name, emoji: t.emoji })))
    engineRef.current = engine
    let raf = 0
    let last = performance.now()
    const loop = (now: number) => {
      engine.frame(now - last)
      last = now
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    const onResize = () => engine.resize()
    window.addEventListener('resize', onResize)
    return () => {
      cancelAnimationFrame(raf)
      window.removeEventListener('resize', onResize)
      engineRef.current = null
    }
  }, [])

  useEffect(() => {
    const e = engineRef.current
    if (!e) return
    e.setPalette(state.palette)
    e.setPattern(state.pattern)
    e.setEnergy(state.energy)
  }, [state])

  useEffect(() => {
    engineRef.current?.setPeople(people.filter((p) => p.role !== 'stage'))
  }, [people])

  useEffect(() => {
    engineRef.current?.setBattle(game.phase !== 'lobby')
  }, [game.phase])

  useEffect(() => {
    broadcastState(stateRef.current)
  }, [state.palette, state.pattern, broadcastState])
  useEffect(() => {
    const id = window.setInterval(() => broadcastState(stateRef.current), 2000)
    return () => window.clearInterval(id)
  }, [broadcastState])

  const fireSync = useCallback((n: number) => {
    if (g.current.phase === 'battle') return // en batalla manda el combate
    engineRef.current?.sync(n)
    audio.play('drop', -5, 1)
    audio.play('chroma', 2, 0.8)
    audio.play('nova', 7, 0.7)
    setSyncBurst({ n, key: Date.now() })
  }, [])

  // ---------- cierre de ronda ----------
  const finishBattle = useCallback(async () => {
    const st = g.current
    const scores = Object.fromEntries(
      TEAM_IDS.map((t) => [t, { points: st.points[t], members: membersRef.current[t] }]),
    ) as Record<TeamId, { points: number; members: number }>
    let mvp: { author: string; points: number } | null = null
    for (const p of st.people.values()) if (!mvp || p.points > mvp.points) mvp = { author: p.author, points: p.points }
    st.mvp = mvp?.author
    const res = await endRound({ round_no: st.round, scores, mvp: mvp?.author ?? null, mvp_points: mvp?.points ?? 0 })
    st.winner = res.winner
    st.via = res.via
    engineRef.current?.victory(res.winner)
    audio.play('drop', -5, 1)
    audio.play('chroma', 2, 0.9)
    setState((s) => ({ ...s, palette: nextOf(PALETTE_NAMES, s.palette) }))
  }, [endRound])

  // ---------- scheduler: metrónomo + loop + fases + ticks ----------
  useEffect(() => {
    const scheduleStep = (n: number, time: number) => {
      const idx = n % STEPS_PER_LOOP
      const ctxT = audio.toCtxTime(time)
      const on = audio.enabled
      if (on && n % 2 === 0) audio.click(ctxT, n % STEPS_PER_BAR === 0)
      for (const team of TEAMS) {
        const slot = patterns.current[team.id][idx]
        for (const [padIdx, ev] of slot) {
          if (ev.from === n) continue // se tocó en vivo en este mismo paso
          if (on) audio.sound(team.pads[padIdx].sound, notesFor(team.id, team.pads[padIdx], n), ev.vel, ctxT)
          ev.vel *= 0.8
          if (ev.vel < 0.15) slot.delete(padIdx)
        }
      }
      if (n % 2 === 0) {
        const delay = Math.max(0, time - performance.now())
        const st = g.current
        const groove = grooveNow()
        sendTick({
          beat: n / 2, inMs: delay, phase: st.phase,
          remainingMs: st.phase === 'lobby' ? 0 : Math.max(0, st.phaseEnd - time),
          round: st.round, groove, chord: chordAtStep(n).name, winner: st.phase === 'results' ? st.winner : undefined,
          mvp: st.phase === 'results' ? st.mvp : undefined,
        })
        window.setTimeout(() => {
          engineRef.current?.beat(n % STEPS_PER_BAR === 0)
          const maxPts = Math.max(1, ...TEAM_IDS.map((t) => st.points[t]))
          engineRef.current?.setTeamPower(Object.fromEntries(TEAM_IDS.map((t) => [t, Math.max(0, st.points[t]) / maxPts])))
          setGame({
            phase: st.phase, remaining: st.phaseEnd - performance.now(), round: st.round,
            points: { ...st.points }, groove, chord: chordAtStep(n).name, winner: st.winner, via: st.via, mvp: st.mvp,
          })
        }, delay)
        // en el lobby, cambiar de patrón visual cada 8 compases
        if (st.phase === 'lobby' && n > 0 && n % (STEPS_PER_BAR * 8) === 0) {
          setState((s) => ({ ...s, pattern: nextOf(PATTERNS, s.pattern) }))
        }
      }
    }

    const id = window.setInterval(() => {
      const now = performance.now()
      const st = g.current
      if (st.phase === 'countdown' && now >= st.phaseEnd) {
        st.phase = 'battle'
        st.phaseEnd += BATTLE_MS
        engineRef.current?.sync(6)
        setState((s) => ({ ...s, pattern: nextOf(PATTERNS, s.pattern) }))
      } else if (st.phase === 'battle' && now >= st.phaseEnd) {
        st.phase = 'results'
        st.phaseEnd = now + RESULTS_MS
        void finishBattle()
      } else if (st.phase === 'results' && now >= st.phaseEnd) {
        st.phase = 'lobby'
        st.winner = undefined
        st.via = undefined
      }
      let nextTime = t0.current + nextStep.current * STEP_MS
      if (nextTime < now - STEP_MS) {
        // la pestaña estuvo dormida: saltar al presente
        nextStep.current = Math.ceil((now - t0.current) / STEP_MS)
        nextTime = t0.current + nextStep.current * STEP_MS
      }
      while (nextTime < now + LOOKAHEAD_MS) {
        scheduleStep(nextStep.current, nextTime)
        nextStep.current++
        nextTime = t0.current + nextStep.current * STEP_MS
      }
    }, 25)
    return () => window.clearInterval(id)
  }, [sendTick, grooveNow, finishBattle])

  const startBattle = useCallback(() => {
    const st = g.current
    if (st.phase === 'countdown' || st.phase === 'battle') return
    const now = performance.now()
    const barMs = STEP_MS * STEPS_PER_BAR
    st.round += 1
    st.phase = 'countdown'
    st.phaseEnd = t0.current + Math.ceil((now + 3000 - t0.current) / barMs) * barMs
    st.points = zeroTeams()
    st.people.clear()
    st.stepHits.clear()
    st.winner = undefined
    st.mvp = undefined
    patterns.current = emptyPatterns()
  }, [])

  // ---------- pulsos entrantes ----------
  useEffect(() => {
    return onPulse((p: PulsePayload) => {
      const now = performance.now()
      engineRef.current?.trigger(p)
      setHits((h) => h + 1)
      setState((s) => {
        const energy = Math.round(Math.max(10, Math.min(100, s.energy * 0.85 + p.intensity * 100 * 0.15)))
        return energy === s.energy ? s : { ...s, energy }
      })

      const team = p.team && (TEAM_IDS as string[]).includes(p.team) ? teamById(p.team) : null
      let pts: number | undefined
      if (team && p.pad !== undefined && team.pads[p.pad]) {
        const pad = team.pads[p.pad]
        // cuantizar a la corchea más cercana
        const n = Math.round((now - t0.current) / STEP_MS)
        const at = t0.current + n * STEP_MS
        const vel = 0.45 + 0.55 * p.intensity
        audio.sound(pad.sound, notesFor(team.id, pad, n), vel, audio.toCtxTime(at > now + 3 ? at : now))
        // grabar en el loop: la música se va armando sola
        const slot = patterns.current[team.id][((n % STEPS_PER_LOOP) + STEPS_PER_LOOP) % STEPS_PER_LOOP]
        const prev = slot.get(p.pad)
        slot.set(p.pad, { vel: Math.max(prev?.vel ?? 0, vel), from: n })

        const st = g.current
        let target: TeamId | undefined
        if (st.phase === 'battle') {
          const acc = p.acc ?? accuracyAt(now - (p.lat ?? 60), t0.current)
          pts = pointsFor(acc)
          // objetivo: la banda rival que va ganando (todos contra el puntero)
          const rivals = TEAM_IDS.filter((t) => t !== team.id)
          const best = Math.max(...rivals.map((t) => st.points[t]))
          const leaders = rivals.filter((t) => st.points[t] === best)
          target = leaders[Math.floor(Math.random() * leaders.length)]
          if (pts > 0) {
            const key = `${n}-${team.id}`
            const set = st.stepHits.get(key) ?? new Set<string>()
            const mates = set.has(p.id) ? 0 : set.size
            pts += 2 * mates // bonus por tocar junto a tu equipo
            set.add(p.id)
            st.stepHits.set(key, set)
            if (mates > 0) engineRef.current?.beam(team.id, target, mates + 1)
            else engineRef.current?.attack(team.id, target, acc)
          } else {
            engineRef.current?.fizzle(team.id)
          }
          st.points[team.id] += pts
          const person = st.people.get(p.id) ?? { author: p.author, team: team.id, points: 0 }
          person.points += pts
          person.author = p.author
          st.people.set(p.id, person)
        }
        const vs = target && pts !== undefined && pts > 0 ? ` → ${teamById(target).emoji}` : ''
        setFeed((f) => [{ key: ++feedKey, author: p.author, label: `${team.emoji} ${pad.label}${vs}`, color: team.color, pts }, ...f].slice(0, 6))
      } else {
        audio.play(p.type, p.noteIndex, p.intensity)
        setFeed((f) => [{ key: ++feedKey, author: p.author, label: p.type.toUpperCase(), color: p.color }, ...f].slice(0, 6))
      }

      if (typeof p.lat === 'number' && p.id !== CLIENT_ID) {
        lats.current.push(p.lat)
        if (lats.current.length > 40) lats.current.shift()
      }
      if (p.id !== CLIENT_ID) hitLog.current.push({ id: p.id, author: p.author, t: now })

      recent.current = recent.current.filter((r) => now - r.t < SYNC_WINDOW_MS)
      recent.current.push({ id: p.id, t: now })
      const distinct = new Set(recent.current.map((r) => r.id)).size
      if (distinct >= syncThreshold(onlineRef.current) && now - lastSync.current > SYNC_COOLDOWN_MS) {
        lastSync.current = now
        recent.current = []
        fireSync(distinct)
      }
    })
  }, [onPulse, fireSync])

  useEffect(() => onMove((m) => engineRef.current?.move(m)), [onMove])

  // ranking (MVP en batalla, toques en lobby) + latencia
  useEffect(() => {
    const id = window.setInterval(() => {
      const now = performance.now()
      const st = g.current
      if (st.phase === 'battle' || st.phase === 'results') {
        setRanking([...st.people.entries()].map(([id, p]) => ({ id, author: p.author, score: p.points, team: p.team }))
          .sort((a, b) => b.score - a.score).slice(0, 5))
      } else {
        hitLog.current = hitLog.current.filter((h) => now - h.t < RANK_WINDOW_MS)
        const by = new Map<string, Ranked>()
        for (const h of hitLog.current) {
          const r = by.get(h.id) ?? { id: h.id, author: h.author, score: 0 }
          r.score++
          r.author = h.author
          by.set(h.id, r)
        }
        setRanking([...by.values()].sort((a, b) => b.score - a.score).slice(0, 5))
      }
      setRoomLatency(median(lats.current))
    }, 1000)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    return onSnapshotSaved((id) => {
      const c = canvasRef.current
      if (!c) return
      const W = 640
      const off = document.createElement('canvas')
      off.width = W
      off.height = Math.round((W * c.height) / c.width)
      off.getContext('2d')?.drawImage(c, 0, 0, off.width, off.height)
      off.toBlob((blob) => { if (blob) void uploadThumb(id, blob) }, 'image/jpeg', 0.78)
    })
  }, [onSnapshotSaved, uploadThumb])

  useEffect(() => {
    if (!syncBurst) return
    const t = window.setTimeout(() => setSyncBurst(null), 1600)
    return () => window.clearTimeout(t)
  }, [syncBurst])

  // atajos: B = batalla, S = sync, 1–4 = batería de prueba
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement) return
      const k = e.key.toLowerCase()
      if (k === 's') return fireSync(8)
      if (k === 'b') return startBattle()
      const i = Number(e.key) - 1
      const drums = TEAMS[0]
      if (i >= 0 && i < 4) {
        const pad = drums.pads[i]
        sendPulse({ type: pad.fx, color: drums.color, intensity: 0.7, noteIndex: 0, team: 'drums', pad: i, acc: accuracyAt(performance.now(), t0.current) })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sendPulse, fireSync, startBattle])

  const toggleAudio = useCallback(async () => {
    if (audio.enabled) {
      await audio.disable()
      setAudioOn(false)
    } else {
      setAudioOn(await audio.enable())
    }
  }, [])

  const replay = useCallback((s: Snapshot) => {
    const pattern = (PATTERNS as string[]).includes(s.pattern) ? (s.pattern as PatternName) : 'wave'
    const palette = PALETTES[s.palette] ? s.palette : 'cyber'
    setState({ palette, pattern, energy: s.energy })
    engineRef.current?.trigger({ type: 'drop', color: PALETTES[palette][0], intensity: s.energy / 100, noteIndex: -5, author: s.author, id: 'replay' })
    audio.play('drop', -5, s.energy / 100)
  }, [])

  const padUrl = useMemo(() => {
    const u = new URL(window.location.href)
    u.search = '?mode=pad'
    u.hash = ''
    return u.toString()
  }, [])
  const isLocalhost = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname)
  const maxGroove = Math.max(1, ...TEAM_IDS.map((t) => game.groove[t]))
  const winnerTeam = game.winner ? teamById(game.winner) : null

  const stack: { label: string; ok: boolean }[] = [
    { label: 'Realtime Broadcast', ok: status === 'live' },
    { label: 'Presence', ok: status === 'live' && people.length > 0 },
    { label: 'Postgres', ok: jam.configured && !jam.snapError },
    { label: 'Postgres Changes', ok: jam.pgChanges },
    { label: 'Storage', ok: jam.thumbTick > 0 },
    { label: 'Auth anónima', ok: jam.authed },
    { label: 'Edge Functions', ok: jam.lastVia === 'edge' },
    { label: 'RPC', ok: jam.configured },
  ]

  return (
    <div className="fixed inset-0 overflow-hidden bg-void select-none">
      <canvas ref={canvasRef} className="absolute inset-0" />

      {/* --- top bar --- */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between p-6">
        <div className="pointer-events-auto">
          <div className="flex items-center gap-3">
            <div className="h-3 w-3 animate-pulse rounded-full bg-supa shadow-[0_0_18px_#3ecf8e]" />
            <h1 className="font-mono text-2xl font-bold tracking-tight drop-shadow-[0_2px_8px_rgba(0,0,0,.9)]">
              Supa<span className="text-supa">Jam</span> <span className="text-white/50">Rosario</span>
            </h1>
          </div>
          <p className="mt-1 pl-6 font-mono text-xs uppercase tracking-[0.25em] text-white/40 drop-shadow-[0_1px_4px_rgba(0,0,0,.9)]">
            Batalla de Bandas · Supabase Builder Day
          </p>

          {/* marcador de equipos */}
          <div className="mt-5 w-72 rounded-2xl border border-white/10 bg-black/55 p-3 backdrop-blur-md">
            <div className="mb-2 flex items-center justify-between text-xs font-semibold uppercase tracking-wider text-white/60">
              <span className="flex items-center gap-1.5"><Swords className="h-3.5 w-3.5 text-supa" /> Ronda {game.round || '—'}</span>
              <span className="font-mono text-white/70">{game.chord}</span>
            </div>
            <div className="space-y-2">
              {TEAMS.map((t) => (
                <div key={t.id}>
                  <div className="flex items-center justify-between text-sm">
                    <span className="flex items-center gap-1.5">
                      <span>{t.emoji}</span>
                      <span className="font-semibold" style={{ color: t.color }}>{t.name}</span>
                      <span className="font-mono text-[11px] text-white/40">×{members[t.id]}</span>
                    </span>
                    <span className="font-mono text-xs tabular-nums text-white/80">{game.groove[t.id]}</span>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/10">
                    <div className="h-full rounded-full transition-all duration-300" style={{ width: `${Math.max(2, (game.groove[t.id] / maxGroove) * 100)}%`, background: t.color, boxShadow: `0 0 10px ${t.color}` }} />
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-2 text-[10px] text-white/40">Puntos por integrante · a tiempo suma, fuera de tiempo resta</p>
            {(game.phase === 'lobby' || game.phase === 'results') && (
              <button
                onClick={startBattle}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl bg-supa py-2 text-sm font-bold text-black transition hover:brightness-110"
              >
                <Swords className="h-4 w-4" /> Empezar batalla <span className="font-mono text-[10px] opacity-60">(B)</span>
              </button>
            )}
          </div>

          {/* MVP / top jammers */}
          <div className="mt-3 w-72 rounded-2xl border border-white/10 bg-black/50 p-3 backdrop-blur-md">
            <div className="mb-1.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-white/60">
              <Trophy className="h-3.5 w-3.5 text-amber-300" /> {game.phase === 'battle' || game.phase === 'results' ? 'MVP de la ronda' : 'Top jammers · 60 s'}
            </div>
            {ranking.length === 0 && <p className="text-xs text-white/40">Nadie tocó todavía…</p>}
            <ol className="space-y-0.5">
              {ranking.map((r, i) => (
                <li key={r.id} className="flex items-center gap-2 text-sm">
                  <span className={`w-4 font-mono text-xs ${i === 0 ? 'text-amber-300' : 'text-white/40'}`}>{i + 1}</span>
                  {r.team && <span>{teamById(r.team).emoji}</span>}
                  <span className="min-w-0 flex-1 truncate">{r.author}</span>
                  <span className="font-mono text-xs tabular-nums text-white/70">{r.score}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>

        {/* timer central */}
        {game.phase === 'battle' && (
          <div className="pointer-events-none absolute left-1/2 top-20 -translate-x-1/2 text-center">
            <div className="font-mono text-6xl font-black tabular-nums drop-shadow-[0_0_20px_rgba(0,0,0,.9)]">{fmtTime(game.remaining)}</div>
            <div className="font-mono text-xs uppercase tracking-[0.4em] text-supa">batalla en curso</div>
          </div>
        )}

        <div className="pointer-events-auto flex items-center gap-3">
          <StatusPill status={status} />
          <div className="flex items-center gap-2 rounded-full border border-white/10 bg-black/50 px-4 py-2 backdrop-blur-md" title="Latencia mediana celular → Stage (Realtime)">
            <Activity className="h-4 w-4 text-supa" />
            <span className="font-mono text-sm tabular-nums">{roomLatency === null ? '— ms' : `${roomLatency} ms`}</span>
          </div>
          <div className="flex items-center gap-2 rounded-full border border-white/10 bg-black/50 px-4 py-2 backdrop-blur-md">
            <Users className="h-4 w-4 text-supa" />
            <span className="font-mono text-lg font-bold tabular-nums">{online}</span>
            <span className="text-sm text-white/60">conectados</span>
          </div>
          <button onClick={toggleAudio} className="flex items-center gap-2 rounded-full border border-white/10 bg-black/50 px-4 py-2 text-sm backdrop-blur-md transition hover:bg-white/10">
            {audioOn ? <Volume2 className="h-4 w-4 text-supa" /> : <VolumeX className="h-4 w-4 text-white/60" />}
            {audioOn ? 'Audio ON' : 'Audio OFF'}
          </button>
          <button onClick={() => setDrawer(true)} className="flex items-center gap-2 rounded-full border border-white/10 bg-black/50 px-4 py-2 text-sm backdrop-blur-md transition hover:bg-white/10">
            <Camera className="h-4 w-4" /> Snapshots
            <span className="rounded-full bg-white/10 px-2 font-mono text-xs">{jam.snapshots.length}</span>
          </button>
        </div>
      </div>

      {!jam.configured && (
        <div className="absolute left-1/2 top-48 -translate-x-1/2 rounded-xl border border-amber-400/40 bg-amber-500/10 px-5 py-3 text-sm text-amber-200 backdrop-blur-md">
          <b>Modo local:</b> faltan las variables de Supabase. Teclas: <b>B</b> batalla, <b>1–4</b> batería, <b>S</b> sync.
        </div>
      )}

      {/* --- cuenta regresiva --- */}
      {game.phase === 'countdown' && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <div key={Math.ceil(game.remaining / 1000)} className="sync-burst font-mono text-[18vw] font-black leading-none text-white drop-shadow-[0_0_50px_rgba(62,207,142,.9)]">
            {Math.max(1, Math.ceil(game.remaining / 1000))}
          </div>
          <div className="font-mono text-2xl uppercase tracking-[0.4em] text-supa">¡prepárense!</div>
        </div>
      )}

      {/* --- resultado --- */}
      {game.phase === 'results' && (
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center bg-black/30">
          {winnerTeam ? (
            <>
              <div className="font-mono text-xl uppercase tracking-[0.5em] text-white/70">Ronda {game.round} · ganó</div>
              <div className="sync-burst-in mt-2 text-[9vw] font-black leading-none" style={{ color: winnerTeam.color, textShadow: `0 0 60px ${winnerTeam.color}` }}>
                {winnerTeam.emoji} {winnerTeam.name.toUpperCase()}
              </div>
              {game.mvp && <div className="mt-4 text-2xl">MVP: <b className="text-amber-300">{game.mvp}</b></div>}
              <div className="mt-3 font-mono text-xs uppercase tracking-widest text-white/50">
                {game.via === 'edge' ? '✓ resultado calculado en una Supabase Edge Function' : game.via === 'db' ? '✓ guardado en Postgres' : 'modo local'}
              </div>
            </>
          ) : (
            <div className="font-mono text-3xl text-white/80">Calculando resultado…</div>
          )}
        </div>
      )}

      {/* --- SYNC overlay --- */}
      {syncBurst && game.phase !== 'results' && game.phase !== 'countdown' && (
        <div key={syncBurst.key} className="sync-burst pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <div className="font-mono text-[11vw] font-black leading-none tracking-tighter text-white drop-shadow-[0_0_40px_rgba(62,207,142,.9)]">
            SYNC <span className="text-supa">×{syncBurst.n}</span>
          </div>
          <div className="mt-2 font-mono text-xl uppercase tracking-[0.4em] text-white/80">la sala tocó junta</div>
        </div>
      )}

      {!audioOn && (
        <button
          onClick={toggleAudio}
          className="absolute left-1/2 top-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-3 rounded-full border border-supa/50 bg-black/70 px-8 py-5 text-xl font-semibold backdrop-blur-xl transition hover:scale-105 hover:bg-supa/20"
        >
          <Play className="h-6 w-6 fill-supa text-supa" /> Activar Audio
        </button>
      )}

      {/* --- feed --- */}
      <div className="pointer-events-none absolute bottom-6 left-6 flex flex-col-reverse gap-2">
        {feed.map((f, i) => (
          <div key={f.key} className="feed-in flex items-center gap-2 rounded-full border border-white/10 bg-black/50 px-3 py-1.5 backdrop-blur-md" style={{ opacity: 1 - i * 0.14 }}>
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: f.color, boxShadow: `0 0 10px ${f.color}` }} />
            <span className="font-mono text-xs font-bold" style={{ color: f.color }}>{f.label}</span>
            <span className="text-sm text-white/80">{f.author}</span>
            {f.pts !== undefined && (
              <span className={`font-mono text-xs font-bold ${f.pts > 0 ? 'text-supa' : 'text-red-400'}`}>{f.pts > 0 ? `+${f.pts}` : f.pts}</span>
            )}
          </div>
        ))}
        <div className="mb-1 flex gap-4 rounded-full bg-black/40 px-3 py-1 font-mono text-[11px] uppercase tracking-widest text-white/50 backdrop-blur-sm">
          <span>paleta <b className="text-white/85">{state.palette}</b></span>
          <span>patrón <b className="text-white/85">{state.pattern}</b></span>
          <span>energía <b className="text-white/85">{state.energy}</b></span>
          <span>hits <b className="text-white/85">{hits}</b></span>
        </div>
      </div>

      {/* --- stack de Supabase en uso --- */}
      <div className="pointer-events-none absolute bottom-6 left-1/2 hidden -translate-x-1/2 flex-wrap justify-center gap-1.5 xl:flex" style={{ maxWidth: 560 }}>
        {stack.map((s) => (
          <span key={s.label} className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] backdrop-blur-sm ${s.ok ? 'border-supa/40 bg-supa/10 text-supa' : 'border-white/10 bg-black/40 text-white/35'}`}>
            {s.ok ? '●' : '○'} {s.label}
          </span>
        ))}
      </div>

      {/* --- QR --- */}
      <div className="absolute bottom-6 right-6 flex flex-col items-center gap-2 rounded-2xl border border-white/10 bg-black/60 p-4 backdrop-blur-md">
        <div className="rounded-xl bg-white p-2">
          <QRCodeSVG value={padUrl} size={150} bgColor="#ffffff" fgColor="#05050a" level="M" />
        </div>
        <div className="flex items-center gap-1.5 text-sm font-semibold">
          <Radio className="h-4 w-4 text-supa" /> Escaneá y sumate a una banda
        </div>
        {isLocalhost && (
          <p className="max-w-[170px] text-center text-[10px] leading-tight text-amber-300/90">
            Estás en localhost: abrí la Stage con la IP de red (la que muestra <code>npm run dev</code>) para que el QR funcione.
          </p>
        )}
        <button onClick={onSwitchMode} className="text-[10px] text-white/30 underline-offset-2 hover:text-white/70 hover:underline">abrir modo Pad</button>
      </div>

      {/* --- drawer --- */}
      <div className={`absolute inset-y-0 right-0 z-20 flex w-[400px] flex-col border-l border-white/10 bg-[#0a0a12]/90 backdrop-blur-xl transition-transform duration-300 ${drawer ? 'translate-x-0' : 'translate-x-full'}`}>
        <div className="flex items-center justify-between border-b border-white/10 p-5">
          <div>
            <h2 className="text-lg font-semibold">Snapshots y rondas</h2>
            <p className="text-xs text-white/50">Postgres + Storage + Postgres Changes</p>
          </div>
          <button onClick={() => setDrawer(false)} className="rounded-full p-2 hover:bg-white/10" aria-label="Cerrar"><X className="h-5 w-5" /></button>
        </div>
        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {jam.rounds.length > 0 && (
            <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3">
              <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-white/60">Historial de rondas</p>
              {jam.rounds.map((r) => {
                const t = teamById(r.winner)
                return (
                  <div key={r.id} className="flex items-center justify-between py-0.5 text-sm">
                    <span className="text-white/50">Ronda {r.round_no}</span>
                    <span style={{ color: t.color }}>{t.emoji} {t.name}</span>
                    <span className="truncate text-xs text-white/50">MVP {r.mvp ?? '—'}</span>
                  </div>
                )
              })}
            </div>
          )}
          {jam.snapError && <p className="rounded-lg bg-red-500/10 p-3 text-xs text-red-300">{jam.snapError}</p>}
          {!jam.configured && <p className="text-sm text-white/50">Configurá Supabase para guardar y ver snapshots.</p>}
          {jam.configured && jam.snapshots.length === 0 && (
            <p className="text-sm text-white/50">Todavía no hay snapshots. Tocá “Guardar Snapshot en Vivo” desde un celular.</p>
          )}
          {jam.snapshots.map((s, i) => (
            <div key={s.id} className="overflow-hidden rounded-xl border border-white/5 bg-white/[0.03] transition hover:border-white/15">
              <div className="relative aspect-video w-full bg-black">
                <Thumb id={s.id} tick={jam.thumbTick} palette={s.palette} className="h-full w-full object-cover" />
                {i < 3 && <span className="absolute left-2 top-2 rounded-full bg-black/70 px-2 py-0.5 font-mono text-[11px] font-bold text-amber-300">#{i + 1}</span>}
              </div>
              <div className="flex items-center gap-3 p-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{s.author}</p>
                  <p className="font-mono text-[11px] text-white/50">{s.palette} · {s.pattern} · E{s.energy}</p>
                </div>
                <button onClick={() => replay(s)} className="rounded-lg p-2 text-white/60 transition hover:bg-white/10 hover:text-white" title="Reproducir"><ChevronRight className="h-4 w-4" /></button>
                <button onClick={() => void jam.vote(s)} className="flex items-center gap-1 rounded-lg bg-white/5 px-2.5 py-1.5 font-mono text-sm transition hover:bg-pink-500/20" title="+1">
                  <Heart className="h-3.5 w-3.5 text-pink-400" /> {s.votes}
                </button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
