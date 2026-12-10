<div align="center">

# 🎛️ SupaJam Rosario

### Una sala entera, un instrumento. Cuatro bandas, una batalla.

**Escaneás un QR, tu celular se convierte en un instrumento y la pantalla gigante reacciona en tiempo real.**
La sala se divide en 4 bandas que tocan sobre el mismo loop… y compiten por ver quién toca más a tiempo.

![Supabase](https://img.shields.io/badge/Supabase-9_productos-3ECF8E?style=for-the-badge&logo=supabase&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?style=for-the-badge&logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?style=for-the-badge&logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-8-646CFF?style=for-the-badge&logo=vite&logoColor=white)
![Tailwind](https://img.shields.io/badge/Tailwind-4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)

*Hecho en 90 minutos para el **Supabase Builder Day Rosario** 🇦🇷*

<img src="docs/stage-victoria.png" alt="Stage: final de ronda, ganó Batería" width="100%" />

</div>

---

## ⚡ Qué es

|  | 🖥️ **Stage** (proyector) | 📱 **Pad** (cada celular) |
|---|---|---|
| **Qué ves** | Canvas generativo a 60 fps, núcleos de cada banda, proyectiles, rayos, marcador | 4 pads de tu instrumento, pulso visual, tu puntaje, a quién estás atacando |
| **Qué hace** | Es el **reloj musical** (120 BPM), el motor de audio y el árbitro | Mide tu precisión, vibra, manda tus toques en ~50 ms |
| **Cómo entrás** | `?mode=stage` (o desktop ≥ 768px) | Escaneando el QR → `?mode=pad` |

Cero login. Cero instalación. Cero librerías de audio o 3D: todo es `<canvas>` y Web Audio API nativos.

## 🥁 Cómo se juega: Batalla de Bandas

<img src="docs/pad.png" alt="Pad en el celular" width="230" align="right" />

1. **Escaneás el QR** y quedás en una banda (la que tenga menos gente):
   🥁 **Batería** · 🎸 **Bajo** · 🎹 **Acordes** · 🎤 **Melodía**
2. **Jam libre:** todos tocan sobre una progresión **Am – F – C – G**. Cada toque se **cuantiza a la corchea** y se **graba en un loop** de 2 compases que se va desvaneciendo. Resultado: la sala arma un tema, no ruido. El bajo y los acordes siguen la armonía solos, así que **nada suena desafinado**.
3. **⚔️ ¡Batalla! (60 s):**
   - Toque **a tiempo** → `+6` / `+10` y dispara un **cometa** contra la banda rival que va primera.
   - Varios de tu banda en **la misma corchea** → bonus y un **rayo láser** combinado.
   - Toque **fuera de tiempo** → `−4` y el disparo se apaga en tu propia base. Spamear no sirve.
4. **Gana la banda con más puntos por integrante** (los equipos chicos compiten de igual a igual). El núcleo ganador explota en fuegos artificiales, los demás se rompen en pedazos y se corona al **MVP**.

Extras: **SYNC** (si un cuarto de la sala toca junta, explota la pantalla), **XY pad** (tu dedo mueve una luz con tu nombre), **snapshots** con miniatura, votos desde el celular y **latencia en vivo**.

<br clear="right"/>

<img src="docs/stage-batalla.png" alt="Stage en plena batalla" width="100%" />

---

## 🟢 Supabase: 9 productos y para qué los usamos

La consigna pedía al menos 2. Usamos todos los que tenían sentido, y la Stage muestra **en vivo** cuáles están activos.

| Producto | Qué hace en SupaJam | Por qué este y no otra cosa |
|---|---|---|
| ⚡ **Realtime Broadcast** | Transporta cada toque (`pulse`), el pulso del reloj (`tick`), el XY (`move`) y el estado visual (`state`) | Mensajes efímeros de baja latencia entre clientes, **sin pasar por la base**. Con `self: true` cada celular recibe su propio eco y así **mide su latencia ida y vuelta** |
| 👥 **Realtime Presence** | Quién está conectado, con qué alias y en qué banda. Arma los orbes de la Stage y balancea los equipos | Estado compartido que se limpia solo cuando alguien cierra la pestaña. Sin tabla de "usuarios online" ni heartbeats propios |
| 🔔 **Realtime Postgres Changes** | Cada ronda que se guarda en `rounds` llega sola a todos los celulares y a la Stage | El resultado oficial sale de la base, no de un cliente. Si la Stage se reinicia, el historial sigue ahí |
| 🐘 **Postgres + RLS** | Tablas `snapshots` (momentos guardados, votos) y `rounds` (historial de batallas) | Persistencia real con políticas RLS para que el público lea y escriba solo lo que corresponde, sin backend propio |
| 🧮 **Database Functions (RPC)** | `vote_snapshot(id)` suma el voto con `votes = votes + 1` | Con 40 personas votando a la vez, un `update` leído en el cliente pierde votos. La función lo hace **atómico** |
| 🗂️ **Storage** | Cuando alguien guarda un snapshot, la Stage captura el canvas y sube la miniatura a `snapshots/<id>.jpg` | Bucket público con política de solo-insert: las imágenes se sirven por CDN sin código extra |
| 🔐 **Auth (anónima)** | Cada celular obtiene una identidad real (`auth.uid()`) **sin pantalla de login** | Mantiene la regla de "cero login" pero deja cada snapshot asociado a un usuario. Es la base para anti-trampa o perfiles más adelante |
| 🛰️ **Edge Functions** | `end-round` recibe los puntajes, los sanea, **calcula el ganador del lado del servidor** y lo inserta con la service role | El veredicto no lo decide el navegador. Si la función no está deployada, la app guarda directo (fallback) |
| ⏰ **Cron (pg_cron)** | Limpieza diaria de rondas de más de 7 días | Mantenimiento dentro de la base, sin servidores ni workers aparte |

### 🧭 Cómo fluye todo

```mermaid
flowchart LR
  subgraph Phones["📱 Pads (celulares)"]
    P1[🥁 Batería]
    P2[🎸 Bajo]
    P3[🎹 Acordes]
    P4[🎤 Melodía]
  end

  subgraph SB["🟢 Supabase"]
    RT["⚡ Realtime<br/>Broadcast + Presence"]
    PG[("🐘 Postgres<br/>snapshots · rounds")]
    ST["🗂️ Storage<br/>miniaturas"]
    EF["🛰️ Edge Function<br/>end-round"]
    AU["🔐 Auth anónima"]
    CR["⏰ pg_cron"]
  end

  Stage["🖥️ Stage<br/>reloj · audio · árbitro"]

  Phones -- "pulse / move" --> RT
  RT -- "pulse / move" --> Stage
  Stage -- "tick (cada negra) / state" --> RT
  RT -- "tick" --> Phones
  Phones -- "snapshot / voto (RPC)" --> PG
  Stage -- "captura del canvas" --> ST
  Stage -- "fin de ronda" --> EF
  EF -- "insert ganador" --> PG
  PG -- "Postgres Changes" --> Phones
  PG -- "Postgres Changes" --> Stage
  AU -.-> Phones
  CR -.-> PG
```

### 🎼 Cómo sincroniza el tempo

La Stage es el **reloj maestro**. En cada negra manda un `tick` con `inMs` (cuánto falta para el pulso). Cada celular calcula `pulso_local = llegada + inMs − latencia`, suavizado para absorber el jitter. Cuando tocás, el celular mide tu distancia a la corchea más cercana y manda esa precisión. La Stage cuantiza el toque a la grilla y lo programa en el `AudioContext` con *lookahead*, así suena exactamente a tiempo aunque la red no sea perfecta.

---

## 🚀 Correrlo

```bash
git clone https://github.com/facusenn/supahack.git
cd supahack
npm install
cp .env.example .env.local   # VITE_SUPABASE_URL y VITE_SUPABASE_ANON_KEY (anon o publishable)
npm run dev                  # escucha en la red: abrí la Stage con la IP de "Network"
```

### Setup de Supabase (≈ 3 min)

1. **SQL Editor** → ejecutar en orden: `supabase.sql` → `supabase-upgrade.sql` → `supabase-battle.sql`
2. **Authentication → Sign In / Providers** → activar *Allow anonymous sign-ins*
3. **Edge Functions → Deploy a new function → Via editor** → nombre `end-round`, pegar [`supabase/functions/end-round/index.ts`](supabase/functions/end-round/index.ts) y desactivar *Verify JWT*

> Sin Supabase configurado la app arranca en **modo local**: la Stage y un Pad en pestañas del mismo navegador se sincronizan por `BroadcastChannel`.

### ⌨️ Atajos en la Stage

| Tecla | Acción |
|---|---|
| `B` | Empezar batalla |
| `1`–`4` | Tocar la batería (para probar sin celular) |
| `S` | Disparar un SYNC |

---

## 🗂️ Estructura

```
src/
├── lib/
│   ├── supabase.ts      # cliente, auth anónima, URLs de Storage
│   ├── band.ts          # equipos, instrumentos, progresión, scoring
│   ├── audio.ts         # sintetizador Web Audio: batería, bajo, acordes, lead
│   ├── visuals.ts       # motor canvas: partículas, núcleos, proyectiles, rayos
│   └── types.ts
├── hooks/useSupaJam.ts  # Broadcast, Presence, Postgres Changes, Storage, RPC, Edge Function
└── components/
    ├── StageView.tsx    # reloj, scheduler, árbitro, UI del proyector
    ├── PadView.tsx      # controlador táctil mobile-first
    └── Thumb.tsx
supabase/functions/end-round/   # Edge Function (Deno)
supabase*.sql                   # esquema, RLS, RPC, Storage, Realtime, pg_cron
```

---

<div align="center">

**Hecho por [Facundo Senn](https://github.com/facusenn) en Rosario, con 🟢 Supabase y mucho 🔊**

</div>
