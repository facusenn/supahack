import type { PadType } from './types'

/** Batalla de Bandas: 4 equipos = 4 instrumentos sobre un loop compartido. */

export const BPM = 120
export const BEAT_MS = 60_000 / BPM // 500 ms
export const STEP_MS = BEAT_MS / 2 // corcheas: 250 ms
export const STEPS_PER_LOOP = 16 // 2 compases de corcheas
export const STEPS_PER_BAR = 8
export const BATTLE_MS = 60_000
export const RESULTS_MS = 10_000

export type TeamId = 'drums' | 'bass' | 'chords' | 'melody'
export type Sound = 'kick' | 'snare' | 'hat' | 'crash' | 'bass' | 'stab' | 'swell' | 'arp' | 'sus' | 'lead'
export type GamePhase = 'lobby' | 'countdown' | 'battle' | 'results'

export interface TeamPad {
  label: string
  sound: Sound
  semis: number // offset en semitonos (bajo/melodía); ignorado en batería/acordes
  fx: PadType // efecto visual en la Stage
}

export interface Team {
  id: TeamId
  name: string
  emoji: string
  color: string
  pads: TeamPad[]
}

export const TEAMS: Team[] = [
  {
    id: 'drums', name: 'Batería', emoji: '🥁', color: '#FF3B5C',
    pads: [
      { label: 'BOMBO', sound: 'kick', semis: 0, fx: 'pulse' },
      { label: 'CAJA', sound: 'snare', semis: 0, fx: 'glitch' },
      { label: 'HI-HAT', sound: 'hat', semis: 0, fx: 'nova' },
      { label: 'PLATO', sound: 'crash', semis: 0, fx: 'drop' },
    ],
  },
  {
    id: 'bass', name: 'Bajo', emoji: '🎸', color: '#8B6CFF',
    pads: [
      { label: 'RAÍZ', sound: 'bass', semis: 0, fx: 'wave' },
      { label: 'QUINTA', sound: 'bass', semis: 7, fx: 'wave' },
      { label: 'OCTAVA', sound: 'bass', semis: 12, fx: 'wave' },
      { label: 'SÉPTIMA', sound: 'bass', semis: 10, fx: 'wave' },
    ],
  },
  {
    id: 'chords', name: 'Acordes', emoji: '🎹', color: '#FFB800',
    pads: [
      { label: 'STAB', sound: 'stab', semis: 0, fx: 'chroma' },
      { label: 'PAD', sound: 'swell', semis: 0, fx: 'chroma' },
      { label: 'ARPEGIO', sound: 'arp', semis: 0, fx: 'chroma' },
      { label: 'SUS', sound: 'sus', semis: 0, fx: 'chroma' },
    ],
  },
  {
    id: 'melody', name: 'Melodía', emoji: '🎤', color: '#00F0FF',
    pads: [
      { label: 'LA', sound: 'lead', semis: 0, fx: 'nova' },
      { label: 'DO', sound: 'lead', semis: 3, fx: 'nova' },
      { label: 'MI', sound: 'lead', semis: 7, fx: 'nova' },
      { label: 'SOL', sound: 'lead', semis: 10, fx: 'nova' },
    ],
  },
]

export const TEAM_IDS = TEAMS.map((t) => t.id)
export const teamById = (id: string | undefined): Team => TEAMS.find((t) => t.id === id) ?? TEAMS[0]

/** Progresión Am – F – C – G (un acorde por compás). Semitonos relativos a La. */
export const PROGRESSION = [
  { name: 'Am', root: 0, tones: [0, 3, 7] },
  { name: 'F', root: -4, tones: [-4, 0, 3] },
  { name: 'C', root: 3, tones: [3, 7, 10] },
  { name: 'G', root: -2, tones: [-2, 2, 5] },
]

export const chordAtStep = (step: number) => PROGRESSION[Math.floor(step / STEPS_PER_BAR) % PROGRESSION.length]

const hz = (base: number, semis: number) => base * Math.pow(2, semis / 12)

/** Traduce (equipo, pad, acorde actual) a frecuencias. */
export function notesFor(team: TeamId, pad: TeamPad, step: number): number[] {
  const ch = chordAtStep(step)
  switch (team) {
    case 'drums':
      return []
    case 'bass':
      return [hz(110, ch.root + pad.semis)]
    case 'chords': {
      const tones = pad.sound === 'sus' ? [ch.root, ch.root + 5, ch.root + 7] : ch.tones
      const base = tones.map((s) => hz(220, s))
      return pad.sound === 'swell' || pad.sound === 'arp' ? [...base, base[0] * 2] : base
    }
    case 'melody':
      return [hz(440, pad.semis)]
  }
}

/** Precisión 0..1 respecto de la grilla de corcheas. */
export function accuracyAt(t: number, beatT: number): number {
  const off = (((t - beatT) % STEP_MS) + STEP_MS) % STEP_MS
  const dist = Math.min(off, STEP_MS - off)
  return Math.max(0, 1 - dist / (STEP_MS / 2))
}

export type Judge = 'perfect' | 'good' | 'miss'
export function judge(acc: number): Judge {
  if (acc >= 0.8) return 'perfect'
  if (acc >= 0.55) return 'good'
  return 'miss'
}

/** Puntos por toque: a tiempo suma, fuera de tiempo resta (así spamear no conviene). */
export function pointsFor(acc: number): number {
  const j = judge(acc)
  if (j === 'perfect') return 10
  if (j === 'good') return 6
  return -4
}

/** Lo que la Stage difunde en cada negra. */
export interface TickPayload {
  beat: number
  inMs: number // el pulso ocurre dentro de inMs desde que se envió
  phase: GamePhase
  remainingMs: number
  round: number
  groove: Record<TeamId, number> // puntos por integrante
  chord: string
  winner?: TeamId
  mvp?: string
}

export interface RoundRow {
  id: string
  created_at: string
  round_no: number
  winner: TeamId
  scores: Record<TeamId, { points: number; members: number; groove: number }>
  mvp: string | null
  mvp_points: number
}

export const nextTeam = (id: TeamId): TeamId => TEAM_IDS[(TEAM_IDS.indexOf(id) + 1) % TEAM_IDS.length]
