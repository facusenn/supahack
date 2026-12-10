import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// host: true → la Stage se puede abrir desde la IP de red y los celulares la alcanzan por QR
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { host: true },
  preview: { host: true },
})
