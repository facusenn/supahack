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
