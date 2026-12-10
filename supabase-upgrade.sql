-- Ejecutar DESPUÉS de supabase.sql (no rompe nada si ya corriste el primero)

-- 1) Voto atómico: evita que se pierdan votos cuando muchos votan a la vez
create or replace function public.vote_snapshot(snap_id uuid)
returns int
language sql
security definer
set search_path = public
as $$
  update public.snapshots set votes = votes + 1 where id = snap_id returning votes;
$$;

grant execute on function public.vote_snapshot(uuid) to anon, authenticated;

-- 2) Storage: bucket público para las miniaturas de los snapshots
insert into storage.buckets (id, name, public)
values ('snapshots', 'snapshots', true)
on conflict (id) do nothing;

drop policy if exists "Public upload snapshot thumbs" on storage.objects;
create policy "Public upload snapshot thumbs"
  on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'snapshots');
