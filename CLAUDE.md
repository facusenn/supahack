# CLAUDE.md — SupaJam Rosario (Supabase Builder Day)

## Contexto del Proyecto
Aplicación web interactiva en tiempo real para una hackathon de 90 minutos (Supabase Builder Day Rosario).
Permite que toda la sala controle en vivo desde sus celulares una obra visual y sonora proyectada en una pantalla principal ("Stage"), usando **Supabase Realtime (`Broadcast` + `Presence`)** y guardando momentos destacados ("Snapshots") en **Supabase Postgres**.

## Stack Técnico (Estricto — No agregar librerías innecesarias)
- **Frontend:** React 18 + Vite + TypeScript + Tailwind CSS
- **Backend / Realtime:** `@supabase/supabase-js` v2
- **QR:** `qrcode.react` (para mostrar el QR de acceso en la vista Stage)
- **Iconos:** `lucide-react`
- **Audio & Gráficos:** HTML5 `<canvas>` nativo + Web Audio API nativo (cero librerías pesadas de audio o 3D)

## Variables de Entorno
Usar únicamente:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

## Esquema de Base de Datos (Supabase Postgres)
Existe una única tabla pública `snapshots`:
```sql
create table if not exists public.snapshots (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  author text not null default 'Anon',
  palette text not null default 'cyber',
  energy int not null default 50,
  pattern text not null default 'wave',
  votes int not null default 0
);

alter table public.snapshots enable row level security;

create policy "Public read snapshots"
  on public.snapshots for select using (true);

create policy "Public insert snapshots"
  on public.snapshots for insert with check (true);

create policy "Public update votes"
  on public.snapshots for update using (true);
```

## Arquitectura de la App
La app tiene **dos modos** accesibles mediante query param (`?mode=stage` o `?mode=pad`) y con detección automática por tamaño de pantalla (desktop >= 768px abre `stage` por defecto; mobile < 768px abre `pad` por defecto), más un botón discreto para alternar manualmente:

1. **Vista Stage (`StageView.tsx`) — Pantalla Proyectada:**
   - Canvas HTML5 a pantalla completa (`100vw x 100vh`) con fondo oscuro (`#05050A`) y visuales generativos fluidos a 60fps (partículas conectadas, ondas radiales, pulsos de color y geometría reactiva).
   - Suscripta al canal de Supabase Realtime `room:rosario`:
     - **`presence`**: muestra un badge elegante en vivo con la cantidad de personas conectadas en la sala (ej. `"24 conectados en vivo"`).
     - **`broadcast` (evento `pulse`)**: recibe disparos en tiempo real (`{ type, color, intensity, noteIndex, author }`) y dispara ondas expansivas, cambios de paleta, partículas y una nota armoniosa con Web Audio API (escala pentatónica menor para que cualquier combinación suene bien). Incluye botón `"Activar Audio"` para cumplir con las políticas de autoplay del navegador.
   - Muestra un **código QR** en una esquina apuntando a la URL actual con `?mode=pad` para que el público escanee y entre directo.
   - Drawer o panel lateral colapsable con los **Snapshots guardados** en Postgres (ordenados por votos/recientes), permitiendo reproducir su configuración visual o darles voto (`+1`).

2. **Vista Pad (`PadView.tsx`) — Controlador Táctil Mobile-First:**
   - Interfaz tipo sintetizador/controlador táctil sin scroll innecesario, diseñada para usarse con el pulgar.
   - Campo superior opcional y rápido para alias (`"Tu nombre / handle"`, persistido en `localStorage`, por defecto un alias aleatorio estilo `"Builder #42"`).
   - **6 Pads táctiles grandes y vibrantes** que envían eventos `broadcast` (`event: 'pulse'`) al canal `room:rosario` con feedback háptico (`navigator.vibrate(20)` si está disponible) y animación visual al tocar:
     1. `PULSE` (onda expansiva + nota raíz)
     2. `NOVA` (explosión de partículas + quinta)
     3. `WAVE` (distorsión de onda + octava)
     4. `GLITCH` (cambio de patrón geométrico + tercera)
     5. `CHROMA` (rotación de paleta neon + séptima)
     6. `DROP` (pulso grave + flash visual en Stage)
   - Control deslizante de **Energía / Intensidad** (`10` a `100`).
   - Botón destacado **"Guardar Snapshot en Vivo"**: inserta el estado actual (`author`, `palette`, `energy`, `pattern`) en la tabla `snapshots` de Supabase y muestra confirmación instantánea.

## Reglas de Desarrollo para Claude Code
- **Sin Auth complejo:** Cero pantallas de login. Todo funciona al instante al abrir la URL.
- **Baja latencia:** Configurar el canal de Realtime con `{ config: { broadcast: { self: true } } }` para que el feedback sea inmediato.
- **Resiliencia en demo:** Si las variables de Supabase aún no están configuradas, mostrar un banner claro pero permitir probar el canvas/audio localmente sin romper la app.
- **Código limpio y modular:**
  - `src/lib/supabase.ts` (cliente Supabase)
  - `src/lib/audio.ts` (motor Web Audio API con escala pentatónica)
  - `src/hooks/useSupaJam.ts` (manejo de `broadcast`, `presence` y CRUD de `snapshots`)
  - `src/components/StageView.tsx`
  - `src/components/PadView.tsx`
  - `src/App.tsx`
- Priorizar estética moderna, alto contraste, animaciones suaves y cero errores de TypeScript (`npm run build` debe compilar limpio).
```

### Pasos rápidos ahora mismo (en menos de 5 minutos)
1. **En Supabase:** Creá un proyecto nuevo, andá a **SQL Editor**, pegá el bloque SQL de arriba y ejecutalo. Copiá tu `Project URL` y `anon public key`.
2. **En tu terminal:**
   ```bash
   npm create vite@latest supajam -- --template react-ts
   cd supajam
   npm install @supabase/supabase-js qrcode.react lucide-react
   npm install -D tailwindcss @tailwindcss/vite
   ```
   *(Agregá `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` en `.env.local` y guardá el archivo `CLAUDE.md` en la raíz).*
3. **Abrí `claude` en la terminal y pegale este primer prompt:**
   > Lee `CLAUDE.md` y construí toda la aplicación completa siguiendo exactamente la arquitectura, los archivos y las reglas definidas ahí. Asegurate de que `npm run build` compile sin errores de TypeScript y que tanto `StageView` como `PadView` se vean increíbles y funcionen en tiempo real.

¡Muchos éxitos hoy en Rosario! Si cuando lo levantes querés ajustar algún efecto visual o sumar algún detalle para la demo, avisame.