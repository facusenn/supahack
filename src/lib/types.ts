export type PadType = 'pulse' | 'nova' | 'wave' | 'glitch' | 'chroma' | 'drop'

export type PatternName = 'wave' | 'orbit' | 'grid' | 'spiral'

export interface PulsePayload {
  type: PadType
  color: string
  intensity: number // 0..1
  noteIndex: number // grado en la escala pentatónica (puede ser negativo)
  author: string
  id: string // id del cliente que disparó
  n?: number // nonce para medir ida y vuelta
  lat?: number // latencia estimada del emisor (ms, ida)
  team?: string // Batalla de Bandas
  pad?: number // índice del pad del equipo
  acc?: number // precisión 0..1 medida en el celular
}

/** XY pad: el dedo mueve una luz en la Stage. Coordenadas normalizadas 0..1 */
export interface MovePayload {
  id: string
  author: string
  color: string
  x: number
  y: number
  up?: boolean
}

export interface Person {
  id: string
  author: string
  role: 'stage' | 'pad'
  team?: string
}

/** Estado visual compartido: la Stage es la fuente de verdad y lo difunde por broadcast. */
export interface StageState {
  palette: string
  pattern: PatternName
  energy: number // 10..100
}

export interface Snapshot {
  id: string
  created_at: string
  author: string
  palette: string
  energy: number
  pattern: string
  votes: number
}

export interface PadDef {
  type: PadType
  label: string
  hint: string
  color: string
  noteIndex: number
}

export const PADS: PadDef[] = [
  { type: 'pulse', label: 'PULSE', hint: 'onda + raíz', color: '#00F0FF', noteIndex: 0 },
  { type: 'nova', label: 'NOVA', hint: 'partículas + 5ta', color: '#FF2BD6', noteIndex: 3 },
  { type: 'wave', label: 'WAVE', hint: 'distorsión + 8va', color: '#8B6CFF', noteIndex: 5 },
  { type: 'glitch', label: 'GLITCH', hint: 'patrón + 3ra', color: '#00FF9C', noteIndex: 1 },
  { type: 'chroma', label: 'CHROMA', hint: 'paleta + 7ma', color: '#FFB800', noteIndex: 4 },
  { type: 'drop', label: 'DROP', hint: 'grave + flash', color: '#FF3B5C', noteIndex: -5 },
]

export const PATTERNS: PatternName[] = ['wave', 'orbit', 'grid', 'spiral']

export const PALETTES: Record<string, string[]> = {
  cyber: ['#00F0FF', '#FF2BD6', '#7B61FF', '#00FF9C'],
  sunset: ['#FF5E5B', '#FFB800', '#FF2E93', '#FF8A00'],
  acid: ['#B6FF00', '#00FFB2', '#F7FF00', '#00D1FF'],
  parana: ['#2EC4FF', '#F4D35E', '#EE964B', '#F95738'],
  ocean: ['#00B4FF', '#3CF2FF', '#5B5BFF', '#00FFC8'],
  supa: ['#3ECF8E', '#24B47E', '#A8FFD9', '#00F0FF'],
}

export const PALETTE_NAMES = Object.keys(PALETTES)

export const DEFAULT_STATE: StageState = { palette: 'cyber', pattern: 'wave', energy: 50 }

export function nextOf<T>(list: readonly T[], current: T): T {
  const i = list.indexOf(current)
  return list[(i + 1) % list.length]
}

/** Id corto sin crypto.randomUUID (no existe en http://IP-de-red, contexto no seguro). */
export function shortId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4)
}

const PERSON_COLORS = ['#00F0FF', '#FF2BD6', '#8B6CFF', '#00FF9C', '#FFB800', '#FF3B5C', '#3ECF8E', '#F4D35E']

/** Color estable por persona (mismo id → mismo color en Stage y Pad). */
export function colorFor(id: string): string {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0
  return PERSON_COLORS[Math.abs(h) % PERSON_COLORS.length]
}
