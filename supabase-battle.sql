-- Batalla de Bandas: ejecutar DESPUÉS de supabase.sql y supabase-upgrade.sql

-- 1) Historial de rondas
create table if not exists public.rounds (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  round_no int not null,
  winner text not null,
  scores jsonb not null default '{}'::jsonb,
  mvp text,
  mvp_points int not null default 0
);

alter table public.rounds enable row level security;

drop policy if exists "Public read rounds" on public.rounds;
create policy "Public read rounds" on public.rounds for select using (true);

-- fallback si la Edge Function no está deployada
drop policy if exists "Public insert rounds" on public.rounds;
create policy "Public insert rounds" on public.rounds for insert with check (true);

-- 2) Postgres Changes: que los INSERT de rounds lleguen en vivo a todos
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'rounds'
  ) then
    alter publication supabase_realtime add table public.rounds;
  end if;
end $$;

-- 3) Auth anónima: guardar quién creó cada snapshot (auth.uid() del usuario anónimo)
alter table public.snapshots add column if not exists user_id uuid default auth.uid();

-- 4) Cron (pg_cron): limpieza diaria de rondas viejas a las 4 AM
create extension if not exists pg_cron;
select cron.schedule(
  'supajam-cleanup-rounds',
  '0 7 * * *', -- 07:00 UTC = 04:00 Argentina
  $$ delete from public.rounds where created_at < now() - interval '7 days' $$
);
