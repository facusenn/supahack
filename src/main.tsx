import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'

// Sin StrictMode a propósito: evita el doble subscribe/unsubscribe del canal Realtime en dev.
createRoot(document.getElementById('root')!).render(<App />)
