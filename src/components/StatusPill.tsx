import type { ConnStatus } from '../hooks/useSupaJam'

const LABEL: Record<ConnStatus, string> = {
  live: 'EN VIVO',
  connecting: 'conectando…',
  local: 'modo local',
  error: 'sin conexión',
}
const DOT: Record<ConnStatus, string> = {
  live: 'bg-supa shadow-[0_0_10px_#3ecf8e]',
  connecting: 'bg-amber-400 animate-pulse',
  local: 'bg-amber-400',
  error: 'bg-red-500',
}

export default function StatusPill({ status, compact = false }: { status: ConnStatus; compact?: boolean }) {
  return (
    <div className={`flex items-center gap-2 rounded-full border border-white/10 bg-black/50 backdrop-blur-md ${compact ? 'px-2.5 py-1' : 'px-4 py-2'}`}>
      <span className={`h-2 w-2 rounded-full ${DOT[status]}`} />
      <span className={`font-mono uppercase tracking-wider ${compact ? 'text-[10px]' : 'text-xs'} text-white/80`}>{LABEL[status]}</span>
    </div>
  )
}
