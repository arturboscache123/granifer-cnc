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

-- ===== FOTOS (Storage) =====
insert into storage.buckets (id, name, public) values ('fotos', 'fotos', false) on conflict (id) do nothing;
drop policy if exists "fotos leitura" on storage.objects;
drop policy if exists "fotos envio" on storage.objects;
drop policy if exists "fotos troca" on storage.objects;
drop policy if exists "fotos apagar" on storage.objects;
create policy "fotos leitura" on storage.objects for select to authenticated using (bucket_id = 'fotos');
create policy "fotos envio" on storage.objects for insert to authenticated with check (bucket_id = 'fotos');
create policy "fotos troca" on storage.objects for update to authenticated using (bucket_id = 'fotos');
create policy "fotos apagar" on storage.objects for delete to authenticated using (bucket_id = 'fotos');

-- ===== ARQUIVOS (manuais, projetos 3D, projetos elétricos, anexos de manutenção) =====
insert into storage.buckets (id, name, public) values ('arquivos', 'arquivos', false) on conflict (id) do nothing;
drop policy if exists "arquivos leitura" on storage.objects;
drop policy if exists "arquivos envio" on storage.objects;
drop policy if exists "arquivos troca" on storage.objects;
drop policy if exists "arquivos apagar" on storage.objects;
create policy "arquivos leitura" on storage.objects for select to authenticated using (bucket_id = 'arquivos');
create policy "arquivos envio" on storage.objects for insert to authenticated with check (bucket_id = 'arquivos');
create policy "arquivos troca" on storage.objects for update to authenticated using (bucket_id = 'arquivos');
create policy "arquivos apagar" on storage.objects for delete to authenticated using (bucket_id = 'arquivos');
