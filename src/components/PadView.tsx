import { useCallback, useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react'
import { Activity, Check, Heart, Loader2, MonitorPlay, Move, Music, RefreshCw, Save, Users, Zap } from 'lucide-react'
import { CLIENT_ID, useSupaJam } from '../hooks/useSupaJam'
import { PALETTES, colorFor } from '../lib/types'
import {
  BEAT_MS, TEAMS, TEAM_IDS, accuracyAt, judge, nextTeam, pointsFor, teamById,
  type Judge, type TeamId, type TickPayload,
} from '../lib/band'
import StatusPill from './StatusPill'
import Thumb from './Thumb'

const ALIAS_KEY = 'supajam:alias'
const ENERGY_KEY = 'supajam:energy'
const TEAM_KEY = 'supajam:team'
const MIN_GAP_MS = 70
const MOVE_GAP_MS = 110

function loadAlias(): string {
  try {
    const saved = localStorage.getItem(ALIAS_KEY)
    if (saved) return saved
    const fresh = `Builder #${Math.floor(Math.random() * 99) + 1}`
    localStorage.setItem(ALIAS_KEY, fresh)
    return fresh
  } catch {
    return `Builder #${Math.floor(Math.random() * 99) + 1}`
  }
}
function loadEnergy(): number {
  try {
    const n = Number(localStorage.getItem(ENERGY_KEY))
    return n >= 10 && n <= 100 ? n : 70
  } catch {
    return 70
  }
}
function loadTeam(): TeamId | null {
  try {
    const t = localStorage.getItem(TEAM_KEY)
    return t && (TEAM_IDS as string[]).includes(t) ? (t as TeamId) : null
  } catch {
    return null
  }
}

const JUDGE_UI: Record<Judge, { text: string; cls: string }> = {
  perfect: { text: '¡PERFECTO!', cls: 'text-supa' },
  good: { text: 'IMPACTO', cls: 'text-white' },
  miss: { text: 'FUERA DE TIEMPO', cls: 'text-red-400' },
}

export default function PadView({ onSwitchMode }: { onSwitchMode: () => void }) {
  const [alias, setAlias] = useState(loadAlias)
  const [energy, setEnergy] = useState(loadEnergy)
  const [teamId, setTeamId] = useState<TeamId | null>(loadTeam)
  const [tab, setTab] = useState<'band' | 'xy'>('band')
  const [hits, setHits] = useState<Record<number, number>>({})
  const [saving, setSaving] = useState<'idle' | 'saving' | 'ok' | 'error'>('idle')
  const [saveMsg, setSaveMsg] = useState('')
  const [cursor, setCursor] = useState<{ x: number; y: number } | null>(null)
  const [tick, setTick] = useState<TickPayload | null>(null)
  const [beat, setBeat] = useState(0)
  const [myPoints, setMyPoints] = useState(0)
  const [combo, setCombo] = useState(0)
  const [lastJudge, setLastJudge] = useState<{ j: Judge; pts: number; key: number } | null>(null)

  const lastTap = useRef(0)
  const lastMove = useRef(0)
  const clock = useRef<{ beat: number; at: number; seen: number } | null>(null)
  const roundRef = useRef(0)
  const myColor = colorFor(CLIENT_ID)

  const team = teamById(teamId ?? 'drums')
  const jam = useSupaJam('pad', alias.trim() || 'Anon', teamId ?? undefined)
  const { sendPulse, sendMove, remoteState, onTick, people, status } = jam

  useEffect(() => { try { localStorage.setItem(ALIAS_KEY, alias) } catch { /* privado */ } }, [alias])
  useEffect(() => { try { localStorage.setItem(ENERGY_KEY, String(energy)) } catch { /* privado */ } }, [energy])
  useEffect(() => { if (teamId) try { localStorage.setItem(TEAM_KEY, teamId) } catch { /* privado */ } }, [teamId])

  // asignar el equipo con menos gente (o uno al azar si no hay sala)
  useEffect(() => {
    if (teamId) return
    if (status === 'live' && people.length === 0) return // esperar al primer sync de Presence
    const counts: Record<string, number> = { drums: 0, bass: 0, chords: 0, melody: 0 }
    for (const p of people) if (p.team && p.id !== CLIENT_ID) counts[p.team] = (counts[p.team] ?? 0) + 1
    const min = Math.min(...TEAM_IDS.map((t) => counts[t]))
    const options = TEAM_IDS.filter((t) => counts[t] === min)
    setTeamId(options[Math.floor(Math.random() * options.length)])
  }, [teamId, people, status])

  // reloj compartido: la Stage manda cada negra, compensamos la latencia
  useEffect(() => {
    return onTick((t, receivedAt) => {
      const lat = jam.latency ?? 60
      const est = receivedAt + t.inMs - lat
      const c = clock.current
      if (!c || Math.abs(c.at + (t.beat - c.beat) * BEAT_MS - est) > 150) {
        clock.current = { beat: t.beat, at: est, seen: receivedAt }
      } else {
        const predicted = c.at + (t.beat - c.beat) * BEAT_MS
        clock.current = { beat: t.beat, at: predicted * 0.8 + est * 0.2, seen: receivedAt }
      }
      if (t.round !== roundRef.current && t.phase === 'countdown') {
        roundRef.current = t.round
        setMyPoints(0)
        setCombo(0)
      }
      setTick(t)
    })
  }, [onTick, jam.latency])

  // animación del pulso local
  useEffect(() => {
    let raf = 0
    let lastB = -1
    const loop = () => {
      const c = clock.current
      if (c) {
        const b = c.beat + Math.floor((performance.now() - c.at) / BEAT_MS)
        if (b !== lastB) {
          lastB = b
          setBeat(b)
        }
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [])

  const stageAlive = !!clock.current && performance.now() - clock.current.seen < 3000
  const phase = stageAlive ? tick?.phase ?? 'lobby' : 'lobby'

  const fire = useCallback(
    (padIdx: number) => {
      const now = performance.now()
      if (now - lastTap.current < MIN_GAP_MS) return
      lastTap.current = now
      const pad = team.pads[padIdx]
      const c = clock.current
      const acc = c ? accuracyAt(now, c.at) : undefined
      navigator.vibrate?.(pad.fx === 'drop' ? [30, 20, 30] : 18)
      setHits((h) => ({ ...h, [padIdx]: (h[padIdx] ?? 0) + 1 }))
      sendPulse({ type: pad.fx, color: team.color, intensity: energy / 100, noteIndex: 0, team: team.id, pad: padIdx, acc })
      if (acc !== undefined) {
        const j = judge(acc)
        const pts = pointsFor(acc)
        setLastJudge({ j, pts, key: now })
        if (phase === 'battle') {
          setMyPoints((p) => p + pts)
          setCombo((k) => (j === 'miss' ? 0 : k + 1))
        }
      }
    },
    [sendPulse, energy, team, phase],
  )

  const switchTeam = () => {
    if (phase === 'battle' || phase === 'countdown') return
    navigator.vibrate?.(15)
    setTeamId(nextTeam(team.id))
  }

  // ---------- XY ----------
  const xyPoint = (e: RPointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)) }
  }
  const onXYDown = (e: RPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = xyPoint(e)
    setCursor(p)
    lastMove.current = performance.now()
    sendMove({ ...p, color: team.color })
  }
  const onXYMove = (e: RPointerEvent<HTMLDivElement>) => {
    if (!cursor) return
    const p = xyPoint(e)
    setCursor(p)
    const now = performance.now()
    if (now - lastMove.current < MOVE_GAP_MS) return
    lastMove.current = now
    sendMove({ ...p, color: team.color })
  }
  const onXYUp = (e: RPointerEvent<HTMLDivElement>) => {
    setCursor(null)
    sendMove({ ...xyPoint(e), color: team.color, up: true })
  }

  const save = useCallback(async () => {
    if (saving === 'saving') return
    setSaving('saving')
    const res = await jam.saveSnapshot({ palette: remoteState.palette, pattern: remoteState.pattern, energy })
    if (res.ok) {
      navigator.vibrate?.([15, 40, 15])
      setSaving('ok')
      setSaveMsg('¡Snapshot guardado!')
    } else {
      setSaving('error')
      setSaveMsg(res.error ?? 'Error al guardar')
    }
    window.setTimeout(() => setSaving('idle'), 2200)
  }, [jam, remoteState, energy, saving])

  const palette = PALETTES[remoteState.palette] ?? PALETTES.cyber
  const energyPct = ((energy - 10) / 90) * 100
  const top3 = jam.snapshots.slice(0, 3)
  const maxGroove = Math.max(1, ...TEAM_IDS.map((t) => tick?.groove[t] ?? 0))
  const remaining = tick ? Math.max(0, Math.ceil(tick.remainingMs / 1000)) : 0
  const winner = tick?.winner ? teamById(tick.winner) : null
  const teammates = people.filter((p) => p.team === team.id).length || 1
  const rivals = TEAM_IDS.filter((t) => t !== team.id)
  const targetId = rivals.reduce((a, b) => ((tick?.groove[b] ?? 0) > (tick?.groove[a] ?? 0) ? b : a), rivals[0])
  const targetTeam = teamById(targetId)

  const phaseLabel =
    !stageAlive ? 'esperando la Stage…'
      : phase === 'lobby' ? 'jam libre · practicá'
        : phase === 'countdown' ? `arranca en ${remaining}…`
          : phase === 'battle' ? `⚔ ${remaining}s`
            : winner ? `ganó ${winner.emoji} ${winner.name}` : 'resultados…'

  return (
    <div
      className="fixed inset-0 flex select-none flex-col gap-2 bg-void px-3 pb-[max(env(safe-area-inset-bottom),10px)] pt-[max(env(safe-area-inset-top),10px)]"
      style={{ touchAction: 'manipulation' }}
      onContextMenu={(e) => e.preventDefault()}
    >
      {/* header */}
      <div className="flex items-center gap-2">
        <span className="h-3 w-3 shrink-0 rounded-full" style={{ background: myColor, boxShadow: `0 0 10px ${myColor}` }} />
        <input
          value={alias}
          onChange={(e) => setAlias(e.target.value.slice(0, 24))}
          placeholder="Tu nombre / handle"
          aria-label="Tu nombre / handle"
          className="min-w-0 flex-1 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-base font-medium outline-none placeholder:text-white/30 focus:border-supa/60"
        />
        <div className="flex flex-col items-end gap-1">
          <StatusPill status={status} compact />
          <div className="flex items-center gap-2 text-[11px] text-white/60">
            <span className="flex items-center gap-0.5"><Users className="h-3 w-3" /><span className="font-mono tabular-nums">{jam.online}</span></span>
            <span className="flex items-center gap-0.5"><Activity className="h-3 w-3 text-supa" /><span className="font-mono tabular-nums">{jam.latency ?? '—'}ms</span></span>
          </div>
        </div>
      </div>

      {/* equipo + fase */}
      <div
        className="relative overflow-hidden rounded-2xl border px-3 py-2.5"
        style={{ borderColor: `${team.color}66`, background: `linear-gradient(120deg, ${team.color}30, #0b0b14 70%)` }}
      >
        <div className="flex items-center gap-3">
          <span className="text-3xl">{team.emoji}</span>
          <div className="min-w-0 flex-1">
            <p className="text-[10px] uppercase tracking-widest text-white/50">
              {phase === 'battle' ? <>🎯 atacando a <b style={{ color: targetTeam.color }}>{targetTeam.emoji} {targetTeam.name}</b></> : <>Tu banda · {teammates} {teammates === 1 ? 'persona' : 'personas'}</>}
            </p>
            <p className="text-xl font-black leading-tight" style={{ color: team.color }}>{team.name.toUpperCase()}</p>
          </div>
          <div className="text-right">
            <p className="font-mono text-[11px] text-white/70">{phaseLabel}</p>
            {phase === 'battle' || phase === 'results' ? (
              <p className="font-mono text-lg font-bold tabular-nums">{myPoints} pts{combo > 2 && <span className="ml-1 text-xs text-supa">×{combo}</span>}</p>
            ) : (
              <button onClick={switchTeam} className="mt-0.5 inline-flex items-center gap-1 rounded-lg bg-white/10 px-2 py-1 text-[11px]">
                <RefreshCw className="h-3 w-3" /> cambiar
              </button>
            )}
          </div>
        </div>
        {/* barras de los 4 equipos */}
        <div className="mt-2 grid grid-cols-4 gap-1.5">
          {TEAMS.map((t) => (
            <div key={t.id} className="flex flex-col gap-0.5">
              <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
                <div className="h-full rounded-full transition-all" style={{ width: `${Math.max(3, ((tick?.groove[t.id] ?? 0) / maxGroove) * 100)}%`, background: t.color }} />
              </div>
              <span className="text-center text-[9px] text-white/50">{t.emoji} {tick?.groove[t.id] ?? 0}</span>
            </div>
          ))}
        </div>
      </div>

      {/* pulso + tabs */}
      <div className="flex items-center gap-2">
        <div className="flex flex-1 items-center gap-1.5">
          {[0, 1, 2, 3].map((i) => {
            const on = stageAlive && ((beat % 4) + 4) % 4 === i
            return (
              <span
                key={i}
                className="h-3 flex-1 rounded-full transition-all duration-75"
                style={{ background: on ? (i === 0 ? '#fff' : team.color) : 'rgba(255,255,255,.08)', boxShadow: on ? `0 0 14px ${team.color}` : 'none' }}
              />
            )
          })}
          <span className="ml-1 w-6 font-mono text-[10px] text-white/50">{tick?.chord ?? ''}</span>
        </div>
        <div className="flex rounded-lg border border-white/10 bg-white/[0.03] p-0.5 text-xs font-semibold">
          <button onClick={() => setTab('band')} className={`flex items-center gap-1 rounded-md px-2 py-1 ${tab === 'band' ? 'bg-white/10' : 'text-white/45'}`}><Music className="h-3.5 w-3.5" />Banda</button>
          <button onClick={() => setTab('xy')} className={`flex items-center gap-1 rounded-md px-2 py-1 ${tab === 'xy' ? 'bg-white/10' : 'text-white/45'}`}><Move className="h-3.5 w-3.5" />XY</button>
        </div>
      </div>

      {/* pads del instrumento / XY */}
      {tab === 'band' ? (
        <div className="relative grid min-h-0 flex-1 grid-cols-2 grid-rows-2 gap-2.5">
          {team.pads.map((pad, i) => (
            <button
              key={pad.label}
              onPointerDown={(e) => { e.preventDefault(); fire(i) }}
              className="relative overflow-hidden rounded-3xl border text-left outline-none active:brightness-125"
              style={{
                borderColor: `${team.color}55`,
                background: `radial-gradient(120% 120% at 30% 20%, ${team.color}38 0%, ${team.color}0d 55%, #0b0b14 100%)`,
                boxShadow: `inset 0 0 30px ${team.color}22`,
              }}
            >
              {(hits[i] ?? 0) > 0 && (
                <span key={hits[i]} className="pad-hit pointer-events-none absolute inset-0 rounded-3xl" style={{ background: `radial-gradient(circle at 50% 50%, ${team.color}99, transparent 70%)` }} />
              )}
              <span className="absolute bottom-4 left-4 font-mono text-2xl font-black tracking-tight" style={{ color: team.color, textShadow: `0 0 18px ${team.color}aa` }}>
                {pad.label}
              </span>
              <span className="absolute right-4 top-4 h-3 w-3 rounded-full" style={{ background: team.color, boxShadow: `0 0 14px ${team.color}` }} />
            </button>
          ))}
          {lastJudge && (
            <span key={lastJudge.key} className={`judge-pop pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded-full bg-black/70 px-3 py-1 font-mono text-sm font-black ${JUDGE_UI[lastJudge.j].cls}`}>
              {JUDGE_UI[lastJudge.j].text}{phase === 'battle' ? ` ${lastJudge.pts > 0 ? '+' : ''}${lastJudge.pts}` : ''}
            </span>
          )}
        </div>
      ) : (
        <div
          onPointerDown={onXYDown}
          onPointerMove={onXYMove}
          onPointerUp={onXYUp}
          onPointerCancel={onXYUp}
          className="relative min-h-0 flex-1 overflow-hidden rounded-3xl border"
          style={{
            touchAction: 'none',
            borderColor: `${team.color}55`,
            backgroundImage: `linear-gradient(rgba(255,255,255,.05) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,.05) 1px, transparent 1px), radial-gradient(circle at 50% 50%, ${team.color}1f, #0b0b14 75%)`,
            backgroundSize: '32px 32px, 32px 32px, 100% 100%',
          }}
        >
          {!cursor && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 text-center text-white/45">
              <Move className="h-8 w-8" />
              <p className="text-sm">Arrastrá el dedo:<br />tu luz se mueve en la pantalla grande</p>
            </div>
          )}
          {cursor && (
            <span className="pointer-events-none absolute h-16 w-16 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: `${cursor.x * 100}%`, top: `${cursor.y * 100}%`, background: `radial-gradient(circle, #fff 0%, ${team.color} 30%, transparent 70%)` }} />
          )}
        </div>
      )}

      {/* energía (= volumen de tus toques) */}
      <div className="flex items-center gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-3 py-2">
        <Zap className="h-4 w-4 shrink-0 text-supa" />
        <input
          type="range" min={10} max={100} step={1} value={energy}
          onChange={(e) => setEnergy(Number(e.target.value))}
          className="energy w-full"
          style={{ background: `linear-gradient(90deg, #3ecf8e ${energyPct}%, rgba(255,255,255,.1) ${energyPct}%)` }}
          aria-label="Energía / Intensidad"
        />
        <span className="w-7 text-right font-mono text-sm font-bold tabular-nums">{energy}</span>
      </div>

      {top3.length > 0 && (
        <div className="grid grid-cols-3 gap-2">
          {top3.map((s, i) => {
            const done = jam.voted.has(s.id)
            return (
              <button key={s.id} disabled={done} onClick={() => { navigator.vibrate?.(15); void jam.vote(s) }} className="relative h-12 overflow-hidden rounded-xl border border-white/10 text-left active:scale-95 disabled:opacity-90">
                <Thumb id={s.id} tick={jam.thumbTick} palette={s.palette} className="absolute inset-0 h-full w-full object-cover opacity-70" />
                <span className="absolute inset-0 bg-gradient-to-t from-black/85 to-black/10" />
                <span className="absolute left-1.5 top-1 font-mono text-[10px] font-bold text-amber-300">#{i + 1}</span>
                <span className="absolute bottom-1 left-1.5 right-10 truncate text-[10px] font-medium">{s.author}</span>
                <span className={`absolute bottom-1 right-1.5 flex items-center gap-0.5 rounded-md px-1 font-mono text-[11px] ${done ? 'bg-pink-500/40' : 'bg-black/60'}`}>
                  <Heart className={`h-3 w-3 ${done ? 'fill-pink-400 text-pink-400' : 'text-pink-300'}`} />{s.votes}
                </span>
              </button>
            )
          })}
        </div>
      )}

      <div className="flex items-stretch gap-2">
        <button
          onClick={save}
          disabled={saving === 'saving' || !jam.configured}
          className={`flex flex-1 items-center justify-center gap-2 rounded-2xl py-3 text-base font-bold transition active:scale-[0.98] disabled:opacity-50 ${saving === 'error' ? 'bg-red-500 text-white' : 'bg-supa text-black shadow-[0_0_30px_rgba(62,207,142,.35)]'}`}
        >
          {saving === 'saving' ? <Loader2 className="h-5 w-5 animate-spin" /> : saving === 'ok' ? <Check className="h-5 w-5" /> : <Save className="h-5 w-5" />}
          {saving === 'ok' || saving === 'error' ? saveMsg : 'Guardar Snapshot en Vivo'}
        </button>
        <div className="flex w-14 flex-col items-center justify-center gap-1 rounded-2xl border border-white/10 bg-white/[0.03]">
          <div className="flex overflow-hidden rounded">{palette.map((c) => <span key={c} className="h-4 w-2" style={{ background: c }} />)}</div>
          <span className="font-mono text-[9px] uppercase text-white/50">{remoteState.pattern}</span>
        </div>
      </div>

      <button onClick={onSwitchMode} className="mx-auto -mt-1 flex items-center gap-1 text-[10px] text-white/30">
        <MonitorPlay className="h-3 w-3" /> modo Stage
      </button>
    </div>
  )
}
