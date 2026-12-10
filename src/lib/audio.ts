import type { PadType } from './types'
import type { Sound } from './band'

/** Pentatónica menor de La: cualquier combinación suena bien. */
const SCALE = [0, 3, 5, 7, 10]
const ROOT_HZ = 220 // A3
const MAX_VOICES = 28

function degreeToHz(degree: number): number {
  const octave = Math.floor(degree / SCALE.length)
  const step = ((degree % SCALE.length) + SCALE.length) % SCALE.length
  const semis = SCALE[step] + octave * 12
  return ROOT_HZ * Math.pow(2, semis / 12)
}

class AudioEngine {
  private ctx: AudioContext | null = null
  private out: GainNode | null = null
  private voices = 0

  private noise: AudioBuffer | null = null

  get enabled(): boolean {
    return this.ctx !== null && this.ctx.state === 'running'
  }

  async enable(): Promise<boolean> {
    if (!this.ctx) {
      const Ctor: typeof AudioContext | undefined =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      if (!Ctor) return false
      const ctx = new Ctor()
      const master = ctx.createGain()
      master.gain.value = 0.9

      // compresor para que 40 personas tocando a la vez no saturen
      const comp = ctx.createDynamicsCompressor()
      comp.threshold.value = -18
      comp.knee.value = 12
      comp.ratio.value = 6
      comp.attack.value = 0.004
      comp.release.value = 0.2

      // delay estéreo-ish para dar espacio
      const delay = ctx.createDelay(1)
      delay.delayTime.value = 0.28
      const fb = ctx.createGain()
      fb.gain.value = 0.32
      const wet = ctx.createGain()
      wet.gain.value = 0.28
      const tone = ctx.createBiquadFilter()
      tone.type = 'lowpass'
      tone.frequency.value = 2600

      const bus = ctx.createGain()
      bus.connect(master)
      bus.connect(delay)
      delay.connect(tone)
      tone.connect(fb)
      fb.connect(delay)
      tone.connect(wet)
      wet.connect(master)
      master.connect(comp)
      comp.connect(ctx.destination)

      this.ctx = ctx
      this.out = bus
    }
    if (this.ctx.state !== 'running') await this.ctx.resume()
    return this.enabled
  }

  async disable(): Promise<void> {
    if (this.ctx && this.ctx.state === 'running') await this.ctx.suspend()
  }

  /** Convierte un instante de performance.now() a tiempo del AudioContext. */
  toCtxTime(perfMs: number): number {
    if (!this.ctx) return 0
    return this.ctx.currentTime + Math.max(0, perfMs - performance.now()) / 1000
  }

  private noiseBuf(ctx: AudioContext): AudioBuffer {
    if (!this.noise) {
      const len = ctx.sampleRate
      const b = ctx.createBuffer(1, len, ctx.sampleRate)
      const d = b.getChannelData(0)
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1
      this.noise = b
    }
    return this.noise
  }

  /** Metrónomo suave para que la sala encuentre el pulso. */
  click(when: number, accent: boolean): void {
    const ctx = this.ctx
    const out = this.out
    if (!ctx || !out || ctx.state !== 'running') return
    const o = ctx.createOscillator()
    const g = ctx.createGain()
    o.frequency.value = accent ? 1760 : 1320
    g.gain.setValueAtTime(0.0001, when)
    g.gain.exponentialRampToValueAtTime(accent ? 0.05 : 0.025, when + 0.002)
    g.gain.exponentialRampToValueAtTime(0.0001, when + 0.04)
    o.connect(g).connect(out)
    o.start(when)
    o.stop(when + 0.05)
  }

  /** Instrumentos de la Batalla de Bandas, programados en el tiempo exacto de la grilla. */
  sound(sound: Sound, notes: number[], vel: number, when: number): void {
    const ctx = this.ctx
    const out = this.out
    if (!ctx || !out || ctx.state !== 'running') return
    if (this.voices >= MAX_VOICES) return
    const t = Math.max(when, ctx.currentTime)
    const v = Math.max(0.05, Math.min(1, vel))
    const nodes: AudioScheduledSourceNode[] = []
    let end = t + 0.5
    const gain = (peak: number, attack: number, release: number, at = t) => {
      const g = ctx.createGain()
      g.gain.setValueAtTime(0.0001, at)
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), at + attack)
      g.gain.exponentialRampToValueAtTime(0.0001, at + attack + release)
      g.connect(out)
      end = Math.max(end, at + attack + release + 0.05)
      return g
    }
    const osc = (type: OscillatorType, f: number, detune = 0) => {
      const o = ctx.createOscillator()
      o.type = type
      o.frequency.value = f
      o.detune.value = detune
      nodes.push(o)
      return o
    }
    const noise = () => {
      const n = ctx.createBufferSource()
      n.buffer = this.noiseBuf(ctx)
      nodes.push(n)
      return n
    }
    const filter = (type: BiquadFilterType, f: number, q = 1) => {
      const b = ctx.createBiquadFilter()
      b.type = type
      b.frequency.value = f
      b.Q.value = q
      return b
    }

    switch (sound) {
      case 'kick': {
        const o = osc('sine', 150)
        o.frequency.setValueAtTime(150, t)
        o.frequency.exponentialRampToValueAtTime(42, t + 0.3)
        o.connect(gain(0.9 * v, 0.003, 0.4))
        break
      }
      case 'snare': {
        noise().connect(filter('highpass', 1400)).connect(gain(0.35 * v, 0.002, 0.18))
        osc('triangle', 190).connect(gain(0.25 * v, 0.002, 0.1))
        break
      }
      case 'hat':
        noise().connect(filter('highpass', 7500)).connect(gain(0.16 * v, 0.001, 0.05))
        break
      case 'crash':
        noise().connect(filter('bandpass', 5200, 0.6)).connect(gain(0.22 * v, 0.003, 1.3))
        break
      case 'bass': {
        const lp = filter('lowpass', 500 + 900 * v, 6)
        lp.frequency.setValueAtTime(1600 * v + 300, t)
        lp.frequency.exponentialRampToValueAtTime(220, t + 0.35)
        const g = gain(0.32 * v, 0.005, 0.38)
        lp.connect(g)
        osc('sawtooth', notes[0]).connect(lp)
        osc('sine', notes[0] / 2).connect(g)
        break
      }
      case 'stab': {
        const lp = filter('lowpass', 2400, 2)
        lp.connect(gain(0.16 * v, 0.004, 0.25))
        notes.forEach((f) => { osc('sawtooth', f, -6).connect(lp); osc('sawtooth', f, 6).connect(lp) })
        break
      }
      case 'swell': {
        const g = gain(0.1 * v, 0.25, 1.1)
        notes.forEach((f) => osc('triangle', f, Math.random() * 10 - 5).connect(g))
        break
      }
      case 'arp':
        notes.forEach((f, i) => {
          const at = t + i * (0.0625)
          osc('square', f).connect(filter('lowpass', 1800)).connect(gain(0.08 * v, 0.003, 0.14, at))
          nodes[nodes.length - 1].start(at)
        })
        break
      case 'sus': {
        const lp = filter('lowpass', 1300, 1)
        lp.connect(gain(0.12 * v, 0.06, 0.7))
        notes.forEach((f) => { osc('sawtooth', f, -9).connect(lp); osc('sawtooth', f, 9).connect(lp) })
        break
      }
      case 'lead': {
        const o = osc('triangle', notes[0])
        const lfo = osc('sine', 6)
        const lg = ctx.createGain()
        lg.gain.value = notes[0] * 0.012
        lfo.connect(lg).connect(o.frequency)
        const g = gain(0.2 * v, 0.008, 0.38)
        o.connect(g)
        osc('sine', notes[0] * 2).connect(gain(0.05 * v, 0.004, 0.2))
        break
      }
    }

    this.voices++
    nodes.forEach((n) => {
      try { n.start(t) } catch { /* ya iniciado (arpegio) */ }
      n.stop(end)
    })
    if (nodes[0]) nodes[0].onended = () => { this.voices = Math.max(0, this.voices - 1) }
  }

  play(type: PadType, noteIndex: number, intensity: number): void {
    const ctx = this.ctx
    const out = this.out
    if (!ctx || !out || ctx.state !== 'running') return
    if (this.voices >= MAX_VOICES) return

    const t = ctx.currentTime
    const amp = 0.06 + Math.max(0, Math.min(1, intensity)) * 0.2
    const hz = degreeToHz(noteIndex)

    const env = ctx.createGain()
    env.gain.value = 0
    env.connect(out)
    const nodes: OscillatorNode[] = []
    let dur = 1

    const osc = (wave: OscillatorType, freq: number, detune = 0) => {
      const o = ctx.createOscillator()
      o.type = wave
      o.frequency.value = freq
      o.detune.value = detune
      nodes.push(o)
      return o
    }
    const adsr = (attack: number, release: number, peak = amp) => {
      env.gain.setValueAtTime(0.0001, t)
      env.gain.exponentialRampToValueAtTime(peak, t + attack)
      env.gain.exponentialRampToValueAtTime(0.0001, t + attack + release)
      dur = attack + release + 0.05
    }

    switch (type) {
      case 'pulse': {
        osc('triangle', hz).connect(env)
        const sub = osc('sine', hz / 2)
        const g = ctx.createGain()
        g.gain.value = 0.6
        sub.connect(g).connect(env)
        adsr(0.008, 0.9)
        break
      }
      case 'nova': {
        const lp = ctx.createBiquadFilter()
        lp.type = 'lowpass'
        lp.Q.value = 8
        lp.frequency.setValueAtTime(5000, t)
        lp.frequency.exponentialRampToValueAtTime(400, t + 0.6)
        osc('sawtooth', hz, -7).connect(lp)
        osc('sawtooth', hz, 7).connect(lp)
        lp.connect(env)
        const sparkle = osc('sine', hz * 4)
        const sg = ctx.createGain()
        sg.gain.setValueAtTime(0.25, t)
        sg.gain.exponentialRampToValueAtTime(0.001, t + 0.3)
        sparkle.connect(sg).connect(env)
        adsr(0.004, 0.7, amp * 0.8)
        break
      }
      case 'wave': {
        const o = osc('sine', hz)
        const lfo = osc('sine', 5.5)
        const lfoGain = ctx.createGain()
        lfoGain.gain.value = hz * 0.025
        lfo.connect(lfoGain).connect(o.frequency)
        o.connect(env)
        const o2 = osc('triangle', hz * 2)
        const g2 = ctx.createGain()
        g2.gain.value = 0.25
        o2.connect(g2).connect(env)
        adsr(0.12, 1.5)
        break
      }
      case 'glitch': {
        const o = osc('square', hz)
        o.frequency.setValueAtTime(hz * 2, t)
        o.frequency.setValueAtTime(hz, t + 0.06)
        o.frequency.setValueAtTime(hz * 1.5, t + 0.12)
        const hp = ctx.createBiquadFilter()
        hp.type = 'bandpass'
        hp.frequency.value = hz * 3
        hp.Q.value = 2
        o.connect(hp).connect(env)
        adsr(0.003, 0.28, amp * 0.9)
        break
      }
      case 'chroma': {
        osc('triangle', hz, -10).connect(env)
        osc('triangle', hz, 10).connect(env)
        const hi = osc('sine', hz * 2, 3)
        const g = ctx.createGain()
        g.gain.value = 0.35
        hi.connect(g).connect(env)
        adsr(0.05, 1.3, amp * 0.8)
        break
      }
      case 'drop': {
        // kick: barrido de pitch
        const kick = osc('sine', 150)
        kick.frequency.setValueAtTime(160, t)
        kick.frequency.exponentialRampToValueAtTime(38, t + 0.45)
        const kg = ctx.createGain()
        kg.gain.setValueAtTime(0.0001, t)
        kg.gain.exponentialRampToValueAtTime(amp * 3.2, t + 0.005)
        kg.gain.exponentialRampToValueAtTime(0.0001, t + 0.6)
        kick.connect(kg).connect(out)
        // nota grave sostenida
        osc('sine', hz).connect(env)
        const sq = osc('square', hz)
        const lp = ctx.createBiquadFilter()
        lp.type = 'lowpass'
        lp.frequency.value = 320
        sq.connect(lp).connect(env)
        adsr(0.02, 1.6, amp * 1.1)
        break
      }
    }

    this.voices++
    for (const n of nodes) {
      n.start(t)
      n.stop(t + dur)
    }
    nodes[0].onended = () => {
      this.voices = Math.max(0, this.voices - 1)
      env.disconnect()
    }
  }
}

export const audio = new AudioEngine()
