-- BAIXA CULTURA BR — Suíte SQL Executável de Segurança RLS, BC ARENA e Janelas 1x1
-- Execução segura em banco PostgreSQL descartável (ou homologação) envolvida integralmente em BEGIN ... ROLLBACK.
-- Pré-requisito: migrações 001, 002 e 003 aplicadas (e stubs de auth/storage caso executado fora do Supabase gerenciado).

begin;

do $$
declare
  v_admin_id uuid := '11111111-1111-4111-8111-111111111101';
  v_verified_a uuid := '11111111-1111-4111-8111-111111111102';
  v_verified_b uuid := '11111111-1111-4111-8111-111111111103';
  v_voter_1 uuid := '11111111-1111-4111-8111-111111111104';
  v_voter_2 uuid := '11111111-1111-4111-8111-111111111105';
  v_unverified uuid := '11111111-1111-4111-8111-111111111106';

  v_comp_open_id uuid := '22222222-2222-4222-8222-222222222201';
  v_comp_closed_id uuid := '22222222-2222-4222-8222-222222222202';

  v_event_pub_id uuid := '33333333-3333-4333-8333-333333333301';
  v_event_draft_id uuid := '33333333-3333-4333-8333-333333333302';

  v_post_id uuid := '44444444-4444-4444-8444-444444444401';
  v_comment_id uuid := '44444444-4444-4444-8444-444444444402';
  v_listing_id uuid := '55555555-5555-4555-8555-555555555501';

  v_battle_id uuid;
  v_battle_2 uuid;
  v_battle_comp uuid;
  v_battle_cancel uuid;
  v_battle_legacy_cancel uuid;
  v_battle_legacy_voted uuid;
  v_vehicle_id uuid;
  v_post_share_id uuid;
  v_shares_count integer;
  v_recorded boolean;

  v_starts timestamptz;
  v_ends timestamptz;
  v_hours numeric;
  v_count integer;
  v_duration_check integer;
  h integer;
  invalid_cfg text;
begin
  -- ==========================================================================
  -- 0. FIXTURES ISOLADAS (auth.users + profiles + eventos + post + competições)
  -- ==========================================================================
  insert into auth.users (id, email, raw_user_meta_data)
  values
    (v_admin_id, 'test_admin_003@baixacultura.invalid', '{"username":"test_admin_003","full_name":"Admin Teste"}'::jsonb),
    (v_verified_a, 'test_ver_a_003@baixacultura.invalid', '{"username":"test_ver_a_003","full_name":"Piloto A"}'::jsonb),
    (v_verified_b, 'test_ver_b_003@baixacultura.invalid', '{"username":"test_ver_b_003","full_name":"Piloto B"}'::jsonb),
    (v_voter_1, 'test_voter1_003@baixacultura.invalid', '{"username":"test_voter1_003","full_name":"Eleitor 1"}'::jsonb),
    (v_voter_2, 'test_voter2_003@baixacultura.invalid', '{"username":"test_voter2_003","full_name":"Eleitor 2"}'::jsonb),
    (v_unverified, 'test_unver_003@baixacultura.invalid', '{"username":"test_unver_003","full_name":"Nao Verificado"}'::jsonb)
  on conflict (id) do nothing;

  -- Confirma que handle_new_user() criou os perfis básicos com defaults seguros
  select count(*) into v_count
  from public.profiles
  where id in (v_admin_id, v_verified_a, v_verified_b, v_voter_1, v_voter_2, v_unverified)
    and role = 'member'
    and is_verified = false
    and is_pro = false
    and pro_expires_at is null;
  if v_count <> 6 then
    raise exception 'FALHA TESTE 0: handle_new_user() não criou os 6 perfis com defaults seguros.';
  end if;

  -- Promove papéis e verificações apenas como servidor (postgres/service_role)
  update public.profiles set role = 'admin', is_verified = true where id = v_admin_id;
  update public.profiles set is_verified = true where id in (v_verified_a, v_verified_b, v_voter_1, v_voter_2);

  insert into public.events (id, organizer_id, title, description, location_name, city, state, starts_at, status)
  values
    (v_event_pub_id, v_admin_id, 'Encontro Teste Publicado', 'Desc', 'Pátio Teste', 'Belo Horizonte', 'MG', now() + interval '7 days', 'published'),
    (v_event_draft_id, v_admin_id, 'Encontro Rascunho', 'Desc', 'Pátio Teste', 'Belo Horizonte', 'MG', now() + interval '7 days', 'draft');

  insert into public.arena_competitions (id, title, competition_type, category, rules_snapshot, starts_at, ends_at, status, created_by)
  values
    (v_comp_open_id, 'Campeonato Aberto Teste', 'monthly', 'Rebaixados', '{}'::jsonb, now() - interval '1 hour', now() + interval '2 days', 'voting', v_admin_id),
    (v_comp_closed_id, 'Campeonato Expirado Teste', 'monthly', 'Rebaixados', '{}'::jsonb, now() - interval '3 days', now() - interval '1 hour', 'voting', v_admin_id);

  -- ==========================================================================
  -- 1. PROFILES: ESCALADA BLOQUEADA, UPSERT LEGÍTIMO PERMITIDO E ANTI-SPOOFING JWT
  -- ==========================================================================
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_unverified)::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_unverified::text, true);
  set local role authenticated;

  -- Atualização legítima via padrão AuthContext.upsert (inclui id = auth.uid() sem mudar id)
  insert into public.profiles (id, username, full_name, bio, city, state)
  values (v_unverified, 'test_unver_003', 'Nome Editado', 'Bio ok', 'Contagem', 'MG')
  on conflict (id) do update
  set id = excluded.id,
      full_name = excluded.full_name,
      bio = excluded.bio,
      city = excluded.city,
      state = excluded.state;

  -- Tentativa de escalar is_verified / role / is_pro como authenticated DEVE falhar
  begin
    update public.profiles set is_verified = true where id = v_unverified;
    raise exception 'FALHA TESTE 1A: authenticated conseguiu alterar is_verified.';
  exception when insufficient_privilege or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  begin
    update public.profiles set role = 'super_admin' where id = v_unverified;
    raise exception 'FALHA TESTE 1B: authenticated conseguiu alterar role.';
  exception when insufficient_privilege or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  -- Simulação de spoof de claim mantendo role SQL = authenticated
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform set_config('request.jwt.claims', '{"role":"service_role"}'::text, true);
  begin
    update public.profiles set role = 'admin' where id = v_unverified;
    raise exception 'FALHA TESTE 1C: spoof de JWT claim permitiu alterar role.';
  exception when insufficient_privilege or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  reset role;
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  -- ==========================================================================
  -- 2. EVENT_PARTICIPANTS: CHECK-IN E EXCLUSÃO COM CHECKIN_CODE
  -- ==========================================================================
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_voter_1)::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_voter_1::text, true);
  set local role authenticated;

  insert into public.event_participants (event_id, profile_id) values (v_event_pub_id, v_voter_1);
  delete from public.event_participants where event_id = v_event_pub_id and profile_id = v_voter_1;
  insert into public.event_participants (event_id, profile_id) values (v_event_pub_id, v_voter_1);

  begin
    insert into public.event_participants (event_id, profile_id) values (v_event_draft_id, v_voter_1);
    raise exception 'FALHA TESTE 2A: permitiu inscrição em evento draft.';
  exception when insufficient_privilege or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  begin
    insert into public.event_participants (event_id, profile_id, checkin_code)
    values (v_event_pub_id, v_voter_2, 'HACK-01');
    raise exception 'FALHA TESTE 2B: permitiu definir checkin_code na inscrição.';
  exception when insufficient_privilege or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  reset role;
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  -- Servidor emite checkin_code; usuário não pode mais excluir inscrição
  update public.event_participants
  set checkin_code = 'QR-OFICIAL-001'
  where event_id = v_event_pub_id and profile_id = v_voter_1;

  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_voter_1)::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_voter_1::text, true);
  set local role authenticated;

  delete from public.event_participants where event_id = v_event_pub_id and profile_id = v_voter_1;
  reset role;
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  select count(*) into v_count
  from public.event_participants
  where event_id = v_event_pub_id and profile_id = v_voter_1 and checkin_code = 'QR-OFICIAL-001';
  if v_count <> 1 then
    raise exception 'FALHA TESTE 2C: usuário conseguiu excluir inscrição com checkin_code emitido.';
  end if;

  -- ==========================================================================
  -- 3. MARKETPLACE_LISTINGS E POST_COMMENTS (CONTADORES + POST OCULTO/REMOVIDO)
  -- ==========================================================================
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_verified_a)::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_verified_a::text, true);
  set local role authenticated;

  insert into public.marketplace_listings (seller_id, category, title, description, price_cents, location_city, location_state)
  values (v_verified_a, 'Rodas', 'Jogo BBS 17', 'Original', 450000, 'BH', 'MG')
  returning id into v_listing_id;

  begin
    update public.marketplace_listings set is_featured = true where id = v_listing_id;
    raise exception 'FALHA TESTE 3A: vendedor alterou is_featured.';
  exception when insufficient_privilege or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  insert into public.posts (author_id, caption)
  values (v_verified_a, 'Projeto teste')
  returning id into v_post_id;

  insert into public.post_comments (post_id, author_id, content)
  values (v_post_id, v_verified_a, 'Comentário v1')
  returning id into v_comment_id;

  update public.post_comments set content = 'Comentário v2' where id = v_comment_id;

  -- Contador automático deve estar em 1; alteração direta de likes_count deve falhar
  begin
    update public.posts set likes_count = 999 where id = v_post_id;
    raise exception 'FALHA TESTE 3B: autor alterou likes_count diretamente.';
  exception when insufficient_privilege or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  -- Oculta o post; edição de comentário em post oculto deve falhar
  update public.posts set status = 'hidden' where id = v_post_id;
  update public.post_comments set content = 'Tentativa em oculto' where id = v_comment_id;
  reset role;
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  select count(*) into v_count from public.post_comments where id = v_comment_id and content = 'Comentário v2';
  if v_count <> 1 then
    raise exception 'FALHA TESTE 3C: comentário foi alterado com post oculto.';
  end if;

  -- Moderação remove o post (status = 'removed'); trigger bloqueia até edição direta e RLS bloqueia usuário
  update public.posts set status = 'removed' where id = v_post_id;
  begin
    update public.post_comments set content = 'Tentativa servidor em post removido' where id = v_comment_id;
    raise exception 'FALHA TESTE 3C-2: guard_post_comment_changes permitiu editar comentário em post removido.';
  exception when others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_verified_a)::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_verified_a::text, true);
  set local role authenticated;
  update public.post_comments set content = 'Tentativa usuario em post removido' where id = v_comment_id;
  reset role;
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  select count(*) into v_count from public.post_comments where id = v_comment_id and content = 'Comentário v2';
  if v_count <> 1 then
    raise exception 'FALHA TESTE 3C-3: comentário foi alterado com post removido.';
  end if;

  select comments_count into v_count from public.posts where id = v_post_id;
  if v_count <> 1 then
    raise exception 'FALHA TESTE 3D: trigger SECURITY DEFINER comments_count esperado 1, obtido %.', v_count;
  end if;

  -- Moderação remove anúncio -> vendedor não pode reativar
  update public.marketplace_listings set status = 'removed' where id = v_listing_id;
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_verified_a)::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_verified_a::text, true);
  set local role authenticated;
  update public.marketplace_listings set status = 'active' where id = v_listing_id;
  reset role;
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  select count(*) into v_count from public.marketplace_listings where id = v_listing_id and status = 'removed';
  if v_count <> 1 then
    raise exception 'FALHA TESTE 3E: vendedor reativou anúncio removido.';
  end if;

  -- 3F: RPC register_post_share (usada por shareService.ts) + sync_post_shares_count SECURITY DEFINER
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_verified_a)::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_verified_a::text, true);
  set local role authenticated;
  insert into public.posts (author_id, caption)
  values (v_verified_a, 'Post compartilhável')
  returning id into v_post_share_id;
  reset role;
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_voter_1)::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_voter_1::text, true);
  set local role authenticated;
  select shares_count, recorded into v_shares_count, v_recorded
  from public.register_post_share(v_post_share_id, 'link');
  if v_shares_count <> 1 or v_recorded is not true then
    raise exception 'FALHA TESTE 3F-1: register_post_share primeira chamada retornou %, %.', v_shares_count, v_recorded;
  end if;

  select shares_count, recorded into v_shares_count, v_recorded
  from public.register_post_share(v_post_share_id, 'link');
  if v_shares_count <> 1 or v_recorded is not false then
    raise exception 'FALHA TESTE 3F-2: register_post_share repetida não foi idempotente (%, %).', v_shares_count, v_recorded;
  end if;
  reset role;
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  -- ==========================================================================
  -- 4. BC ARENA: JANELA 1X1 (1, 24, 48, 72, 720h + CONFIGURAÇÕES INVÁLIDAS + OVERRIDE)
  -- ==========================================================================
  foreach h in array array[1, 24, 48, 72, 720] loop
    update public.platform_settings
    set value = jsonb_build_object('voting_duration_hours', h)
    where key = 'arena_1x1_config';

    -- 4A: INSERT direto em status = 'voting'
    insert into public.arena_battles (challenger_id, challenger_photo_url, opponent_id, status)
    values (v_verified_a, 'a/1.jpg', v_verified_b, 'voting')
    returning id, voting_starts_at, voting_ends_at into v_battle_id, v_starts, v_ends;

    v_hours := round(extract(epoch from (v_ends - v_starts)) / 3600.0);
    if v_hours <> h then
      raise exception 'FALHA TESTE 4A (%h): janela INSERT voting calculada foi %h.', h, v_hours;
    end if;

    -- 4B: pending -> voting
    insert into public.arena_battles (challenger_id, challenger_photo_url, opponent_id, status)
    values (v_verified_a, 'a/2.jpg', v_verified_b, 'pending')
    returning id into v_battle_2;

    update public.arena_battles
    set status = 'voting'
    where id = v_battle_2
    returning voting_starts_at, voting_ends_at into v_starts, v_ends;

    v_hours := round(extract(epoch from (v_ends - v_starts)) / 3600.0);
    if v_hours <> h then
      raise exception 'FALHA TESTE 4B (%h): janela pending->voting calculada foi %h.', h, v_hours;
    end if;
  end loop;

  -- 4C: Valores inválidos em arena_1x1_config caem com segurança para fallback (48h)
  foreach invalid_cfg in array array[
    '{"voting_duration_hours": 0}',
    '{"voting_duration_hours": -5}',
    '{"voting_duration_hours": 721}',
    '{"voting_duration_hours": "abc"}',
    '{"voting_duration_hours": 999999999999}',
    '{}'
  ] loop
    update public.platform_settings
    set value = invalid_cfg::jsonb
    where key = 'arena_1x1_config';

    insert into public.arena_battles (challenger_id, challenger_photo_url, opponent_id, status)
    values (v_verified_a, 'a/inv.jpg', v_verified_b, 'voting')
    returning voting_starts_at, voting_ends_at into v_starts, v_ends;

    v_hours := round(extract(epoch from (v_ends - v_starts)) / 3600.0);
    if v_hours <> 48 then
      raise exception 'FALHA TESTE 4C (%): fallback esperado 48h, obtido %h.', invalid_cfg, v_hours;
    end if;
  end loop;

  -- 4C-2: Fallback para arena_config.battle_voting_duration_hours quando arena_1x1_config está inválida
  insert into public.platform_settings (key, value)
  values ('arena_config', '{"battle_voting_duration_hours": 12}'::jsonb)
  on conflict (key) do update set value = excluded.value;

  update public.platform_settings set value = '{"voting_duration_hours": "invalido"}'::jsonb where key = 'arena_1x1_config';
  insert into public.arena_battles (challenger_id, challenger_photo_url, opponent_id, status)
  values (v_verified_a, 'a/fb.jpg', v_verified_b, 'voting')
  returning voting_starts_at, voting_ends_at into v_starts, v_ends;
  v_hours := round(extract(epoch from (v_ends - v_starts)) / 3600.0);
  if v_hours <> 12 then
    raise exception 'FALHA TESTE 4C-2: fallback para arena_config esperado 12h, obtido %h.', v_hours;
  end if;

  -- Restaura padrão 48h
  delete from public.platform_settings where key = 'arena_config';
  update public.platform_settings set value = '{"voting_duration_hours": 48}'::jsonb where key = 'arena_1x1_config';

  -- 4D: Caller passando voting_ends_at arbitrário SEM exceção administrativa deve falhar (INSERT e UPDATE)
  begin
    insert into public.arena_battles (challenger_id, challenger_photo_url, opponent_id, status, voting_ends_at)
    values (v_verified_a, 'a/hack.jpg', v_verified_b, 'voting', now() + interval '100 days');
    raise exception 'FALHA TESTE 4D-1: aceitou voting_ends_at arbitrário em INSERT.';
  exception when others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  insert into public.arena_battles (challenger_id, challenger_photo_url, opponent_id, status)
  values (v_verified_a, 'a/pend.jpg', v_verified_b, 'pending')
  returning id into v_battle_2;

  begin
    update public.arena_battles
    set status = 'voting', voting_ends_at = now() + interval '365 days'
    where id = v_battle_2;
    raise exception 'FALHA TESTE 4D-2: aceitou voting_ends_at arbitrário em pending->voting.';
  exception when others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  -- 4E: Exceção administrativa explícita, autorizada (admin) e auditada em audit_logs
  begin
    update public.arena_battles
    set status = 'voting',
        voting_ends_at = now() + interval '12 hours',
        window_override_by = v_verified_a, -- NÃO é admin!
        window_override_reason = 'Tentativa sem privilégio administrativo'
    where id = v_battle_2;
    raise exception 'FALHA TESTE 4E-1: aceitou override por membro não-admin.';
  exception when others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  update public.arena_battles
  set status = 'voting',
      voting_starts_at = now(),
      voting_ends_at = now() + interval '6 hours',
      window_override_by = v_admin_id,
      window_override_reason = 'Final relâmpago oficial autorizada pelo admin'
  where id = v_battle_2;

  select count(*) into v_count
  from public.audit_logs
  where action = 'arena_1x1_window_override'
    and target_id = v_battle_2::text
    and actor_id = v_admin_id;
  if v_count <> 1 then
    raise exception 'FALHA TESTE 4E-2: override administrativo não foi auditado em audit_logs.';
  end if;

  -- ==========================================================================
  -- 5. MÁQUINA DE ESTADOS DA BC ARENA E INTEGRIDADE DA HOMOLOGAÇÃO
  -- ==========================================================================
  -- 5A: Bloqueia retorno indireto voting -> pending -> edit -> voting
  begin
    update public.arena_battles set status = 'pending' where id = v_battle_2;
    raise exception 'FALHA TESTE 5A: permitiu voting -> pending.';
  exception when others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  -- 5B: Bloqueia prorrogação de voting_ends_at após início
  begin
    update public.arena_battles set voting_ends_at = now() + interval '90 hours' where id = v_battle_2;
    raise exception 'FALHA TESTE 5B: permitiu prorrogar voting_ends_at após início.';
  exception when others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  -- 5C: Cancelamento pré-votação (pending -> closed) é terminal e bloqueia flipping de voting_started
  insert into public.arena_battles (challenger_id, challenger_photo_url, opponent_id, status)
  values (v_verified_a, 'a/canc.jpg', v_verified_b, 'pending')
  returning id into v_battle_cancel;

  update public.arena_battles set status = 'closed' where id = v_battle_cancel;

  begin
    update public.arena_battles set voting_started = true where id = v_battle_cancel;
    raise exception 'FALHA TESTE 5C-1: permitiu alterar voting_started mantendo status=closed.';
  exception when others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  begin
    update public.arena_battles set status = 'homologated' where id = v_battle_cancel;
    raise exception 'FALHA TESTE 5C-2: permitiu homologar batalha cancelada pré-votação.';
  exception when others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  begin
    update public.arena_battles set status = 'disputed' where id = v_battle_cancel;
    raise exception 'FALHA TESTE 5C-3: permitiu disputar batalha cancelada pré-votação.';
  exception when others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  -- 5D: Homologação exige consistência de vencedor vs placar (preservando empates)
  begin
    update public.arena_battles
    set status = 'homologated', votes_challenger = 5, votes_opponent = 1, winner_id = null
    where id = v_battle_2;
    raise exception 'FALHA TESTE 5D-1: permitiu homologar vitória 5x1 com winner_id NULL.';
  exception when others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  begin
    update public.arena_battles
    set status = 'homologated', votes_challenger = 5, votes_opponent = 1, winner_id = v_verified_b
    where id = v_battle_2;
    raise exception 'FALHA TESTE 5D-2: permitiu homologar vitória 5x1 com winner_id invertido.';
  exception when others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  -- Empate legítimo (2x2 com winner_id NULL) via voting -> closed -> disputed -> closed -> homologated
  update public.arena_battles set status = 'closed', votes_challenger = 2, votes_opponent = 2 where id = v_battle_2;

  begin
    update public.arena_battles set status = 'voting' where id = v_battle_2;
    raise exception 'FALHA TESTE 5D-3: permitiu closed -> voting.';
  exception when others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  update public.arena_battles set status = 'disputed' where id = v_battle_2;
  update public.arena_battles set status = 'closed' where id = v_battle_2;
  update public.arena_battles set status = 'homologated', winner_id = null where id = v_battle_2;

  -- Fluxo direto voting -> disputed -> homologated com vitória do oponente (1x3 -> opponent_id)
  insert into public.arena_battles (challenger_id, challenger_photo_url, opponent_id, status)
  values (v_verified_a, 'a/disp.jpg', v_verified_b, 'voting')
  returning id into v_battle_legacy_voted;
  update public.arena_battles set status = 'disputed', votes_challenger = 1, votes_opponent = 3 where id = v_battle_legacy_voted;
  update public.arena_battles set status = 'homologated', winner_id = v_verified_b where id = v_battle_legacy_voted;

  -- Batalha homologada é irreversível
  begin
    update public.arena_battles set status = 'disputed' where id = v_battle_2;
    raise exception 'FALHA TESTE 5E: permitiu reverter batalha homologada.';
  exception when others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  -- ==========================================================================
  -- 6. ARENA_VOTES: VERIFICAÇÃO, AUTO-VOTO, ALVO, JANELA E UNICIDADE
  -- ==========================================================================
  insert into public.arena_battles (challenger_id, challenger_photo_url, opponent_id, status)
  values (v_verified_a, 'a/vote1x1.jpg', v_verified_b, 'voting')
  returning id into v_battle_id;

  -- Não verificado bloqueado
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_unverified)::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_unverified::text, true);
  set local role authenticated;
  begin
    insert into public.arena_votes (battle_id, voter_id, voted_for_profile_id)
    values (v_battle_id, v_unverified, v_verified_a);
    raise exception 'FALHA TESTE 6A: usuário não verificado conseguiu votar.';
  exception when insufficient_privilege or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;
  reset role;
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  -- Auto-voto bloqueado
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_verified_a)::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_verified_a::text, true);
  set local role authenticated;
  begin
    insert into public.arena_votes (battle_id, voter_id, voted_for_profile_id)
    values (v_battle_id, v_verified_a, v_verified_a);
    raise exception 'FALHA TESTE 6B: desafiante conseguiu votar na própria batalha.';
  exception when insufficient_privilege or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;
  reset role;
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  -- Voto válido + bloqueio de voto em terceiro + bloqueio de duplicidade
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_voter_1)::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_voter_1::text, true);
  set local role authenticated;

  begin
    insert into public.arena_votes (battle_id, voter_id, voted_for_profile_id)
    values (v_battle_id, v_voter_1, v_voter_2);
    raise exception 'FALHA TESTE 6C: aceitou voto em usuário fora da batalha.';
  exception when insufficient_privilege or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  insert into public.arena_votes (battle_id, voter_id, voted_for_profile_id)
  values (v_battle_id, v_voter_1, v_verified_a);

  begin
    insert into public.arena_votes (battle_id, voter_id, voted_for_profile_id)
    values (v_battle_id, v_voter_1, v_verified_b);
    raise exception 'FALHA TESTE 6D: aceitou voto duplicado do mesmo eleitor na batalha.';
  exception when unique_violation or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;
  reset role;
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  -- Voto em competição com janela aberta vs expirada
  insert into public.arena_battles (competition_id, challenger_id, challenger_photo_url, opponent_id, status)
  values (v_comp_open_id, v_verified_a, 'a/comp1.jpg', v_verified_b, 'voting')
  returning id into v_battle_comp;

  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_voter_1)::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_voter_1::text, true);
  set local role authenticated;
  insert into public.arena_votes (battle_id, voter_id, voted_for_profile_id)
  values (v_battle_comp, v_voter_1, v_verified_b);
  reset role;
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  insert into public.arena_battles (competition_id, challenger_id, challenger_photo_url, opponent_id, status)
  values (v_comp_closed_id, v_verified_a, 'a/comp2.jpg', v_verified_b, 'voting')
  returning id into v_battle_comp;

  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_voter_2)::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_voter_2::text, true);
  set local role authenticated;
  begin
    insert into public.arena_votes (battle_id, voter_id, voted_for_profile_id)
    values (v_battle_comp, v_voter_2, v_verified_a);
    raise exception 'FALHA TESTE 6E: aceitou voto fora do período da competição.';
  exception when insufficient_privilege or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;
  reset role;
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  -- Voto em batalha 1x1 cuja janela já expirou deve ser bloqueado
  insert into public.arena_battles (challenger_id, challenger_photo_url, opponent_id, status)
  values (v_verified_a, 'a/exp1x1.jpg', v_verified_b, 'voting')
  returning id into v_battle_legacy_cancel;

  alter table public.arena_battles disable trigger trg_guard_arena_battle_changes;
  update public.arena_battles
  set voting_starts_at = now() - interval '72 hours',
      voting_ends_at = now() - interval '1 hour'
  where id = v_battle_legacy_cancel;
  alter table public.arena_battles enable trigger trg_guard_arena_battle_changes;

  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_voter_2)::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_voter_2::text, true);
  set local role authenticated;
  begin
    insert into public.arena_votes (battle_id, voter_id, voted_for_profile_id)
    values (v_battle_legacy_cancel, v_voter_2, v_verified_a);
    raise exception 'FALHA TESTE 6E-2: aceitou voto após vencimento da janela 1x1.';
  exception when insufficient_privilege or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  -- Usuário autenticado não pode escrever diretamente em arena_battles nem executar TRUNCATE
  begin
    insert into public.arena_battles (challenger_id, challenger_photo_url, opponent_id, status)
    values (v_verified_a, 'a/authhack.jpg', v_verified_b, 'voting');
    raise exception 'FALHA TESTE 6E-3: authenticated conseguiu inserir diretamente em arena_battles.';
  exception when insufficient_privilege or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  begin
    truncate table public.posts;
    raise exception 'FALHA TESTE 6E-4: authenticated conseguiu executar TRUNCATE em posts.';
  exception when insufficient_privilege or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  -- Ledger de pontuação (arena_points_ledger) é somente leitura para cliente
  begin
    insert into public.arena_points_ledger (profile_id, battle_id, points, reason)
    values (v_voter_2, v_battle_id, 500, 'Fraude direta');
    raise exception 'FALHA TESTE 6E-5: authenticated conseguiu inserir em arena_points_ledger.';
  exception when insufficient_privilege or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;
  reset role;
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  -- 6E-6: Trava de veículo em batalha ativa da BC ARENA resiste a spoof de JWT claim
  perform set_config('request.jwt.claims', json_build_object('role', 'authenticated', 'sub', v_verified_a)::text, true);
  perform set_config('request.jwt.claim.role', 'authenticated', true);
  perform set_config('request.jwt.claim.sub', v_verified_a::text, true);
  set local role authenticated;
  insert into public.vehicles (owner_id, brand, model, year, suspension_type)
  values (v_verified_a, 'VW', 'Gol Quadrado', 1994, 'Rosca')
  returning id into v_vehicle_id;
  reset role;
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  insert into public.arena_battles (challenger_id, challenger_vehicle_id, challenger_photo_url, opponent_id, status)
  values (v_verified_a, v_vehicle_id, 'a/veh.jpg', v_verified_b, 'voting');

  perform set_config('request.jwt.claims', '{"role":"service_role"}'::text, true);
  perform set_config('request.jwt.claim.role', 'service_role', true);
  perform set_config('request.jwt.claim.sub', v_verified_a::text, true);
  set local role authenticated;
  begin
    update public.vehicles set year = 1980 where id = v_vehicle_id;
    raise exception 'FALHA TESTE 6E-6: spoof de JWT permitiu alterar veículo em batalha ativa.';
  exception when insufficient_privilege or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;
  reset role;
  perform set_config('request.jwt.claim.role', '', true);
  perform set_config('request.jwt.claim.sub', '', true);
  perform set_config('request.jwt.claims', '', true);

  -- Homologação final com vencedor legítimo (1x0 -> challenger_id)
  update public.arena_battles
  set status = 'homologated',
      votes_challenger = 1,
      votes_opponent = 0,
      winner_id = v_verified_a
  where id = v_battle_id;

  -- Verifica bloqueio de role anon em escrita e leitura restrita
  set local role anon;
  begin
    insert into public.arena_votes (battle_id, voter_id, voted_for_profile_id)
    values (v_battle_id, v_voter_1, v_verified_a);
    raise exception 'FALHA TESTE 6F: anon conseguiu inserir em arena_votes.';
  exception when insufficient_privilege or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  begin
    perform count(*) from public.audit_logs;
    raise exception 'FALHA TESTE 6G: anon conseguiu ler audit_logs.';
  exception when insufficient_privilege or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;

  begin
    perform count(*) from public.pro_subscriptions;
    raise exception 'FALHA TESTE 6H: anon conseguiu ler pro_subscriptions.';
  exception when insufficient_privilege or others then
    if sqlerrm like 'FALHA TESTE%' then raise; end if;
  end;
  reset role;

  -- ==========================================================================
  -- 7. SIMULAÇÃO DE BACKFILL CONSERVADOR E IDEMPOTÊNCIA EM DADOS LEGADOS
  -- ==========================================================================
  -- Insere linhas simulando legado pré-003 e executa a 1ª passada de backfill
  -- antes do trigger (ordem exata da Migração 003); depois reabilita o trigger
  -- e executa a 2ª passada para comprovar idempotência (0 linhas modificadas).
  alter table public.arena_battles disable trigger trg_guard_arena_battle_changes;
  insert into public.arena_battles (id, challenger_id, challenger_photo_url, opponent_id, status, voting_started, votes_challenger)
  values
    (gen_random_uuid(), v_verified_a, 'a/leg_canc.jpg', v_verified_b, 'closed', false, 0),
    (gen_random_uuid(), v_verified_a, 'a/leg_voted.jpg', v_verified_b, 'closed', false, 3);

  for h in 1..2 loop
    if h = 2 then
      alter table public.arena_battles enable trigger trg_guard_arena_battle_changes;
    end if;

    update public.arena_battles b
    set voting_started = true
    where b.voting_started = false
      and b.status <> 'pending'
      and (
        b.status = 'voting'
        or coalesce(b.votes_challenger, 0) > 0
        or coalesce(b.votes_opponent, 0) > 0
        or b.winner_id is not null
        or (b.voting_starts_at is not null and b.status in ('closed', 'homologated', 'disputed'))
        or exists (select 1 from public.arena_votes v where v.battle_id = b.id)
        or exists (select 1 from public.arena_points_ledger l where l.battle_id = b.id)
      );

    update public.arena_battles
    set closed_at = coalesce(closed_at, voting_ends_at, created_at, now())
    where status in ('closed', 'homologated', 'disputed')
      and closed_at is null;
  end loop;

  select count(*) into v_count
  from public.arena_battles
  where challenger_photo_url = 'a/leg_canc.jpg' and voting_started = false and closed_at is not null;
  if v_count <> 1 then
    raise exception 'FALHA TESTE 7A: backfill marcou cancelada sem evidência como voting_started=true.';
  end if;

  select count(*) into v_count
  from public.arena_battles
  where challenger_photo_url = 'a/leg_voted.jpg' and voting_started = true and closed_at is not null;
  if v_count <> 1 then
    raise exception 'FALHA TESTE 7B: backfill não recuperou voting_started=true com evidência real.';
  end if;

  raise notice 'SUÍTE SQL DE SEGURANÇA CONCLUÍDA COM SUCESSO (TODOS OS CENÁRIOS APROVADOS ANTES DO ROLLBACK).';
end
$$;

rollback;
