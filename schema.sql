-- =====================================================================
-- FIDELIDADE — banco de dados completo (Supabase)
-- Cole TUDO isto no SQL Editor do Supabase e clique em "Run".
-- Pode rodar de novo sem medo: o script é seguro para repetir.
-- =====================================================================

-- ---------- TABELAS ----------
create table if not exists lojas (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  slug text not null unique default substr(replace(gen_random_uuid()::text, '-', ''), 1, 8),
  nome text not null default 'Minha loja',
  meta_pontos int not null default 10 check (meta_pontos between 2 and 50),
  premio text not null default 'Café grátis',
  created_at timestamptz not null default now()
);

-- caso a tabela já exista da versão anterior, garante a coluna slug
alter table lojas add column if not exists slug text;
update lojas set slug = substr(replace(gen_random_uuid()::text, '-', ''), 1, 8) where slug is null;
alter table lojas alter column slug set default substr(replace(gen_random_uuid()::text, '-', ''), 1, 8);
alter table lojas alter column slug set not null;
create unique index if not exists lojas_slug_key on lojas(slug);

create table if not exists clientes (
  id uuid primary key default gen_random_uuid(),
  loja_id uuid not null references lojas(id) on delete cascade,
  telefone text not null,
  nome text,
  created_at timestamptz not null default now(),
  unique (loja_id, telefone)
);

create table if not exists movimentacoes (
  id uuid primary key default gen_random_uuid(),
  cliente_id uuid not null references clientes(id) on delete cascade,
  tipo text not null check (tipo in ('ponto', 'resgate')),
  created_at timestamptz not null default now()
);

create index if not exists idx_mov_cliente on movimentacoes(cliente_id, created_at);

-- ---------- SEGURANÇA DO LOJISTA ----------
-- Cada lojista só enxerga os dados da própria loja.
alter table lojas enable row level security;
alter table clientes enable row level security;
alter table movimentacoes enable row level security;

drop policy if exists "loja_do_dono" on lojas;
create policy "loja_do_dono" on lojas
  for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists "clientes_da_loja" on clientes;
create policy "clientes_da_loja" on clientes
  for all using (loja_id in (select id from lojas where owner_id = auth.uid()))
  with check (loja_id in (select id from lojas where owner_id = auth.uid()));

drop policy if exists "mov_da_loja" on movimentacoes;
create policy "mov_da_loja" on movimentacoes
  for all using (cliente_id in (select c.id from clientes c join lojas l on l.id = c.loja_id where l.owner_id = auth.uid()))
  with check (cliente_id in (select c.id from clientes c join lojas l on l.id = c.loja_id where l.owner_id = auth.uid()));

-- ---------- PÁGINA DO CLIENTE (acesso público e limitado) ----------
-- O cliente NÃO lê as tabelas. Ele só chama estas duas funções, que devolvem
-- apenas o necessário (nome da loja, meta, prêmio e o saldo do próprio telefone).

create or replace function public.consultar_cartao(p_slug text, p_tel text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  l public.lojas;
  c public.clientes;
  pts int;
  res int;
begin
  select * into l from public.lojas where slug = p_slug;
  if not found then
    return json_build_object('erro', 'loja_nao_encontrada');
  end if;

  select * into c from public.clientes where loja_id = l.id and telefone = p_tel;
  if not found then
    return json_build_object('loja', l.nome, 'meta', l.meta_pontos, 'premio', l.premio, 'cadastrado', false);
  end if;

  select count(*) filter (where tipo = 'ponto'),
         count(*) filter (where tipo = 'resgate')
    into pts, res
    from public.movimentacoes where cliente_id = c.id;

  return json_build_object(
    'loja', l.nome, 'meta', l.meta_pontos, 'premio', l.premio,
    'cadastrado', true, 'nome', c.nome,
    'saldo', greatest(0, pts - res * l.meta_pontos)
  );
end;
$$;

create or replace function public.entrar_no_programa(p_slug text, p_tel text, p_nome text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  l public.lojas;
begin
  if p_tel !~ '^[0-9]{10,11}$' then
    return json_build_object('erro', 'telefone_invalido');
  end if;
  select * into l from public.lojas where slug = p_slug;
  if not found then
    return json_build_object('erro', 'loja_nao_encontrada');
  end if;

  insert into public.clientes (loja_id, telefone, nome)
  values (l.id, p_tel, nullif(left(trim(coalesce(p_nome, '')), 60), ''))
  on conflict (loja_id, telefone) do nothing;

  return public.consultar_cartao(p_slug, p_tel);
end;
$$;

grant execute on function public.consultar_cartao(text, text) to anon, authenticated;
grant execute on function public.entrar_no_programa(text, text, text) to anon, authenticated;
