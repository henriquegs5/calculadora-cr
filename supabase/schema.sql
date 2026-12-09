-- supabase/schema.sql
-- Banco da calculadora-cr: uma tabela (materias) com RLS por usuario.
--
-- Como usar: Supabase -> SQL Editor -> New query -> cole este arquivo -> Run.
-- Pode rodar de novo sem erro (idempotente): a tabela so e criada se nao
-- existir, e as policies sao recriadas.
--
-- Montado a partir do uso no codigo:
--   - src/supabase.js le e grava: id, nome, peso, p1, p2, pf, periodo,
--     media_ajustada, user_id. Filtra por user_id e ordena por periodo, nome.
--   - so peso, p1, p2, pf e media_ajustada sao editados depois de criados;
--     nome e periodo sao imutaveis, porque (user_id, nome, periodo) e a chave
--     que liga o resultado do C de volta a linha do banco (src/store.js).
--   - os checks repetem src/validacao.js (a primeira linha de defesa e o JS;
--     estes garantem o mesmo mesmo que alguem chame a API direto).

create table if not exists public.materias (
  id uuid primary key default gen_random_uuid(),
  -- dono da linha; apagar o usuario em auth.users apaga as materias dele junto
  user_id uuid references auth.users on delete cascade not null default auth.uid(),

  -- ate 99 caracteres (o C guarda em nome[100]); sem virgula nem quebra de
  -- linha, que sao os separadores do texto trocado com o C
  nome text not null
    check (char_length(btrim(nome)) between 1 and 99)
    check (nome !~ '[,\r\n]'),

  -- indice de periodo do C: MAX_PERIODOS = 20, entao 0 a 19
  periodo integer not null
    check (periodo between 0 and 19),

  -- inteiro positivo; vazio no formulario vira 1 (PESO_PADRAO em formato.js)
  peso integer not null default 1
    check (peso > 0),

  -- notas opcionais de 0 a 10, ate 2 casas decimais
  p1 numeric(4, 2) check (p1 between 0 and 10),
  p2 numeric(4, 2) check (p2 between 0 and 10),
  pf numeric(4, 2) check (pf between 0 and 10),

  -- escolha do usuario no empate de arredondamento (null = sem escolha)
  media_ajustada numeric(4, 2) check (media_ajustada between 0 and 10),

  unique (user_id, nome, periodo)
);

-- ---------------------------------------------------------------
-- RLS: cada usuario so enxerga e mexe nas proprias materias
-- ---------------------------------------------------------------

alter table public.materias enable row level security;

drop policy if exists "materias_select_proprias" on public.materias;
create policy "materias_select_proprias"
  on public.materias for select
  to authenticated
  using (user_id = auth.uid());

drop policy if exists "materias_insert_proprias" on public.materias;
create policy "materias_insert_proprias"
  on public.materias for insert
  to authenticated
  with check (user_id = auth.uid());

-- using: so linhas proprias podem ser alteradas;
-- with check: e nao podem ser "passadas" para outro usuario
drop policy if exists "materias_update_proprias" on public.materias;
create policy "materias_update_proprias"
  on public.materias for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "materias_delete_proprias" on public.materias;
create policy "materias_delete_proprias"
  on public.materias for delete
  to authenticated
  using (user_id = auth.uid());
