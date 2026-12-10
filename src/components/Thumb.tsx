import { useEffect, useState } from 'react'
import { thumbUrl } from '../lib/supabase'
import { PALETTES } from '../lib/types'

/** Miniatura del snapshot desde Supabase Storage; si todavía no existe, degradé con su paleta. */
export default function Thumb({ id, tick, palette, className = '' }: { id: string; tick: number; palette: string; className?: string }) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [tick, id])
  const url = thumbUrl(id)
  const colors = PALETTES[palette] ?? PALETTES.cyber

  if (!url || failed) {
    return (
      <div
        className={className}
        style={{ background: `linear-gradient(135deg, ${colors[0]}55, ${colors[1]}33 40%, ${colors[2]}44 70%, #05050a)` }}
      />
    )
  }
  return <img src={`${url}?v=${tick}`} alt="" loading="lazy" onError={() => setFailed(true)} className={className} />
}
