-- Rode este script em Supabase > SQL Editor > New query > Run
create table if not exists public.records (
  coll text not null,
  id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text,
  primary key (coll, id)
);
alter table public.records enable row level security;
-- Somente usuários logados (criados em Authentication > Users) acessam.
drop policy if exists "logados leem" on public.records;
drop policy if exists "logados gravam" on public.records;
create policy "logados leem" on public.records for select to authenticated using (true);
create policy "logados gravam" on public.records for all to authenticated using (true) with check (true);
