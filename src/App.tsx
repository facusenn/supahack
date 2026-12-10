import { useCallback, useState } from 'react'
import StageView from './components/StageView'
import PadView from './components/PadView'

type Mode = 'stage' | 'pad'

function initialMode(): Mode {
  const q = new URLSearchParams(window.location.search).get('mode')
  if (q === 'stage' || q === 'pad') return q
  return window.innerWidth >= 768 ? 'stage' : 'pad'
}

export default function App() {
  const [mode, setMode] = useState<Mode>(initialMode)

  const toggle = useCallback(() => {
    setMode((m) => {
      const next: Mode = m === 'stage' ? 'pad' : 'stage'
      const url = new URL(window.location.href)
      url.searchParams.set('mode', next)
      window.history.replaceState(null, '', url)
      return next
    })
  }, [])

  return mode === 'stage' ? <StageView key="stage" onSwitchMode={toggle} /> : <PadView key="pad" onSwitchMode={toggle} />
}
