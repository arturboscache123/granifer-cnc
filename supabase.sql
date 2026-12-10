-- =====================================================================
-- RBI CNC — banco de dados (Supabase > SQL Editor > New query > Run)
-- Pode rodar de novo quantas vezes quiser: ele atualiza as regras.
-- Só quem foi APROVADO pelo administrador no site lê e grava dados.
-- =====================================================================
create table if not exists public.records (
  coll text not null,
  id text not null,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text,
  primary key (coll, id)
);
alter table public.records enable row level security;

-- e-mail de quem está logado
create or replace function public.rbi_email() returns text
language sql stable as $$ select lower(coalesce(auth.jwt() ->> 'email', '')) $$;

-- usuário aprovado (cadastrado em Usuários, ativo e não pendente)
create or replace function public.rbi_aprovado() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.records
    where coll = 'users' and lower(data ->> 'login') = public.rbi_email()
      and coalesce(data ->> 'active', 'true') <> 'false'
      and coalesce(data ->> 'role', '') <> 'pendente');
$$;

-- administrador
create or replace function public.rbi_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.records
    where coll = 'users' and lower(data ->> 'login') = public.rbi_email()
      and coalesce(data ->> 'active', 'true') <> 'false'
      and data ->> 'role' = 'admin');
$$;

-- ainda não existe nenhum usuário (o primeiro a entrar vira administrador)
create or replace function public.rbi_sem_usuarios() returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.records where coll = 'users');
$$;

-- regras da tabela
drop policy if exists "logados leem" on public.records;
drop policy if exists "logados gravam" on public.records;
drop policy if exists "rbi ler" on public.records;
drop policy if exists "rbi inserir" on public.records;
drop policy if exists "rbi alterar" on public.records;
drop policy if exists "rbi apagar" on public.records;

create policy "rbi ler" on public.records for select to authenticated using (
  public.rbi_aprovado()
  or (coll = 'users' and lower(data ->> 'login') = public.rbi_email())
);
create policy "rbi inserir" on public.records for insert to authenticated with check (
  (coll <> 'users' and public.rbi_aprovado())
  or (coll = 'users' and (
        public.rbi_admin()
     or (public.rbi_sem_usuarios() and lower(data ->> 'login') = public.rbi_email() and data ->> 'role' = 'admin')
     or (lower(data ->> 'login') = public.rbi_email() and data ->> 'role' = 'pendente' and data ->> 'active' = 'false')
  ))
);
create policy "rbi alterar" on public.records for update to authenticated
  using ((coll <> 'users' and public.rbi_aprovado()) or (coll = 'users' and public.rbi_admin()))
  with check ((coll <> 'users' and public.rbi_aprovado()) or (coll = 'users' and public.rbi_admin()));
create policy "rbi apagar" on public.records for delete to authenticated
  using ((coll <> 'users' and public.rbi_aprovado()) or (coll = 'users' and public.rbi_admin()));

-- espaços de arquivos (fotos dos checklists; documentos e anexos)
insert into storage.buckets (id, name, public) values ('fotos', 'fotos', false) on conflict (id) do nothing;
insert into storage.buckets (id, name, public) values ('arquivos', 'arquivos', false) on conflict (id) do nothing;

drop policy if exists "fotos leitura" on storage.objects;
drop policy if exists "fotos envio" on storage.objects;
drop policy if exists "fotos troca" on storage.objects;
drop policy if exists "fotos apagar" on storage.objects;
drop policy if exists "arquivos leitura" on storage.objects;
drop policy if exists "arquivos envio" on storage.objects;
drop policy if exists "arquivos troca" on storage.objects;
drop policy if exists "arquivos apagar" on storage.objects;
drop policy if exists "rbi arquivos ler" on storage.objects;
drop policy if exists "rbi arquivos enviar" on storage.objects;
drop policy if exists "rbi arquivos trocar" on storage.objects;
drop policy if exists "rbi arquivos apagar" on storage.objects;

create policy "rbi arquivos ler" on storage.objects for select to authenticated
  using (bucket_id in ('fotos', 'arquivos') and public.rbi_aprovado());
create policy "rbi arquivos enviar" on storage.objects for insert to authenticated
  with check (bucket_id in ('fotos', 'arquivos') and public.rbi_aprovado());
create policy "rbi arquivos trocar" on storage.objects for update to authenticated
  using (bucket_id in ('fotos', 'arquivos') and public.rbi_aprovado());
create policy "rbi arquivos apagar" on storage.objects for delete to authenticated
  using (bucket_id in ('fotos', 'arquivos') and public.rbi_aprovado());

-- Permissões (projetos novos do Supabase não liberam a tabela sozinhos)
grant usage on schema public to authenticated;
grant select, insert, update, delete on table public.records to authenticated;
revoke all on table public.records from anon;
grant execute on function public.rbi_email(), public.rbi_aprovado(), public.rbi_admin(), public.rbi_sem_usuarios() to authenticated;
-- Administrador define a senha de um usuário pelo site
create or replace function public.rbi_definir_senha(p_email text, p_senha text)
returns text language plpgsql security definer set search_path = public, extensions, auth as $$
declare n int;
begin
  if not public.rbi_admin() then raise exception 'Somente o administrador pode definir senhas'; end if;
  if length(coalesce(p_senha,'')) < 6 then raise exception 'A senha precisa ter pelo menos 6 caracteres'; end if;
  update auth.users set encrypted_password = extensions.crypt(p_senha, extensions.gen_salt('bf')),
         email_confirmed_at = coalesce(email_confirmed_at, now()), updated_at = now()
   where lower(email) = lower(trim(p_email));
  get diagnostics n = row_count;
  return case when n > 0 then 'ok' else 'nao_existe' end;
end $$;
revoke all on function public.rbi_definir_senha(text, text) from public, anon;
grant execute on function public.rbi_definir_senha(text, text) to authenticated;
