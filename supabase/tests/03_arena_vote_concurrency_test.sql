-- BAIXA CULTURA BR — Teste Real de Concorrência de Voto em public.arena_votes
-- Requer duas sessões independentes conectadas ao mesmo banco PostgreSQL/Supabase descartável (após 001 + 002 + 003).
-- Objetivo: comprovar que duas tentativas concorrentes de INSERT com o mesmo (battle_id, voter_id)
--           resultam em exatamente 1 sucesso e 1 rejeição SQLSTATE 23505 (unique_violation).

-- ============================================================================
-- PREPARO (Sessão 0 — Setup isolado; ao final execute o bloco de limpeza)
-- ============================================================================
/*
insert into auth.users (id, email, raw_user_meta_data)
values
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', 'conc_a@baixacultura.invalid', '{"username":"conc_a","full_name":"Conc A"}'::jsonb),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2', 'conc_b@baixacultura.invalid', '{"username":"conc_b","full_name":"Conc B"}'::jsonb),
  ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', 'conc_voter@baixacultura.invalid', '{"username":"conc_voter","full_name":"Conc Voter"}'::jsonb)
on conflict (id) do nothing;

update public.profiles
set is_verified = true
where id in (
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'
);

insert into public.arena_battles (id, challenger_id, challenger_photo_url, opponent_id, status)
values (
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  'conc/a.jpg',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  'voting'
);
*/

-- ============================================================================
-- SESSÃO A (Executar em paralelo antes do COMMIT)
-- ============================================================================
/*
begin;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3"}', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', true);
set local role authenticated;

insert into public.arena_votes (battle_id, voter_id, voted_for_profile_id)
values (
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
);
-- Aguarde antes do COMMIT enquanto a Sessão B executa o INSERT abaixo!
-- A Sessão B ficará bloqueada no índice único até o COMMIT/ROLLBACK da Sessão A.
commit;
*/

-- ============================================================================
-- SESSÃO B (Executar simultaneamente enquanto a Sessão A mantém a transação aberta)
-- ============================================================================
/*
begin;
select set_config('request.jwt.claims', '{"role":"authenticated","sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3"}', true);
select set_config('request.jwt.claim.role', 'authenticated', true);
select set_config('request.jwt.claim.sub', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3', true);
set local role authenticated;

-- Resultado esperado após o COMMIT da Sessão A:
-- ERROR: duplicate key value violates unique constraint "arena_votes_battle_id_voter_id_key" (SQLSTATE 23505)
insert into public.arena_votes (battle_id, voter_id, voted_for_profile_id)
values (
  'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
);
rollback;
*/

-- ============================================================================
-- VERIFICAÇÃO & LIMPEZA (Sessão 0)
-- ============================================================================
/*
select count(*) as total_votos_eleitor_concorrente
from public.arena_votes
where battle_id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1'
  and voter_id = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
-- Esperado: 1

delete from public.arena_battles where id = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
delete from auth.users where id in (
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'
);
*/
