-- BAIXA CULTURA BR — Auditoria Executável de Catálogo PostgreSQL (Privilégios, RLS, Policies e Funções)
-- Uso: Executar em banco PostgreSQL descartável ou de homologação após 001 + 002 + 003 (somente leitura + asserções).
-- Não modifica dados nem schema.

-- ============================================================================
-- 1. MATRIZ DE RLS E CONTAGEM DE POLICIES POR TABELA (22/22)
-- ============================================================================
with expected_tables as (
  select unnest(array[
    'profiles',
    'vehicles',
    'posts',
    'post_likes',
    'post_comments',
    'marketplace_listings',
    'arena_competitions',
    'arena_battles',
    'arena_votes',
    'arena_points_ledger',
    'clubs',
    'club_members',
    'events',
    'event_participants',
    'pro_subscriptions',
    'moderation_reports',
    'audit_logs',
    'platform_settings',
    'post_saves',
    'post_shares',
    'follows',
    'vehicle_history'
  ]) as table_name
)
select
  et.table_name,
  c.relrowsecurity as rls_enabled,
  c.relforcerowsecurity as rls_forced,
  count(p.policyname) as policy_count,
  count(*) filter (where p.cmd = 'ALL') as for_all_policies,
  coalesce(string_agg(p.policyname || ' [' || p.cmd || ']', '; ' order by p.policyname), '(sem policies)') as policies
from expected_tables et
left join pg_class c
  on c.relname = et.table_name
  and c.relnamespace = 'public'::regnamespace
  and c.relkind in ('r', 'p')
left join pg_policies p
  on p.schemaname = 'public'
  and p.tablename = et.table_name
group by et.table_name, c.relrowsecurity, c.relforcerowsecurity
order by et.table_name;

-- ============================================================================
-- 2. PRIVILÉGIOS EFETIVOS POR TABELA (PUBLIC, ANON, AUTHENTICATED, SERVICE_ROLE)
-- ============================================================================
select
  c.relname as table_name,
  coalesce(r.rolname, 'PUBLIC') as role_name,
  string_agg(distinct a.privilege_type, ', ' order by a.privilege_type) as table_privileges
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
cross join lateral aclexplode(c.relacl) a
left join pg_roles r on r.oid = a.grantee
where n.nspname = 'public'
  and c.relkind in ('r', 'p')
  and c.relacl is not null
  and (a.grantee = 0 or r.rolname in ('anon', 'authenticated', 'service_role', 'authenticator'))
group by c.relname, coalesce(r.rolname, 'PUBLIC')
order by c.relname, role_name;

-- ============================================================================
-- 3. PRIVILÉGIOS EFETIVOS POR COLUNA (attacl + information_schema.column_privileges)
-- ============================================================================
select
  c.relname as table_name,
  att.attname as column_name,
  coalesce(r.rolname, 'PUBLIC') as role_name,
  string_agg(distinct a.privilege_type, ', ' order by a.privilege_type) as column_privileges
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
join pg_attribute att on att.attrelid = c.oid and att.attnum > 0 and not att.attisdropped
cross join lateral aclexplode(att.attacl) a
left join pg_roles r on r.oid = a.grantee
where n.nspname = 'public'
  and c.relkind in ('r', 'p')
  and att.attacl is not null
  and (a.grantee = 0 or r.rolname in ('anon', 'authenticated', 'service_role', 'authenticator'))
group by c.relname, att.attname, coalesce(r.rolname, 'PUBLIC')
order by c.relname, att.attname, role_name;

-- Consulta complementar padrão SQL (information_schema)
select
  grantee,
  table_name,
  privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and grantee in ('PUBLIC', 'anon', 'authenticated', 'service_role')
order by table_name, grantee, privilege_type;

select
  grantee,
  table_name,
  column_name,
  privilege_type
from information_schema.column_privileges
where table_schema = 'public'
  and grantee in ('PUBLIC', 'anon', 'authenticated')
order by table_name, column_name, grantee, privilege_type;

-- ============================================================================
-- 4. AUDITORIA DE HERANÇA DE ROLES E PRIVILEGIOS EFETIVOS (has_table_privilege / has_column_privilege)
-- ============================================================================
with target_roles as (
  select rolname
  from pg_roles
  where rolname in ('anon', 'authenticated', 'service_role', 'authenticator')
),
target_tables as (
  select c.oid, c.relname
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relkind in ('r', 'p')
)
select
  t.relname as table_name,
  r.rolname,
  has_table_privilege(r.rolname, t.oid, 'SELECT') as can_select,
  has_table_privilege(r.rolname, t.oid, 'INSERT') as can_insert_tbl,
  has_table_privilege(r.rolname, t.oid, 'UPDATE') as can_update_tbl,
  has_table_privilege(r.rolname, t.oid, 'DELETE') as can_delete,
  has_table_privilege(r.rolname, t.oid, 'TRUNCATE') as can_truncate,
  has_table_privilege(r.rolname, t.oid, 'REFERENCES') as can_references,
  has_table_privilege(r.rolname, t.oid, 'TRIGGER') as can_trigger
from target_tables t
cross join target_roles r
order by t.relname, r.rolname;

-- ============================================================================
-- 5. AUDITORIA DE FUNÇÕES EM PUBLIC (SECURITY INVOKER/DEFINER, search_path, EXECUTE)
-- ============================================================================
select
  p.proname as function_name,
  pg_get_function_identity_arguments(p.oid) as args,
  case when p.prosecdef then 'SECURITY DEFINER' else 'SECURITY INVOKER' end as security_mode,
  coalesce(array_to_string(p.proconfig, ', '), '(default)') as proc_config,
  (
    p.proacl is null
    or exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0)
  ) as public_execute,
  case when exists (select 1 from pg_roles where rolname = 'anon')
    then has_function_privilege('anon', p.oid, 'EXECUTE') else null end as anon_execute,
  case when exists (select 1 from pg_roles where rolname = 'authenticated')
    then has_function_privilege('authenticated', p.oid, 'EXECUTE') else null end as auth_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and p.proname in (
    'protect_profile_sensitive_columns',
    'handle_new_user',
    'guard_vehicle_changes',
    'validate_vehicle_history_ownership',
    'protect_and_validate_post',
    'guard_post_comment_changes',
    'guard_moderation_report_insert',
    'guard_post_share_insert',
    'sync_post_likes_count',
    'sync_post_comments_count',
    'sync_post_saves_count',
    'sync_post_shares_count',
    'register_post_share',
    'guard_event_participant_changes',
    'guard_marketplace_listing_changes',
    'guard_arena_battle_changes',
    'audit_arena_battle_window_override',
    'guard_arena_vote_insert'
  )
order by p.proname;

-- ============================================================================
-- 6. ASSERÇÕES AUTOMATIZADAS DE CONFORMIDADE (FALHA SE HOUVER DESVIO)
-- ============================================================================
do $$
declare
  bad_count integer;
  r text;
  tbl text;
  all_tables text[] := array[
    'profiles', 'vehicles', 'posts', 'post_likes', 'post_comments',
    'marketplace_listings', 'arena_competitions', 'arena_battles', 'arena_votes',
    'arena_points_ledger', 'clubs', 'club_members', 'events', 'event_participants',
    'pro_subscriptions', 'moderation_reports', 'audit_logs', 'platform_settings',
    'post_saves', 'post_shares', 'follows', 'vehicle_history'
  ];
begin
  -- 6.1 Todas as 22 tabelas existem e têm RLS habilitado
  select count(*) into bad_count
  from unnest(all_tables) as et(name)
  left join pg_class c on c.relname = et.name and c.relnamespace = 'public'::regnamespace
  where c.oid is null or not c.relrowsecurity;
  if bad_count > 0 then
    raise exception 'FALHA CATALOGO: % tabelas ausentes ou sem RLS.', bad_count;
  end if;

  -- 6.2 Zero policies FOR ALL
  select count(*) into bad_count
  from pg_policies
  where schemaname = 'public' and cmd = 'ALL';
  if bad_count > 0 then
    raise exception 'FALHA CATALOGO: % policies FOR ALL encontradas.', bad_count;
  end if;

  -- 6.3 Zero privilégios para PUBLIC em tabelas ou colunas
  select count(*) into bad_count
  from pg_class c
  where c.relnamespace = 'public'::regnamespace
    and c.relname = any(all_tables)
    and (
      (c.relacl is not null and exists (select 1 from aclexplode(c.relacl) a where a.grantee = 0))
      or exists (
        select 1 from pg_attribute att
        where att.attrelid = c.oid and att.attnum > 0 and not att.attisdropped
          and att.attacl is not null
          and exists (select 1 from aclexplode(att.attacl) aa where aa.grantee = 0)
      )
    );
  if bad_count > 0 then
    raise exception 'FALHA CATALOGO: % tabelas com grant residual para PUBLIC.', bad_count;
  end if;

  -- 6.4 Pro_subscriptions e audit_logs bloqueadas para anon/authenticated
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      foreach tbl in array array['pro_subscriptions', 'audit_logs'] loop
        if has_table_privilege(r, format('public.%I', tbl), 'SELECT')
           or has_table_privilege(r, format('public.%I', tbl), 'INSERT')
           or has_table_privilege(r, format('public.%I', tbl), 'UPDATE')
           or has_table_privilege(r, format('public.%I', tbl), 'DELETE') then
          raise exception 'FALHA CATALOGO: role % tem acesso indevido a public.%', r, tbl;
        end if;
      end loop;
    end if;
  end loop;

  -- 6.5 Colunas sensíveis protegidas contra escrita por authenticated
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    if has_column_privilege('authenticated', 'public.profiles', 'role', 'UPDATE')
       or has_column_privilege('authenticated', 'public.profiles', 'is_verified', 'UPDATE')
       or has_column_privilege('authenticated', 'public.profiles', 'is_pro', 'UPDATE')
       or has_column_privilege('authenticated', 'public.profiles', 'pro_expires_at', 'UPDATE') then
      raise exception 'FALHA CATALOGO: authenticated possui UPDATE em coluna sensível de profiles.';
    end if;

    if has_column_privilege('authenticated', 'public.posts', 'likes_count', 'UPDATE')
       or has_column_privilege('authenticated', 'public.posts', 'comments_count', 'UPDATE')
       or has_column_privilege('authenticated', 'public.posts', 'saves_count', 'UPDATE')
       or has_column_privilege('authenticated', 'public.posts', 'shares_count', 'UPDATE')
       or has_column_privilege('authenticated', 'public.posts', 'is_featured', 'UPDATE') then
      raise exception 'FALHA CATALOGO: authenticated possui UPDATE em contador/destaque de posts.';
    end if;

    if has_column_privilege('authenticated', 'public.event_participants', 'checkin_code', 'INSERT')
       or has_column_privilege('authenticated', 'public.event_participants', 'checked_in_at', 'INSERT')
       or has_column_privilege('authenticated', 'public.event_participants', 'checkin_code', 'UPDATE') then
      raise exception 'FALHA CATALOGO: authenticated possui escrita em check-in de event_participants.';
    end if;

    if has_column_privilege('authenticated', 'public.marketplace_listings', 'is_featured', 'INSERT')
       or has_column_privilege('authenticated', 'public.marketplace_listings', 'is_featured', 'UPDATE') then
      raise exception 'FALHA CATALOGO: authenticated possui escrita em is_featured de marketplace_listings.';
    end if;
  end if;

  -- 6.6 Unicidade de voto (battle_id, voter_id) em arena_votes
  if not exists (
    select 1
    from pg_index i
    join pg_class c on c.oid = i.indrelid
    where c.relnamespace = 'public'::regnamespace
      and c.relname = 'arena_votes'
      and i.indisunique and i.indisvalid and i.indpred is null
      and (
        select array_agg(a.attname::text order by a.attname::text)
        from unnest(i.indkey::int2[]) as k(attnum)
        join pg_attribute a on a.attrelid = c.oid and a.attnum = k.attnum
      ) = array['battle_id', 'voter_id']
  ) then
    raise exception 'FALHA CATALOGO: índice único (battle_id, voter_id) ausente em arena_votes.';
  end if;

  -- 6.7 Funções críticas de guarda devem ser SECURITY INVOKER com search_path=public
  select count(*) into bad_count
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname in (
      'protect_profile_sensitive_columns',
      'guard_event_participant_changes',
      'guard_marketplace_listing_changes',
      'guard_post_comment_changes',
      'guard_arena_battle_changes',
      'audit_arena_battle_window_override',
      'guard_arena_vote_insert',
      'guard_vehicle_changes',
      'validate_vehicle_history_ownership',
      'protect_and_validate_post',
      'guard_moderation_report_insert',
      'guard_post_share_insert',
      'register_post_share'
    )
    and (p.prosecdef = true or not ('search_path=public' = any(coalesce(p.proconfig, '{}'))));
  if bad_count > 0 then
    raise exception 'FALHA CATALOGO: % funções de guarda não estão como SECURITY INVOKER + search_path=public.', bad_count;
  end if;

  raise notice 'AUDITORIA DE CATÁLOGO CONCLUÍDA COM SUCESSO (22/22 TABELAS E FUNÇÕES CONFORMES).';
end
$$;
