import { PALETTES, colorFor, type MovePayload, type PatternName, type Person, type PulsePayload } from './types'

interface Particle { x: number; y: number; vx: number; vy: number; c: number }
interface Spark { x: number; y: number; vx: number; vy: number; life: number; max: number; color: string; size: number }
interface Ripple { x: number; y: number; r: number; speed: number; life: number; color: string; width: number }
interface Orb { id: string; author: string; color: string; glow: number; slot: number; team?: string; teamSlot: number; teamCount: number }
interface Core {
  id: string; color: string; label: string; emoji: string; rx: number; ry: number
  x: number; y: number; size: number; power: number; shake: number; flash: number; flashColor: string
  alpha: number; dead: boolean; spin: number
}
interface Shot { from: string; to: string; fx: number; fy: number; cx: number; cy: number; t: number; speed: number; color: string; power: number; x: number; y: number }
interface Beam { from: string; to: string; life: number; color: string; width: number }
export interface TeamVisual { id: string; color: string; label: string; emoji: string }
interface Light { x: number; y: number; tx: number; ty: number; color: string; author: string; alpha: number; active: boolean; seen: number }

const BG = '#05050A'

function rgba(hex: string, a: number): string {
  const h = hex.replace('#', '')
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16)
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a))})`
}

/**
 * Motor generativo de la Stage. Canvas 2D puro, sin librerías.
 * Todo lo que llega por broadcast entra por `trigger()`.
 */
export class VisualEngine {
  private ctx: CanvasRenderingContext2D
  private w = 0
  private h = 0
  private dpr = 1
  private t = 0
  private particles: Particle[] = []
  private sparks: Spark[] = []
  private ripples: Ripple[] = []
  private flash = 0
  private flashColor = '#ffffff'
  private glitch = 0
  private shake = 0
  private waveKick = 0
  private hueKick = 0
  private colors: string[] = PALETTES.cyber
  private pattern: PatternName = 'wave'
  private energy = 0.5 // 0..1, suavizada
  private energyTarget = 0.5
  private activity = 0 // sube con cada pulso, decae sola
  private orbs = new Map<string, Orb>()
  private cores = new Map<string, Core>()
  private shots: Shot[] = []
  private beams: Beam[] = []
  private battleOn = false
  private lights = new Map<string, Light>()

  private canvas: HTMLCanvasElement

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw new Error('Canvas 2D no disponible')
    this.ctx = ctx
    this.resize()
  }

  resize(): void {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2)
    this.w = window.innerWidth
    this.h = window.innerHeight
    this.canvas.width = Math.floor(this.w * this.dpr)
    this.canvas.height = Math.floor(this.h * this.dpr)
    this.canvas.style.width = `${this.w}px`
    this.canvas.style.height = `${this.h}px`
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    this.ctx.fillStyle = BG
    this.ctx.fillRect(0, 0, this.w, this.h)
    const target = Math.round(Math.min(150, (this.w * this.h) / 14000))
    while (this.particles.length < target) this.particles.push(this.newParticle())
    this.particles.length = target
    for (const c of this.cores.values()) { c.x = c.rx * this.w; c.y = c.ry * this.h }
  }

  setPalette(name: string): void {
    this.colors = PALETTES[name] ?? PALETTES.cyber
  }

  setPattern(p: PatternName): void {
    this.pattern = p
  }

  setEnergy(e: number): void {
    this.energyTarget = Math.max(0.1, Math.min(1, e / 100))
  }

  /** Presence → un orbe con nombre por persona conectada, en órbita alrededor del centro. */
  setPeople(list: Person[]): void {
    const ids = new Set(list.map((p) => p.id))
    for (const id of [...this.orbs.keys()]) if (!ids.has(id)) this.orbs.delete(id)
    list.forEach((p) => {
      const o = this.orbs.get(p.id)
      if (o) { o.author = p.author; o.team = p.team }
      else this.orbs.set(p.id, { id: p.id, author: p.author, color: colorFor(p.id), glow: 0.6, slot: 0, team: p.team, teamSlot: 0, teamCount: 1 })
    })
    const sorted = [...this.orbs.values()].sort((a, b) => a.id.localeCompare(b.id))
    const perTeam = new Map<string, Orb[]>()
    sorted.forEach((o, i) => {
      o.slot = i
      const k = o.team ?? '-'
      perTeam.set(k, [...(perTeam.get(k) ?? []), o])
    })
    for (const group of perTeam.values()) group.forEach((o, i) => { o.teamSlot = i; o.teamCount = group.length })
    for (const o of this.orbs.values()) {
      const c = o.team ? this.cores.get(o.team) : undefined
      if (c) o.color = c.color
    }
  }

  // ================= combate entre bandas =================

  /** Núcleos de cada banda, en posiciones relativas (lejos de los paneles de la UI). */
  setTeams(teams: TeamVisual[]): void {
    const spots = [[0.36, 0.36], [0.64, 0.36], [0.36, 0.7], [0.64, 0.7]]
    teams.forEach((t, i) => {
      const [rx, ry] = spots[i % spots.length]
      this.cores.set(t.id, {
        id: t.id, color: t.color, label: t.label, emoji: t.emoji, rx, ry, x: rx * this.w, y: ry * this.h,
        size: 40, power: 0, shake: 0, flash: 0, flashColor: '#fff', alpha: 0, dead: false, spin: Math.random() * 6,
      })
    })
  }

  setBattle(on: boolean): void {
    if (on && !this.battleOn) for (const c of this.cores.values()) { c.dead = false; c.power = 0 }
    this.battleOn = on
  }

  /** 0..1 por equipo (proporción del líder): el núcleo crece con el puntaje. */
  setTeamPower(power: Record<string, number>): void {
    for (const [id, v] of Object.entries(power)) {
      const c = this.cores.get(id)
      if (c) c.power = Math.max(0, Math.min(1, v))
    }
  }

  /** Toque a tiempo → proyectil curvo hacia el núcleo rival. */
  attack(from: string, to: string, power: number): void {
    const a = this.cores.get(from)
    const b = this.cores.get(to)
    if (!a || !b || this.shots.length > 120) return
    const mx = (a.x + b.x) / 2
    const my = (a.y + b.y) / 2
    const dx = b.x - a.x
    const dy = b.y - a.y
    const bend = (Math.random() - 0.5) * 0.9
    this.shots.push({
      from, to, fx: a.x, fy: a.y, cx: mx - dy * bend, cy: my + dx * bend, t: 0,
      speed: 0.035 + Math.random() * 0.02, color: a.color, power, x: a.x, y: a.y,
    })
    a.shake = Math.max(a.shake, 0.25)
  }

  /** Varios del mismo equipo en la misma corchea → rayo láser instantáneo. */
  beam(from: string, to: string, n: number): void {
    const a = this.cores.get(from)
    const b = this.cores.get(to)
    if (!a || !b) return
    this.beams.push({ from, to, life: 1, color: a.color, width: 6 + Math.min(18, n * 4) })
    this.impact(b, a.color, 1 + n * 0.4)
  }

  /** Toque fuera de tiempo: el disparo se apaga en tu propia base. */
  fizzle(team: string): void {
    const c = this.cores.get(team)
    if (!c) return
    c.shake = Math.max(c.shake, 0.35)
    for (let i = 0; i < 10; i++) {
      const ang = Math.random() * Math.PI * 2
      this.sparks.push({ x: c.x, y: c.y, vx: Math.cos(ang) * 2, vy: Math.sin(ang) * 2, life: 0.8, max: 0.5, color: '#777788', size: 2 })
    }
  }

  /** Fin de ronda: el ganador explota en fuegos artificiales, los demás se rompen. */
  victory(winner: string): void {
    for (const c of this.cores.values()) {
      if (c.id === winner) {
        c.flash = 1
        c.flashColor = '#ffffff'
        c.power = 1
        for (let i = 0; i < 320; i++) {
          const ang = Math.random() * Math.PI * 2
          const sp = 3 + Math.random() * 12
          this.sparks.push({ x: c.x, y: c.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 1, max: 1.2 + Math.random(), color: i % 3 ? c.color : '#ffffff', size: 2 + Math.random() * 3 })
        }
        for (let i = 0; i < 4; i++) this.ripples.push({ x: c.x, y: c.y, r: c.size + i * 20, speed: 8 + i * 3, life: 1, color: c.color, width: 10 })
      } else {
        c.dead = true
        for (let i = 0; i < 90; i++) {
          const ang = Math.random() * Math.PI * 2
          const sp = 1 + Math.random() * 6
          this.sparks.push({ x: c.x, y: c.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 1, max: 0.9, color: c.color, size: 3 + Math.random() * 4 })
        }
      }
    }
    this.shake = 1.5
  }

  private impact(c: Core, color: string, k: number): void {
    c.shake = Math.min(1.5, c.shake + 0.5 * k)
    c.flash = 1
    c.flashColor = color
    const n = Math.round(14 * k)
    for (let i = 0; i < n; i++) {
      const ang = Math.random() * Math.PI * 2
      const sp = 2 + Math.random() * 5 * k
      this.sparks.push({ x: c.x, y: c.y, vx: Math.cos(ang) * sp, vy: Math.sin(ang) * sp, life: 1, max: 0.6, color, size: 1.5 + Math.random() * 2.5 })
    }
    this.ripples.push({ x: c.x, y: c.y, r: c.size * 0.8, speed: 4 + 2 * k, life: 0.7, color, width: 3 * k })
  }

  /** XY pad → luz que sigue el dedo de alguien. */
  move(m: MovePayload): void {
    let l = this.lights.get(m.id)
    const tx = m.x * this.w
    const ty = m.y * this.h
    if (!l) {
      l = { x: tx, y: ty, tx, ty, color: m.color, author: m.author, alpha: 0, active: true, seen: this.t }
      this.lights.set(m.id, l)
    }
    l.tx = tx
    l.ty = ty
    l.author = m.author
    l.active = !m.up
    l.seen = this.t
  }

  /** Pulso del metrónomo: un anillo tenue desde el centro (más fuerte en el 1). */
  beat(downbeat: boolean): void {
    this.ripples.push({
      x: this.w / 2, y: this.h / 2, r: 0, speed: downbeat ? 9 : 6, life: downbeat ? 0.55 : 0.3,
      color: this.color(downbeat ? 0 : 2), width: downbeat ? 4 : 2,
    })
    this.waveKick = Math.min(2.5, this.waveKick + (downbeat ? 0.35 : 0.12))
  }

  /** Mega efecto cuando varias personas tocan casi al mismo tiempo. */
  sync(count: number): void {
    const k = Math.min(2, 0.8 + count / 10)
    this.flash = 1
    this.flashColor = '#ffffff'
    this.shake = 1.4
    this.waveKick = 2.5
    this.hueKick = 1
    this.activity = 1.5
    const cx = this.w / 2
    const cy = this.h / 2
    this.colors.forEach((c, i) => {
      this.ripples.push({ x: cx, y: cy, r: i * 25, speed: 10 + i * 3, life: 1, color: c, width: 10 * k })
    })
    for (let i = 0; i < 240; i++) {
      const a = (i / 240) * Math.PI * 2
      const s = (4 + Math.random() * 9) * k
      this.sparks.push({
        x: cx, y: cy, vx: Math.cos(a) * s, vy: Math.sin(a) * s,
        life: 1, max: 1 + Math.random(), color: this.color(i), size: 2 + Math.random() * 3,
      })
    }
    for (const o of this.orbs.values()) o.glow = 1
  }

  private newParticle(): Particle {
    return {
      x: Math.random() * this.w,
      y: Math.random() * this.h,
      vx: (Math.random() - 0.5) * 0.6,
      vy: (Math.random() - 0.5) * 0.6,
      c: Math.floor(Math.random() * 4),
    }
  }

  private color(i: number): string {
    return this.colors[((i % this.colors.length) + this.colors.length) % this.colors.length]
  }

  trigger(p: PulsePayload): void {
    const k = 0.4 + p.intensity * 0.9
    const x = this.w * (0.15 + Math.random() * 0.7)
    const y = this.h * (0.2 + Math.random() * 0.6)
    this.activity = Math.min(1.5, this.activity + 0.12 * k)
    const orb = this.orbs.get(p.id)
    if (orb) orb.glow = 1
    if (this.ripples.length > 40) this.ripples.splice(0, this.ripples.length - 40)
    if (this.sparks.length > 900) this.sparks.splice(0, this.sparks.length - 900)

    switch (p.type) {
      case 'pulse':
        this.ripples.push({ x, y, r: 4, speed: 5 + 5 * k, life: 1, color: p.color, width: 3 + 4 * k })
        this.ripples.push({ x, y, r: 2, speed: 3 + 3 * k, life: 1, color: this.color(1), width: 1.5 })
        break
      case 'nova': {
        const n = Math.round(30 + 60 * k)
        for (let i = 0; i < n; i++) {
          const a = Math.random() * Math.PI * 2
          const s = (1 + Math.random() * 7) * k
          this.sparks.push({
            x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s,
            life: 1, max: 0.8 + Math.random() * 0.9,
            color: Math.random() < 0.5 ? p.color : this.color(i), size: 1 + Math.random() * 2.5,
          })
        }
        break
      }
      case 'wave':
        this.waveKick = Math.min(2.5, this.waveKick + 1 * k)
        for (let i = 0; i < 3; i++) {
          this.ripples.push({ x: this.w / 2, y: this.h / 2, r: 10 + i * 30, speed: 4 + i, life: 1, color: p.color, width: 1 })
        }
        break
      case 'glitch':
        this.glitch = Math.max(this.glitch, 0.35 * k)
        break
      case 'chroma':
        this.hueKick = 1
        this.ripples.push({ x: this.w / 2, y: this.h / 2, r: 0, speed: 9 * k, life: 1, color: p.color, width: 8 })
        break
      case 'drop':
        this.flash = Math.min(1, 0.6 + 0.4 * k)
        this.flashColor = p.color
        this.shake = 1
        this.ripples.push({ x: this.w / 2, y: this.h / 2, r: 0, speed: 14, life: 1, color: '#ffffff', width: 14 * k })
        for (const pt of this.particles) {
          const dx = pt.x - this.w / 2
          const dy = pt.y - this.h / 2
          const d = Math.hypot(dx, dy) || 1
          pt.vx += (dx / d) * 6 * k
          pt.vy += (dy / d) * 6 * k
        }
        break
    }
  }

  frame(dtMs: number): void {
    const dt = Math.min(3, dtMs / 16.67) // normalizado a 60fps
    this.t += dtMs / 1000
    this.energy += (this.energyTarget - this.energy) * 0.05 * dt
    this.activity *= Math.pow(0.985, dt)
    this.waveKick *= Math.pow(0.95, dt)
    this.hueKick *= Math.pow(0.94, dt)
    this.flash *= Math.pow(0.88, dt)
    this.shake *= Math.pow(0.88, dt)
    this.glitch = Math.max(0, this.glitch - dtMs / 1000)

    const ctx = this.ctx
    const { w, h } = this
    const drive = this.energy * 0.7 + this.activity * 0.5

    ctx.save()
    if (this.shake > 0.02) {
      ctx.translate((Math.random() - 0.5) * 18 * this.shake, (Math.random() - 0.5) * 18 * this.shake)
    }

    // estela
    ctx.globalCompositeOperation = 'source-over'
    ctx.fillStyle = `rgba(5,5,10,${0.16 + (1 - this.energy) * 0.12})`
    ctx.fillRect(-20, -20, w + 40, h + 40)

    ctx.globalCompositeOperation = 'lighter'
    this.drawPattern(drive)
    this.drawNetwork(dt, drive)
    this.drawRipples(dt)
    this.drawCombat(dt)
    this.drawSparks(dt)
    this.drawLights(dt)
    this.drawOrbs(dt)

    ctx.globalCompositeOperation = 'source-over'
    if (this.hueKick > 0.02) {
      const g = ctx.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.7)
      g.addColorStop(0, rgba(this.color(Math.floor(this.t * 4)), 0.18 * this.hueKick))
      g.addColorStop(1, 'rgba(0,0,0,0)')
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
    }
    if (this.flash > 0.02) {
      ctx.fillStyle = rgba(this.flashColor, this.flash * 0.55)
      ctx.fillRect(-20, -20, w + 40, h + 40)
    }
    ctx.restore()

    if (this.glitch > 0) this.drawGlitch()
  }

  private drawPattern(drive: number): void {
    const ctx = this.ctx
    const { w, h, t } = this
    const cx = w / 2
    const cy = h / 2

    switch (this.pattern) {
      case 'wave': {
        const lines = 7
        const amp = (18 + drive * 70) * (1 + this.waveKick)
        ctx.lineWidth = 2
        for (let l = 0; l < lines; l++) {
          ctx.strokeStyle = rgba(this.color(l), 0.22 + drive * 0.25)
          ctx.beginPath()
          const baseY = h * (0.2 + (0.6 * l) / (lines - 1))
          for (let x = 0; x <= w; x += 12) {
            const y = baseY +
              Math.sin(x * 0.006 + t * (1 + drive * 2) + l * 0.7) * amp +
              Math.sin(x * 0.017 - t * 1.7 + l) * amp * 0.3 * this.waveKick
            if (x === 0) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
          }
          ctx.stroke()
        }
        break
      }
      case 'orbit': {
        const base = Math.min(w, h) * 0.08
        for (let i = 0; i < 6; i++) {
          const r = base * (i + 1) * (1 + this.waveKick * 0.15)
          const sides = 3 + i
          const rot = t * (0.2 + drive * 0.8) * (i % 2 ? 1 : -1) + i
          ctx.strokeStyle = rgba(this.color(i), 0.3 + drive * 0.3)
          ctx.lineWidth = 1.5 + drive * 1.5
          ctx.beginPath()
          for (let s = 0; s <= sides; s++) {
            const a = rot + (s / sides) * Math.PI * 2
            const px = cx + Math.cos(a) * r
            const py = cy + Math.sin(a) * r
            if (s === 0) ctx.moveTo(px, py)
            else ctx.lineTo(px, py)
          }
          ctx.stroke()
        }
        break
      }
      case 'grid': {
        const step = 38
        for (let gx = step / 2; gx < w; gx += step) {
          for (let gy = step / 2; gy < h; gy += step) {
            const d = Math.hypot(gx - cx, gy - cy)
            let push = Math.sin(d * 0.02 - t * (2 + drive * 4)) * (3 + drive * 10)
            for (const r of this.ripples) {
              const dd = Math.abs(Math.hypot(gx - r.x, gy - r.y) - r.r)
              if (dd < 50) push += (1 - dd / 50) * 18 * r.life
            }
            const s = 1.2 + Math.max(0, push) * 0.18
            ctx.fillStyle = rgba(this.color(Math.floor((gx + gy) / step)), 0.25 + Math.min(0.7, Math.abs(push) / 25))
            ctx.fillRect(gx - s / 2 + push * 0.4, gy - s / 2, s, s)
          }
        }
        break
      }
      case 'spiral': {
        const arms = 5
        const maxR = Math.hypot(cx, cy)
        for (let a = 0; a < arms; a++) {
          ctx.fillStyle = rgba(this.color(a), 0.45 + drive * 0.3)
          for (let k = 0; k < 90; k++) {
            const ang = k * 0.13 + t * (0.3 + drive) + (a * Math.PI * 2) / arms
            const r = (k / 90) * maxR * (1 + Math.sin(t + k * 0.1) * 0.05 * (1 + this.waveKick))
            const size = 0.8 + (k / 90) * (2 + drive * 3)
            ctx.beginPath()
            ctx.arc(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r, size, 0, Math.PI * 2)
            ctx.fill()
          }
        }
        break
      }
    }
  }

  private drawNetwork(dt: number, drive: number): void {
    const ctx = this.ctx
    const { w, h } = this
    const speed = 0.4 + drive * 2
    const ps = this.particles
    for (const p of ps) {
      p.x += p.vx * speed * dt
      p.y += p.vy * speed * dt
      p.vx *= 0.995
      p.vy *= 0.995
      if (Math.abs(p.vx) < 0.15) p.vx += (Math.random() - 0.5) * 0.05
      if (Math.abs(p.vy) < 0.15) p.vy += (Math.random() - 0.5) * 0.05
      if (p.x < 0) { p.x = 0; p.vx = Math.abs(p.vx) }
      if (p.x > w) { p.x = w; p.vx = -Math.abs(p.vx) }
      if (p.y < 0) { p.y = 0; p.vy = Math.abs(p.vy) }
      if (p.y > h) { p.y = h; p.vy = -Math.abs(p.vy) }
    }
    const maxD = 110 + drive * 50
    const maxD2 = maxD * maxD
    ctx.lineWidth = 1
    for (let i = 0; i < ps.length; i++) {
      const a = ps[i]
      for (let j = i + 1; j < ps.length; j++) {
        const b = ps[j]
        const dx = a.x - b.x
        const dy = a.y - b.y
        const d2 = dx * dx + dy * dy
        if (d2 < maxD2) {
          ctx.strokeStyle = rgba(this.color(a.c), (1 - d2 / maxD2) * (0.18 + drive * 0.25))
          ctx.beginPath()
          ctx.moveTo(a.x, a.y)
          ctx.lineTo(b.x, b.y)
          ctx.stroke()
        }
      }
    }
    for (const p of ps) {
      ctx.fillStyle = rgba(this.color(p.c), 0.85)
      ctx.beginPath()
      ctx.arc(p.x, p.y, 1.6 + drive * 1.2, 0, Math.PI * 2)
      ctx.fill()
    }
  }

  private drawRipples(dt: number): void {
    const ctx = this.ctx
    const maxR = Math.hypot(this.w, this.h)
    for (const r of this.ripples) {
      r.r += r.speed * dt
      r.life -= 0.012 * dt
      ctx.strokeStyle = rgba(r.color, Math.max(0, r.life) * 0.9)
      ctx.lineWidth = Math.max(0.5, r.width * r.life)
      ctx.beginPath()
      ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2)
      ctx.stroke()
    }
    this.ripples = this.ripples.filter((r) => r.life > 0 && r.r < maxR)
  }

  private drawSparks(dt: number): void {
    const ctx = this.ctx
    for (const s of this.sparks) {
      s.x += s.vx * dt
      s.y += s.vy * dt
      s.vx *= 0.97
      s.vy *= 0.97
      s.vy += 0.03 * dt
      s.life -= (0.016 / s.max) * dt
      ctx.fillStyle = rgba(s.color, s.life)
      ctx.fillRect(s.x - s.size / 2, s.y - s.size / 2, s.size, s.size)
    }
    this.sparks = this.sparks.filter((s) => s.life > 0)
  }

  private drawCombat(dt: number): void {
    const ctx = this.ctx
    // núcleos
    for (const c of this.cores.values()) {
      c.alpha += ((this.battleOn ? (c.dead ? 0.25 : 1) : 0) - c.alpha) * 0.06 * dt
      c.shake *= Math.pow(0.88, dt)
      c.flash *= Math.pow(0.9, dt)
      c.spin += 0.02 * dt * (1 + c.power * 2)
      const target = c.dead ? 24 : 36 + c.power * 46
      c.size += (target - c.size) * 0.08 * dt
      if (c.alpha < 0.01) continue
      const x = c.x + (Math.random() - 0.5) * 16 * c.shake
      const y = c.y + (Math.random() - 0.5) * 16 * c.shake
      const A = c.alpha

      ctx.globalCompositeOperation = 'lighter'
      const g = ctx.createRadialGradient(x, y, 0, x, y, c.size * 2.4)
      g.addColorStop(0, rgba(c.color, 0.55 * A))
      g.addColorStop(0.45, rgba(c.color, 0.18 * A))
      g.addColorStop(1, rgba(c.color, 0))
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(x, y, c.size * 2.4, 0, Math.PI * 2)
      ctx.fill()

      // escudo
      ctx.lineWidth = 3
      ctx.strokeStyle = rgba(c.color, 0.9 * A)
      ctx.beginPath()
      ctx.arc(x, y, c.size, 0, Math.PI * 2)
      ctx.stroke()
      ctx.setLineDash([10, 8])
      ctx.lineWidth = 2
      ctx.strokeStyle = rgba(c.color, 0.6 * A)
      ctx.beginPath()
      ctx.arc(x, y, c.size + 10, c.spin, c.spin + Math.PI * 2)
      ctx.stroke()
      ctx.setLineDash([])
      if (c.flash > 0.03) {
        ctx.lineWidth = 6 * c.flash
        ctx.strokeStyle = rgba(c.flashColor, c.flash * A)
        ctx.beginPath()
        ctx.arc(x, y, c.size + 4 + (1 - c.flash) * 14, 0, Math.PI * 2)
        ctx.stroke()
      }

      ctx.globalCompositeOperation = 'source-over'
      ctx.globalAlpha = A
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.font = `${Math.round(22 + c.size * 0.35)}px system-ui, "Apple Color Emoji", "Segoe UI Emoji", sans-serif`
      ctx.fillText(c.emoji, x, y + 2)
      ctx.font = '800 13px Inter, system-ui, sans-serif'
      ctx.fillStyle = rgba(c.color, 1)
      ctx.fillText(c.label.toUpperCase(), x, y + c.size + 26)
      ctx.globalAlpha = 1
      ctx.textBaseline = 'alphabetic'
    }

    // proyectiles
    ctx.globalCompositeOperation = 'lighter'
    for (const s of this.shots) {
      s.t += s.speed * dt
      const t = Math.min(1, s.t)
      const b = this.cores.get(s.to)
      const tx = b?.x ?? s.x
      const ty = b?.y ?? s.y
      const u = 1 - t
      s.x = u * u * s.fx + 2 * u * t * s.cx + t * t * tx
      s.y = u * u * s.fy + 2 * u * t * s.cy + t * t * ty
      this.sparks.push({ x: s.x, y: s.y, vx: (Math.random() - 0.5) * 0.8, vy: (Math.random() - 0.5) * 0.8, life: 0.9, max: 0.35, color: s.color, size: 2 + s.power * 2 })
      const r = 5 + s.power * 6
      const g = ctx.createRadialGradient(s.x, s.y, 0, s.x, s.y, r * 3)
      g.addColorStop(0, rgba('#ffffff', 0.95))
      g.addColorStop(0.3, rgba(s.color, 0.9))
      g.addColorStop(1, rgba(s.color, 0))
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(s.x, s.y, r * 3, 0, Math.PI * 2)
      ctx.fill()
      if (s.t >= 1 && b) this.impact(b, s.color, 0.6 + s.power * 0.6)
    }
    this.shots = this.shots.filter((s) => s.t < 1)

    // rayos
    for (const bm of this.beams) {
      bm.life -= 0.04 * dt
      const a = this.cores.get(bm.from)
      const b = this.cores.get(bm.to)
      if (!a || !b || bm.life <= 0) continue
      const jitter = () => (Math.random() - 0.5) * 10 * bm.life
      ctx.lineCap = 'round'
      ctx.strokeStyle = rgba(bm.color, 0.5 * bm.life)
      ctx.lineWidth = bm.width * 2.2 * bm.life
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x + jitter(), b.y + jitter())
      ctx.stroke()
      ctx.strokeStyle = rgba('#ffffff', 0.9 * bm.life)
      ctx.lineWidth = Math.max(1, bm.width * 0.35 * bm.life)
      ctx.beginPath()
      ctx.moveTo(a.x, a.y)
      ctx.lineTo(b.x, b.y)
      ctx.stroke()
      ctx.lineCap = 'butt'
    }
    this.beams = this.beams.filter((b) => b.life > 0)
  }

  private drawOrbs(dt: number): void {
    const n = this.orbs.size
    if (n === 0) return
    const ctx = this.ctx
    const cx = this.w / 2
    const cy = this.h / 2
    const rx = this.w * 0.44
    const ry = this.h * 0.40
    const showAll = n <= 24
    ctx.textAlign = 'center'
    ctx.font = '600 12px Inter, system-ui, sans-serif'
    for (const o of this.orbs.values()) {
      o.glow *= Math.pow(0.96, dt)
      const core = this.battleOn && o.team ? this.cores.get(o.team) : undefined
      let x: number
      let y: number
      if (core) {
        const a = (o.teamSlot / o.teamCount) * Math.PI * 2 + this.t * 0.6
        const rr = core.size + 30 + (o.teamSlot % 2) * 14
        x = core.x + Math.cos(a) * rr
        y = core.y + Math.sin(a) * rr
      } else {
        const a = (o.slot / n) * Math.PI * 2 + this.t * 0.05 - Math.PI / 2
        x = cx + Math.cos(a) * rx
        y = cy + Math.sin(a) * ry
      }
      const r = 4 + o.glow * 10
      ctx.globalCompositeOperation = 'lighter'
      const g = ctx.createRadialGradient(x, y, 0, x, y, r * 4)
      g.addColorStop(0, rgba(o.color, 0.55 + o.glow * 0.45))
      g.addColorStop(1, rgba(o.color, 0))
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(x, y, r * 4, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = rgba('#ffffff', 0.7 + o.glow * 0.3)
      ctx.beginPath()
      ctx.arc(x, y, 2.5 + o.glow * 2, 0, Math.PI * 2)
      ctx.fill()
      if ((showAll && !core) || o.glow > 0.08) {
        ctx.globalCompositeOperation = 'source-over'
        ctx.fillStyle = rgba(o.glow > 0.08 ? o.color : '#ffffff', 0.35 + o.glow * 0.65)
        ctx.fillText(o.author, x, y + 22 + o.glow * 6)
      }
    }
  }

  private drawLights(dt: number): void {
    if (this.lights.size === 0) return
    const ctx = this.ctx
    ctx.textAlign = 'center'
    ctx.font = '700 13px Inter, system-ui, sans-serif'
    for (const [id, l] of this.lights) {
      // sin noticias en 3s → se apaga (por si se perdió el "up")
      if (this.t - l.seen > 3) l.active = false
      l.alpha += ((l.active ? 1 : 0) - l.alpha) * 0.12 * dt
      if (!l.active && l.alpha < 0.02) {
        this.lights.delete(id)
        continue
      }
      const px = l.x
      const py = l.y
      l.x += (l.tx - l.x) * 0.25 * dt
      l.y += (l.ty - l.y) * 0.25 * dt
      const speed = Math.hypot(l.x - px, l.y - py)
      if (l.active && speed > 0.5) {
        for (let i = 0; i < Math.min(4, speed / 4); i++) {
          this.sparks.push({
            x: l.x, y: l.y, vx: (Math.random() - 0.5) * 2, vy: (Math.random() - 0.5) * 2,
            life: 1, max: 0.6, color: l.color, size: 2 + Math.random() * 2,
          })
        }
      }
      ctx.globalCompositeOperation = 'lighter'
      const r = 26 + this.energy * 20
      const g = ctx.createRadialGradient(l.x, l.y, 0, l.x, l.y, r * 2.5)
      g.addColorStop(0, rgba('#ffffff', 0.9 * l.alpha))
      g.addColorStop(0.15, rgba(l.color, 0.8 * l.alpha))
      g.addColorStop(1, rgba(l.color, 0))
      ctx.fillStyle = g
      ctx.beginPath()
      ctx.arc(l.x, l.y, r * 2.5, 0, Math.PI * 2)
      ctx.fill()
      ctx.globalCompositeOperation = 'source-over'
      ctx.fillStyle = rgba(l.color, l.alpha)
      ctx.fillText(l.author, l.x, l.y - r - 6)
    }
  }

  /** Corta franjas horizontales del canvas y las desplaza: glitch barato. */
  private drawGlitch(): void {
    const ctx = this.ctx
    const c = this.canvas
    const strips = 6 + Math.floor(Math.random() * 6)
    ctx.save()
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    for (let i = 0; i < strips; i++) {
      const sh = Math.floor(Math.random() * 40 * this.dpr) + 4
      const sy = Math.floor(Math.random() * (c.height - sh))
      const off = Math.floor((Math.random() - 0.5) * 120 * this.dpr)
      ctx.drawImage(c, 0, sy, c.width, sh, off, sy, c.width, sh)
    }
    ctx.globalCompositeOperation = 'lighter'
    ctx.fillStyle = rgba(this.color(Math.floor(Math.random() * 4)), 0.08)
    ctx.fillRect(0, Math.random() * c.height, c.width, 3 * this.dpr)
    ctx.restore()
  }
}
