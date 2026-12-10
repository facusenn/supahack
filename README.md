# SupaJam Rosario

Toda la sala controla en vivo, desde el celular, una obra visual y sonora proyectada.
Supabase Realtime (Broadcast + Presence) + Postgres (`snapshots`).

## Arrancar

```bash
npm install
cp .env.example .env.local   # pegá tu Project URL y anon key
npm run dev                  # escucha en la red (host: true)
```

1. En Supabase → SQL Editor, ejecutá `supabase.sql`.
2. Abrí la **Stage** en la compu del proyector usando la **URL de red** que imprime `npm run dev`
   (ej. `http://192.168.0.23:5173/?mode=stage`), no `localhost`: el QR apunta a esa URL.
3. Tocá **Activar Audio**. El público escanea el QR → abre `?mode=pad`.

Sin celular a mano: en la Stage, teclas **1–6** disparan los pads.
Sin Supabase configurado: modo local, una Stage y un Pad en pestañas del mismo navegador se sincronizan por `BroadcastChannel`.

## Deploy rápido (recomendado para la demo)

Si la red del evento aísla dispositivos (wifi de invitados), subilo a Vercel/Netlify:
build `npm run build`, output `dist`, y cargá las dos variables `VITE_SUPABASE_*`.

## Estructura

- `src/lib/supabase.ts` — cliente (null si faltan las env vars)
- `src/lib/audio.ts` — Web Audio, pentatónica menor de La, compresor + delay, tope de voces
- `src/lib/visuals.ts` — motor canvas 2D (red de partículas, ondas, chispas, glitch, 4 patrones)
- `src/lib/types.ts` — pads, paletas, patrones, payloads
- `src/hooks/useSupaJam.ts` — broadcast `pulse`/`state`/`snapshot`, presence, CRUD de snapshots
- `src/components/StageView.tsx`, `PadView.tsx`, `App.tsx`

## Cómo fluye el estado

- Pad → `broadcast:pulse` `{ type, color, intensity, noteIndex, author, id }`
- Stage es la fuente de verdad visual: CHROMA rota paleta, GLITCH rota patrón, la energía sigue a los toques.
  Difunde `broadcast:state` al cambiar y cada 2 s, así los pads guardan el snapshot con la paleta/patrón reales.
- Al guardar o votar se emite `broadcast:snapshot` y la Stage refresca la lista (no hace falta activar replication).

## Extras (v2)

Corré también **`supabase-upgrade.sql`** (voto atómico + bucket público `snapshots` en Storage).

- **Presence visual**: cada celular es un orbe con su alias orbitando la Stage; brilla cuando toca.
- **SYNC**: si suficientes personas distintas tocan en ~450 ms (umbral = 25% de la sala, mín. 3) → mega efecto + acorde. Tecla **S** lo prueba.
- **Votar desde el celular**: top 3 en el Pad, un voto por snapshot por dispositivo.
- **Miniaturas**: al guardar un snapshot, la Stage captura el canvas y lo sube a Storage (`snapshots/<id>.jpg`).
- **Latencia**: cada Pad mide ida y vuelta (broadcast `self: true`); la Stage muestra la mediana de la sala.
- **XY pad**: pestaña "XY" en el celular, el dedo mueve una luz con su nombre en la Stage (~9 msg/s por persona).
- **Top jammers**: ranking de toques de los últimos 60 s.

Ojo con el límite de mensajes por segundo de Realtime en el plan free: con muchísima gente usando el XY a la vez, bajá `MOVE_GAP_MS` en `PadView.tsx`.

## Batalla de Bandas (v3)

La sala se divide en 4 bandas (equipos por Presence, se asigna el que tiene menos gente):
🥁 Batería · 🎸 Bajo · 🎹 Acordes · 🎤 Melodía. Cada celular tiene 4 pads de su instrumento.

- La Stage es el reloj (120 BPM, progresión Am–F–C–G). Cada toque se **cuantiza a la corchea**
  y se **graba en un loop de 2 compases** que se va desvaneciendo → la sala arma un tema, no ruido.
- La Stage manda un `tick` por negra; el celular sincroniza su pulso (compensando latencia) y mide la precisión.
- **Ronda de 60 s** (botón o tecla **B**): a tiempo +6/+10, fuera de tiempo −4, +2 por cada compañero
  que toca en la misma corchea. Gana el equipo con más **puntos por integrante**.
- Al terminar, la Stage llama a la **Edge Function `end-round`** (calcula el ganador del lado del servidor
  y guarda en `rounds`). El INSERT llega a todos por **Postgres Changes**. Si la función no está, guarda directo.

### Setup extra en Supabase

1. SQL Editor → ejecutar **`supabase-battle.sql`** (tabla `rounds`, Postgres Changes, `user_id`, pg_cron).
2. **Authentication → Sign In / Providers → "Allow anonymous sign-ins"** → ON.
3. **Edge Functions → Deploy a new function → Via editor**, nombre `end-round`, pegar
   `supabase/functions/end-round/index.ts`, deploy. En los settings de la función, desactivar
   **"Verify JWT"** (o dejarlo si activaste la auth anónima).

### Productos de Supabase usados

Realtime Broadcast · Realtime Presence · Realtime Postgres Changes · Postgres (+ RLS) ·
Database Functions (RPC `vote_snapshot`) · Storage · Auth anónima · Edge Functions · Cron (pg_cron).
La Stage muestra abajo al centro cuáles están activos en vivo.
"# supahack" 
