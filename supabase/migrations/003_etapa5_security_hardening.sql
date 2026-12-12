-- BAIXA CULTURA BR — Migração 003 (Endurecimento de Segurança RLS, Triggers e Privilégios)
-- Revisão pré-aplicação da Etapa 5.2.1 sobre 001_initial_schema.sql e 002_etapa5_comunidade_garagem.sql
-- Características:
--   - Incremental, idempotente e estritamente não destrutiva (sem DROP TABLE, TRUNCATE ou DELETE).
--   - Corrige SECURITY DEFINER + current_user em protect_profile_sensitive_columns() usando SECURITY INVOKER
--     com verificação combinada de current_user e claims JWT confiáveis do Supabase.
--   - Protege event_participants contra auto check-in, adulteração e exclusão após emissão de checkin_code.
--   - Protege marketplace_listings contra auto-destaque (is_featured) e reativação de anúncios removidos.
--   - Endurece post_comments no banco para bloquear UPDATE direto quando o post não estiver 'active'.
--   - Endurece arena_battles e arena_votes com marcador permanente voting_started (transição false -> true
--     exclusiva de pending -> voting), bloqueio permanente de batalhas canceladas pré-votação
--     (inclusive em updates mantendo status = 'closed'), máquina de estados blindada contra
--     reabertura indireta, cálculo estrito da janela 1x1 pelo banco conforme arena_1x1_config
--     (exceções apenas explícitas, autorizadas a admin/super_admin e auditadas em audit_logs),
--     consistência de resultado na homologação (preservando empates legítimos) e verificação de unicidade de voto.
--   - Limpa e recria integralmente todas as policies e revoga privilégios de tabela e coluna
--     indevidos ou herdados (SELECT/INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER) em todas as
--     22 tabelas públicas, preservando integralmente service_role.

-- ============================================================================
-- 0. SANEAMENTO INICIAL DE RLS, PRIVILÉGIOS (TABELA E COLUNA) E POLICIES (22/22)
-- ============================================================================

do $$
declare
  tbl text;
  col record;
  pol record;
  all_tables text[] := array[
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
  ];
begin
  foreach tbl in array all_tables loop
    execute format('alter table public.%I enable row level security', tbl);
    execute format('revoke all privileges on table public.%I from authenticated, anon, public', tbl);

    -- Limpeza explícita de eventuais resíduos de ACL por coluna (attacl)
    for col in
      select a.attname
      from pg_attribute a
      where a.attrelid = format('public.%I', tbl)::regclass
        and a.attnum > 0
        and not a.attisdropped
        and a.attacl is not null
    loop
      execute format(
        'revoke all (%I) on table public.%I from authenticated, anon, public',
        col.attname,
        tbl
      );
    end loop;

    for pol in
      select policyname
      from pg_policies
      where schemaname = 'public'
        and tablename = tbl
    loop
      execute format('drop policy if exists %I on public.%I', pol.policyname, tbl);
    end loop;
  end loop;
end
$$;

-- ============================================================================
-- 1. PUBLIC.PROFILES — PROTEÇÃO DE COLUNAS PRIVILEGIADAS (SECURITY INVOKER)
-- ============================================================================

alter table public.profiles enable row level security;

create or replace function public.protect_profile_sensitive_columns()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  jwt_role text;
  is_server_context boolean;
begin
  jwt_role := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    case
      when left(trim(coalesce(current_setting('request.jwt.claims', true), '')), 1) = '{'
      then nullif(trim(current_setting('request.jwt.claims', true)), '')::jsonb ->> 'role'
      else null
    end,
    ''
  );

  is_server_context :=
    current_user not in ('authenticated', 'anon')
    and jwt_role not in ('authenticated', 'anon')
    and (
      jwt_role = 'service_role'
      or current_user in ('postgres', 'supabase_admin', 'service_role')
    );

  if tg_op = 'INSERT' then
    if not is_server_context then
      if new.role is distinct from 'member'
         or new.is_verified is distinct from false
         or new.is_pro is distinct from false
         or new.pro_expires_at is not null then
        raise exception 'Definição de privilégios, verificação ou assinatura PRO permitida apenas via servidor.';
      end if;
    end if;
    new.updated_at := now();
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if not is_server_context then
      if new.id is distinct from old.id
         or new.role is distinct from old.role
         or new.is_verified is distinct from old.is_verified
         or new.is_pro is distinct from old.is_pro
         or new.pro_expires_at is distinct from old.pro_expires_at then
        raise exception 'Alteração de privilégios, verificação ou assinatura PRO permitida apenas via servidor.';
      end if;
    end if;
    new.updated_at := now();
    return new;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_protect_profile_sensitive_columns on public.profiles;
create trigger trg_protect_profile_sensitive_columns
  before insert or update on public.profiles
  for each row
  execute function public.protect_profile_sensitive_columns();

revoke all on function public.protect_profile_sensitive_columns() from public, anon, authenticated;
revoke all on function public.handle_new_user() from public, anon, authenticated;

revoke all on public.profiles from authenticated, anon, public;
grant select on public.profiles to anon, authenticated;
grant insert (id, username, full_name, bio, city, state, avatar_url)
  on public.profiles to authenticated;
grant update (id, username, full_name, bio, city, state, avatar_url)
  on public.profiles to authenticated;

do $$
declare
  pol record;
begin
  for pol in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'profiles'
  loop
    execute format('drop policy if exists %I on public.profiles', pol.policyname);
  end loop;
end
$$;

create policy "Perfis visíveis publicamente"
  on public.profiles for select
  to anon, authenticated
  using (true);

create policy "Usuário cria próprio perfil básico"
  on public.profiles for insert
  to authenticated
  with check (
    auth.uid() = id
    and role = 'member'
    and is_verified = false
    and is_pro = false
    and pro_expires_at is null
  );

create policy "Usuário atualiza dados públicos do próprio perfil"
  on public.profiles for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- ============================================================================
-- 2. PUBLIC.EVENT_PARTICIPANTS — BLOQUEIO DE AUTO CHECK-IN E ADULTERAÇÃO
-- ============================================================================

alter table public.event_participants enable row level security;

revoke all on public.event_participants from authenticated, anon, public;
grant select, delete on public.event_participants to authenticated;
grant insert (event_id, profile_id) on public.event_participants to authenticated;

do $$
declare
  pol record;
begin
  for pol in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'event_participants'
  loop
    execute format('drop policy if exists %I on public.event_participants', pol.policyname);
  end loop;
end
$$;

create policy "Participante e organizador visualizam inscrições"
  on public.event_participants for select
  to authenticated
  using (
    auth.uid() = profile_id
    or exists (
      select 1 from public.events e
      where e.id = event_id
        and e.organizer_id = auth.uid()
    )
  );

create policy "Participante inscreve-se em evento publicado"
  on public.event_participants for insert
  to authenticated
  with check (
    auth.uid() = profile_id
    and checked_in_at is null
    and checkin_code is null
    and exists (
      select 1 from public.events e
      where e.id = event_id
        and e.status = 'published'
    )
  );

create policy "Participante cancela inscrição sem check-in"
  on public.event_participants for delete
  to authenticated
  using (
    auth.uid() = profile_id
    and checked_in_at is null
    and checkin_code is null
  );

create or replace function public.guard_event_participant_changes()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  jwt_role text;
  is_server_context boolean;
begin
  jwt_role := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    case
      when left(trim(coalesce(current_setting('request.jwt.claims', true), '')), 1) = '{'
      then nullif(trim(current_setting('request.jwt.claims', true)), '')::jsonb ->> 'role'
      else null
    end,
    ''
  );

  is_server_context :=
    current_user not in ('authenticated', 'anon')
    and jwt_role not in ('authenticated', 'anon')
    and (
      jwt_role = 'service_role'
      or current_user in ('postgres', 'supabase_admin', 'service_role')
    );

  if not is_server_context then
    if tg_op = 'INSERT' then
      if new.checked_in_at is not null or new.checkin_code is not null then
        raise exception 'Check-in e código de participação só podem ser emitidos pelo sistema autorizado.';
      end if;

      if not exists (
        select 1 from public.events e
        where e.id = new.event_id
          and e.status = 'published'
      ) then
        raise exception 'Inscrição permitida apenas em eventos publicados.';
      end if;
    elsif tg_op = 'UPDATE' then
      if new.checked_in_at is distinct from old.checked_in_at
         or new.checkin_code is distinct from old.checkin_code
         or new.event_id is distinct from old.event_id
         or new.profile_id is distinct from old.profile_id then
        raise exception 'Check-in e chaves da inscrição só podem ser alterados por operação administrativa autorizada.';
      end if;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_event_participant_changes on public.event_participants;
create trigger trg_guard_event_participant_changes
  before insert or update on public.event_participants
  for each row
  execute function public.guard_event_participant_changes();

revoke all on function public.guard_event_participant_changes() from public, anon, authenticated;

create index if not exists idx_event_participants_profile_created
  on public.event_participants (profile_id, created_at desc);

-- ============================================================================
-- 3. PUBLIC.MARKETPLACE_LISTINGS — PROTEÇÃO DE SELLER_ID, DESTAQUE E MODERAÇÃO
-- ============================================================================

alter table public.marketplace_listings enable row level security;

revoke all on public.marketplace_listings from authenticated, anon, public;
grant select on public.marketplace_listings to anon, authenticated;
grant insert (
  seller_id, category, title, description, price_cents,
  location_city, location_state, photos, condition
) on public.marketplace_listings to authenticated;
grant update (
  category, title, description, price_cents,
  location_city, location_state, photos, condition, status
) on public.marketplace_listings to authenticated;
grant delete on public.marketplace_listings to authenticated;

do $$
declare
  pol record;
begin
  for pol in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'marketplace_listings'
  loop
    execute format('drop policy if exists %I on public.marketplace_listings', pol.policyname);
  end loop;
end
$$;

create policy "Anúncios ativos são visíveis ao público"
  on public.marketplace_listings for select
  to anon, authenticated
  using (status = 'active');

create policy "Vendedor visualiza próprios anúncios"
  on public.marketplace_listings for select
  to authenticated
  using (auth.uid() = seller_id);

create policy "Vendedor cria próprio anúncio"
  on public.marketplace_listings for insert
  to authenticated
  with check (
    auth.uid() = seller_id
    and is_featured = false
    and status = 'active'
  );

create policy "Vendedor atualiza próprio anúncio não removido"
  on public.marketplace_listings for update
  to authenticated
  using (
    auth.uid() = seller_id
    and status <> 'removed'
  )
  with check (
    auth.uid() = seller_id
    and status in ('active', 'paused', 'sold')
  );

create policy "Vendedor exclui próprio anúncio não removido"
  on public.marketplace_listings for delete
  to authenticated
  using (
    auth.uid() = seller_id
    and status <> 'removed'
  );

create or replace function public.guard_marketplace_listing_changes()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  jwt_role text;
  is_server_context boolean;
begin
  jwt_role := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    case
      when left(trim(coalesce(current_setting('request.jwt.claims', true), '')), 1) = '{'
      then nullif(trim(current_setting('request.jwt.claims', true)), '')::jsonb ->> 'role'
      else null
    end,
    ''
  );

  is_server_context :=
    current_user not in ('authenticated', 'anon')
    and jwt_role not in ('authenticated', 'anon')
    and (
      jwt_role = 'service_role'
      or current_user in ('postgres', 'supabase_admin', 'service_role')
    );

  if not is_server_context then
    if tg_op = 'INSERT' then
      if new.is_featured is distinct from false or new.status is distinct from 'active' then
        raise exception 'Destaque oficial e status administrativo do anúncio são definidos apenas pelo sistema.';
      end if;
    elsif tg_op = 'UPDATE' then
      if new.id is distinct from old.id
         or new.seller_id is distinct from old.seller_id
         or new.is_featured is distinct from old.is_featured
         or new.created_at is distinct from old.created_at then
        raise exception 'Alteração de vendedor, destaque ou identificador do anúncio permitida apenas via servidor.';
      end if;

      if old.status = 'removed' and new.status is distinct from old.status then
        raise exception 'Anúncio removido pela moderação não pode ser reativado pelo vendedor.';
      end if;

      if new.status not in ('active', 'paused', 'sold') then
        raise exception 'Status administrativo do anúncio permitido apenas via servidor.';
      end if;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_marketplace_listing_changes on public.marketplace_listings;
create trigger trg_guard_marketplace_listing_changes
  before insert or update on public.marketplace_listings
  for each row
  execute function public.guard_marketplace_listing_changes();

revoke all on function public.guard_marketplace_listing_changes() from public, anon, authenticated;

create index if not exists idx_marketplace_listings_status_created
  on public.marketplace_listings (status, created_at desc);

-- ============================================================================
-- 4. PUBLIC.POST_COMMENTS — BLOQUEIO DE EDIÇÃO EM POST REMOVIDO OU OCULTO
-- ============================================================================

alter table public.post_comments enable row level security;

revoke all on public.post_comments from authenticated, anon, public;
grant select on public.post_comments to anon, authenticated;
grant insert (post_id, author_id, content) on public.post_comments to authenticated;
grant update (content) on public.post_comments to authenticated;
grant delete on public.post_comments to authenticated;

create or replace function public.guard_post_comment_changes()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if char_length(trim(coalesce(new.content, ''))) not between 1 and 1000 then
    raise exception 'O comentário deve ter entre 1 e 1000 caracteres.';
  end if;

  if not exists (
    select 1 from public.posts p
    where p.id = new.post_id
      and p.status = 'active'
  ) then
    raise exception 'Não é possível publicar ou editar comentário em uma publicação indisponível.';
  end if;

  if tg_op = 'INSERT' then
    new.updated_at := now();
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.post_id is distinct from old.post_id or new.author_id is distinct from old.author_id then
      raise exception 'Não é permitido mover um comentário para outra publicação ou outro autor.';
    end if;
    new.updated_at := now();
    return new;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_post_comment_changes on public.post_comments;
create trigger trg_guard_post_comment_changes
  before insert or update on public.post_comments
  for each row
  execute function public.guard_post_comment_changes();

revoke all on function public.guard_post_comment_changes() from public, anon, authenticated;

do $$
declare
  pol record;
begin
  for pol in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'post_comments'
  loop
    execute format('drop policy if exists %I on public.post_comments', pol.policyname);
  end loop;
end
$$;

create policy "Comentários de posts visíveis"
  on public.post_comments for select
  to anon, authenticated
  using (
    exists (
      select 1 from public.posts p
      where p.id = post_id
        and (p.status = 'active' or (p.author_id = auth.uid() and p.status = 'hidden'))
    )
  );

create policy "Usuário comenta publicação ativa"
  on public.post_comments for insert
  to authenticated
  with check (
    auth.uid() = author_id
    and exists (
      select 1 from public.posts p
      where p.id = post_id
        and p.status = 'active'
    )
  );

create policy "Autor edita próprio comentário"
  on public.post_comments for update
  to authenticated
  using (
    auth.uid() = author_id
    and exists (
      select 1 from public.posts p
      where p.id = post_id
        and p.status = 'active'
    )
  )
  with check (
    auth.uid() = author_id
    and exists (
      select 1 from public.posts p
      where p.id = post_id
        and p.status = 'active'
    )
  );

create policy "Autor do comentário ou do post exclui comentário"
  on public.post_comments for delete
  to authenticated
  using (
    auth.uid() = author_id
    or exists (
      select 1 from public.posts p
      where p.id = post_id
        and p.author_id = auth.uid()
    )
  );

-- ============================================================================
-- 5. PUBLIC.ARENA_BATTLES & PLATFORM_SETTINGS — JANELA 1X1 E MÁQUINA DE ESTADOS
-- ============================================================================

alter table public.platform_settings enable row level security;

revoke all on public.platform_settings from authenticated, anon, public;
grant select on public.platform_settings to anon, authenticated;

insert into public.platform_settings (key, value)
values ('arena_1x1_config', '{"voting_duration_hours": 48}'::jsonb)
on conflict (key) do nothing;

do $$
declare
  pol record;
begin
  for pol in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'platform_settings'
  loop
    execute format('drop policy if exists %I on public.platform_settings', pol.policyname);
  end loop;
end
$$;

create policy "Configurações públicas de regras visíveis"
  on public.platform_settings for select
  to anon, authenticated
  using (key = 'arena_config');

create policy "Configurações públicas de batalha 1x1 visíveis"
  on public.platform_settings for select
  to anon, authenticated
  using (key = 'arena_1x1_config');

alter table public.arena_competitions enable row level security;
revoke all on public.arena_competitions from authenticated, anon, public;
grant select on public.arena_competitions to anon, authenticated;

do $$
declare
  pol record;
begin
  for pol in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'arena_competitions'
  loop
    execute format('drop policy if exists %I on public.arena_competitions', pol.policyname);
  end loop;
end
$$;

create policy "Competições visíveis"
  on public.arena_competitions for select
  to anon, authenticated
  using (true);

alter table public.arena_battles
  add column if not exists voting_started boolean not null default false,
  add column if not exists voting_starts_at timestamptz,
  add column if not exists voting_ends_at timestamptz,
  add column if not exists closed_at timestamptz,
  add column if not exists window_override_reason text,
  add column if not exists window_override_by uuid references public.profiles(id);

-- Backfill conservador, baseado em evidências reais e estritamente idempotente:
-- Não presume que todo 'closed' iniciou votação e nunca usa closed_at como evidência de votação iniciada.
do $$
declare
  v_duration_hours integer;
begin
  select coalesce(
    (
      select (s.value ->> 'voting_duration_hours')::integer
      from public.platform_settings s
      where s.key = 'arena_1x1_config'
        and jsonb_typeof(s.value) = 'object'
        and (s.value ->> 'voting_duration_hours') ~ '^[0-9]{1,3}$'
        and (s.value ->> 'voting_duration_hours')::integer between 1 and 720
    ),
    (
      select (s.value ->> 'battle_voting_duration_hours')::integer
      from public.platform_settings s
      where s.key = 'arena_config'
        and jsonb_typeof(s.value) = 'object'
        and (s.value ->> 'battle_voting_duration_hours') ~ '^[0-9]{1,3}$'
        and (s.value ->> 'battle_voting_duration_hours')::integer between 1 and 720
    ),
    48
  ) into v_duration_hours;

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
      or exists (
        select 1 from public.arena_votes v where v.battle_id = b.id
      )
      or exists (
        select 1 from public.arena_points_ledger l where l.battle_id = b.id
      )
    );

  update public.arena_battles
  set
    voting_starts_at = coalesce(voting_starts_at, created_at, now()),
    voting_ends_at = coalesce(
      voting_ends_at,
      coalesce(voting_starts_at, created_at, now()) + make_interval(hours => v_duration_hours)
    )
  where competition_id is null
    and status = 'voting'
    and (voting_starts_at is null or voting_ends_at is null);

  update public.arena_battles
  set closed_at = coalesce(closed_at, voting_ends_at, created_at, now())
  where status in ('closed', 'homologated', 'disputed')
    and closed_at is null;
end
$$;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_arena_battles_voting_window_order'
      and conrelid = 'public.arena_battles'::regclass
  ) then
    alter table public.arena_battles
      add constraint chk_arena_battles_voting_window_order
      check (
        voting_starts_at is null
        or voting_ends_at is null
        or voting_ends_at > voting_starts_at
      ) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_arena_battles_standalone_voting_bounds'
      and conrelid = 'public.arena_battles'::regclass
  ) then
    alter table public.arena_battles
      add constraint chk_arena_battles_standalone_voting_bounds
      check (
        not (
          competition_id is null
          and status = 'voting'
          and (
            voting_started = false
            or voting_starts_at is null
            or voting_ends_at is null
            or closed_at is not null
          )
        )
      ) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_arena_battles_started_not_pending'
      and conrelid = 'public.arena_battles'::regclass
  ) then
    alter table public.arena_battles
      add constraint chk_arena_battles_started_not_pending
      check (not (voting_started = true and status = 'pending')) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_arena_battles_voting_requires_started'
      and conrelid = 'public.arena_battles'::regclass
  ) then
    alter table public.arena_battles
      add constraint chk_arena_battles_voting_requires_started
      check (not (status = 'voting' and voting_started = false)) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_arena_battles_homologated_winner_consistency'
      and conrelid = 'public.arena_battles'::regclass
  ) then
    alter table public.arena_battles
      add constraint chk_arena_battles_homologated_winner_consistency
      check (
        status <> 'homologated'
        or (
          (votes_challenger > votes_opponent and winner_id = challenger_id)
          or (votes_opponent > votes_challenger and winner_id = opponent_id)
          or (votes_challenger = votes_opponent and winner_id is null)
        )
      ) not valid;
  end if;
end
$$;

alter table public.arena_battles enable row level security;

revoke all on public.arena_battles from authenticated, anon, public;
grant select on public.arena_battles to anon, authenticated;

do $$
declare
  pol record;
begin
  for pol in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'arena_battles'
  loop
    execute format('drop policy if exists %I on public.arena_battles', pol.policyname);
  end loop;
end
$$;

create policy "Batalhas visíveis"
  on public.arena_battles for select
  to anon, authenticated
  using (true);

create or replace function public.guard_arena_battle_changes()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  jwt_role text;
  is_server_context boolean;
  v_duration_hours integer;
  v_override_actor_role text;
  v_has_custom_window boolean;
  v_has_override_fields boolean;
begin
  jwt_role := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    case
      when left(trim(coalesce(current_setting('request.jwt.claims', true), '')), 1) = '{'
      then nullif(trim(current_setting('request.jwt.claims', true)), '')::jsonb ->> 'role'
      else null
    end,
    ''
  );

  is_server_context :=
    current_user not in ('authenticated', 'anon')
    and jwt_role not in ('authenticated', 'anon')
    and (
      jwt_role = 'service_role'
      or current_user in ('postgres', 'supabase_admin', 'service_role')
    );

  if not is_server_context then
    raise exception 'Abertura, alteração e encerramento de batalhas da BC ARENA são permitidos apenas ao servidor autorizado.';
  end if;

  if new.challenger_id = new.opponent_id then
    raise exception 'Desafiante e oponente da batalha devem ser usuários distintos.';
  end if;

  if coalesce(new.votes_challenger, 0) < 0 or coalesce(new.votes_opponent, 0) < 0 then
    raise exception 'Contadores de votos da batalha não podem ser negativos.';
  end if;

  if new.winner_id is not null
     and new.winner_id <> new.challenger_id
     and new.winner_id <> new.opponent_id then
    raise exception 'O vencedor da batalha deve ser o desafiante ou o oponente.';
  end if;

  select coalesce(
    (
      select (s.value ->> 'voting_duration_hours')::integer
      from public.platform_settings s
      where s.key = 'arena_1x1_config'
        and jsonb_typeof(s.value) = 'object'
        and (s.value ->> 'voting_duration_hours') ~ '^[0-9]{1,3}$'
        and (s.value ->> 'voting_duration_hours')::integer between 1 and 720
    ),
    (
      select (s.value ->> 'battle_voting_duration_hours')::integer
      from public.platform_settings s
      where s.key = 'arena_config'
        and jsonb_typeof(s.value) = 'object'
        and (s.value ->> 'battle_voting_duration_hours') ~ '^[0-9]{1,3}$'
        and (s.value ->> 'battle_voting_duration_hours')::integer between 1 and 720
    ),
    48
  ) into v_duration_hours;

  if tg_op = 'INSERT' then
    if new.status = 'pending' then
      if new.voting_started = true
         or new.closed_at is not null
         or new.winner_id is not null
         or coalesce(new.votes_challenger, 0) <> 0
         or coalesce(new.votes_opponent, 0) <> 0 then
        raise exception 'Batalha pendente não pode nascer marcada como iniciada, encerrada, com votos ou com vencedor.';
      end if;

      if new.competition_id is null then
        if new.voting_starts_at is not null
           or new.voting_ends_at is not null
           or new.window_override_reason is not null
           or new.window_override_by is not null then
          raise exception 'Batalha 1x1 pendente não pode definir janela de votação ou exceção antecipadamente.';
        end if;
      else
        if not exists (select 1 from public.arena_competitions c where c.id = new.competition_id) then
          raise exception 'Competição oficial vinculada não encontrada.';
        end if;
        if new.voting_starts_at is not null
           and new.voting_ends_at is not null
           and new.voting_ends_at <= new.voting_starts_at then
          raise exception 'O encerramento da votação da batalha deve ser posterior à abertura.';
        end if;
      end if;

    elsif new.status = 'voting' then
      if new.closed_at is not null or new.winner_id is not null then
        raise exception 'Batalha aberta para votação não pode iniciar já encerrada ou com vencedor.';
      end if;
      new.voting_started := true;

      if new.competition_id is null then
        v_has_custom_window := (new.voting_starts_at is not null or new.voting_ends_at is not null);
        v_has_override_fields := (
          nullif(trim(coalesce(new.window_override_reason, '')), '') is not null
          or new.window_override_by is not null
        );

        if not v_has_custom_window and not v_has_override_fields then
          new.voting_starts_at := now();
          new.voting_ends_at := new.voting_starts_at + make_interval(hours => v_duration_hours);
          new.window_override_reason := null;
          new.window_override_by := null;
        else
          if new.window_override_by is null
             or char_length(trim(coalesce(new.window_override_reason, ''))) not between 10 and 300 then
            raise exception 'A janela de votação 1x1 é calculada pelo banco conforme arena_1x1_config; datas arbitrárias exigem exceção administrativa explícita, autorizada e justificativa (10-300 caracteres).';
          end if;

          select p.role into v_override_actor_role
          from public.profiles p
          where p.id = new.window_override_by;

          if v_override_actor_role not in ('admin', 'super_admin') or v_override_actor_role is null then
            raise exception 'Exceção de janela 1x1 autorizada exclusivamente para administradores (admin ou super_admin).';
          end if;

          new.voting_starts_at := coalesce(new.voting_starts_at, now());
          if new.voting_starts_at < now() - interval '5 minutes' then
            raise exception 'Abertura administrativa da janela 1x1 não pode ser retroativa.';
          end if;

          if new.voting_ends_at is null
             or new.voting_ends_at <= new.voting_starts_at
             or new.voting_ends_at > new.voting_starts_at + interval '720 hours' then
            raise exception 'Exceção administrativa de janela 1x1 exige encerramento posterior à abertura e limitado a 720 horas.';
          end if;

          new.window_override_reason := trim(new.window_override_reason);
        end if;
      else
        if not exists (select 1 from public.arena_competitions c where c.id = new.competition_id) then
          raise exception 'Competição oficial vinculada não encontrada.';
        end if;
        if new.voting_starts_at is not null
           and new.voting_ends_at is not null
           and new.voting_ends_at <= new.voting_starts_at then
          raise exception 'O encerramento da votação da batalha deve ser posterior à abertura.';
        end if;
      end if;

    elsif new.status = 'closed' then
      if new.voting_started = true then
        raise exception 'Batalha criada diretamente como encerrada não pode receber voting_started = true.';
      end if;
      if new.winner_id is not null
         or coalesce(new.votes_challenger, 0) <> 0
         or coalesce(new.votes_opponent, 0) <> 0 then
        raise exception 'Batalha cancelada antes da votação não pode definir votos ou vencedor.';
      end if;
      if new.voting_starts_at is not null
         or new.voting_ends_at is not null
         or new.window_override_reason is not null
         or new.window_override_by is not null then
        raise exception 'Batalha cancelada antes da votação não pode registrar janela de votação.';
      end if;
      new.voting_started := false;
      new.closed_at := coalesce(new.closed_at, now());

    elsif new.status in ('homologated', 'disputed') then
      raise exception 'Batalha da BC ARENA não pode ser criada diretamente em status disputed ou homologated.';
    end if;

    return new;
  end if;

  if tg_op = 'UPDATE' then
    -- Imutabilidade de identidade da batalha, vínculo com competição e criação
    if new.id is distinct from old.id
       or new.challenger_id is distinct from old.challenger_id
       or new.opponent_id is distinct from old.opponent_id
       or new.competition_id is distinct from old.competition_id
       or new.created_at is distinct from old.created_at then
      raise exception 'Identificadores, participantes, competição vinculada ou data de criação da batalha não podem ser alterados.';
    end if;

    -- Marcador persistente voting_started é irreversível e só passa false -> true em pending -> voting
    if old.voting_started = true and new.voting_started is distinct from true then
      raise exception 'O marcador de votação iniciada é permanente e não pode ser revertido.';
    end if;

    if old.voting_started = false
       and new.voting_started = true
       and not (old.status = 'pending' and new.status = 'voting') then
      raise exception 'O marcador voting_started só pode passar para true na abertura legítima da votação (pending -> voting).';
    end if;

    -- Homologação é estado terminal e irreversível
    if old.status = 'homologated' then
      if new.status is distinct from old.status then
        raise exception 'Batalha homologada é definitiva e não pode ter seu status revertido.';
      end if;
      if new.winner_id is distinct from old.winner_id
         or new.votes_challenger is distinct from old.votes_challenger
         or new.votes_opponent is distinct from old.votes_opponent
         or new.voting_starts_at is distinct from old.voting_starts_at
         or new.voting_ends_at is distinct from old.voting_ends_at
         or new.closed_at is distinct from old.closed_at
         or new.voting_started is distinct from old.voting_started
         or new.window_override_reason is distinct from old.window_override_reason
         or new.window_override_by is distinct from old.window_override_by then
        raise exception 'Resultado e metadados de batalha homologada são imutáveis.';
      end if;
      return new;
    end if;

    -- closed_at jamais pode ser removido ou adulterado após definido
    if old.closed_at is not null
       and (new.closed_at is null or new.closed_at is distinct from old.closed_at) then
      raise exception 'A data de encerramento de uma batalha fechada não pode ser removida ou adulterada.';
    end if;

    -- Uma vez iniciada a votação (ou saída de pending), janela e retorno para pending ficam bloqueados
    if old.voting_started = true or old.status in ('voting', 'closed', 'disputed') then
      if new.status = 'pending' then
        raise exception 'Batalha que já iniciou votação ou foi encerrada não pode retornar para pending.';
      end if;
      if new.voting_starts_at is distinct from old.voting_starts_at then
        raise exception 'A data de abertura da votação não pode ser alterada após o início.';
      end if;
      if new.voting_ends_at is distinct from old.voting_ends_at then
        raise exception 'A janela de encerramento da votação não pode ser alterada ou prorrogada após o início.';
      end if;
      if new.window_override_reason is distinct from old.window_override_reason
         or new.window_override_by is distinct from old.window_override_by then
        raise exception 'Os metadados de exceção administrativa da janela não podem ser alterados após o início.';
      end if;
    end if;

    -- Batalha encerrada sem votação iniciada (cancelamento pré-votação ou legado sem evidência) é terminal e sem resultado
    if old.status = 'closed' and old.voting_started = false then
      if new.status is distinct from 'closed' then
        raise exception 'Batalha encerrada antes da votação não pode ser reaberta, disputada ou homologada.';
      end if;
      if new.voting_started is distinct from false then
        raise exception 'Batalha encerrada antes da votação deve manter voting_started = false permanentemente.';
      end if;
      if new.winner_id is distinct from old.winner_id
         or new.votes_challenger is distinct from old.votes_challenger
         or new.votes_opponent is distinct from old.votes_opponent then
        raise exception 'Batalha cancelada antes da votação não pode receber resultado ou vencedor.';
      end if;
      new.closed_at := coalesce(old.closed_at, new.closed_at, now());
      return new;
    end if;

    -- Matriz explícita de transições de status
    if new.status is distinct from old.status then
      if old.status = 'pending' then
        if new.status = 'voting' then
          if old.voting_started = true or old.closed_at is not null or new.closed_at is not null then
            raise exception 'Batalha já iniciada ou encerrada não pode ser reaberta para votação.';
          end if;
          if new.winner_id is not null then
            raise exception 'Batalha em abertura de votação não pode iniciar já com vencedor definido.';
          end if;
          new.voting_started := true;

          if new.competition_id is null then
            v_has_custom_window := (new.voting_starts_at is not null or new.voting_ends_at is not null);
            v_has_override_fields := (
              nullif(trim(coalesce(new.window_override_reason, '')), '') is not null
              or new.window_override_by is not null
            );

            if not v_has_custom_window and not v_has_override_fields then
              new.voting_starts_at := now();
              new.voting_ends_at := new.voting_starts_at + make_interval(hours => v_duration_hours);
              new.window_override_reason := null;
              new.window_override_by := null;
            else
              if new.window_override_by is null
                 or char_length(trim(coalesce(new.window_override_reason, ''))) not between 10 and 300 then
                raise exception 'A janela de votação 1x1 é calculada pelo banco conforme arena_1x1_config; datas arbitrárias exigem exceção administrativa explícita, autorizada e justificativa (10-300 caracteres).';
              end if;

              select p.role into v_override_actor_role
              from public.profiles p
              where p.id = new.window_override_by;

              if v_override_actor_role not in ('admin', 'super_admin') or v_override_actor_role is null then
                raise exception 'Exceção de janela 1x1 autorizada exclusivamente para administradores (admin ou super_admin).';
              end if;

              new.voting_starts_at := coalesce(new.voting_starts_at, now());
              if new.voting_starts_at < now() - interval '5 minutes' then
                raise exception 'Abertura administrativa da janela 1x1 não pode ser retroativa.';
              end if;

              if new.voting_ends_at is null
                 or new.voting_ends_at <= new.voting_starts_at
                 or new.voting_ends_at > new.voting_starts_at + interval '720 hours' then
                raise exception 'Exceção administrativa de janela 1x1 exige encerramento posterior à abertura e limitado a 720 horas.';
              end if;

              new.window_override_reason := trim(new.window_override_reason);
            end if;
          end if;

        elsif new.status = 'closed' then
          if new.voting_started = true then
            raise exception 'Cancelamento pré-votação não pode marcar voting_started = true.';
          end if;
          if new.winner_id is not null
             or coalesce(new.votes_challenger, 0) <> 0
             or coalesce(new.votes_opponent, 0) <> 0 then
            raise exception 'Batalha cancelada antes da votação não pode definir votos ou vencedor.';
          end if;
          if new.voting_starts_at is not null
             or new.voting_ends_at is not null
             or new.window_override_reason is not null
             or new.window_override_by is not null then
            raise exception 'Batalha cancelada antes da votação não pode registrar janela de votação.';
          end if;
          new.voting_started := false;
          new.closed_at := coalesce(new.closed_at, now());
        else
          raise exception 'Batalha pendente só pode transicionar para voting ou closed.';
        end if;

      elsif old.status = 'voting' then
        if old.voting_started is distinct from true then
          raise exception 'Inconsistência de estado: batalha em votação sem marcador voting_started.';
        end if;
        if new.status in ('closed', 'disputed', 'homologated') then
          new.voting_started := true;
          new.closed_at := coalesce(new.closed_at, now());
        else
          raise exception 'Batalha em votação só pode transicionar para closed, disputed ou homologated.';
        end if;

      elsif old.status = 'closed' then
        -- old.voting_started = true já garantido pelo bloco anterior
        if new.status in ('disputed', 'homologated') then
          new.voting_started := true;
          new.closed_at := coalesce(old.closed_at, new.closed_at, now());
        else
          raise exception 'Batalha encerrada não pode retornar para pending ou voting.';
        end if;

      elsif old.status = 'disputed' then
        if old.voting_started is distinct from true then
          raise exception 'Batalha em disputa sem votação iniciada não pode ser homologada automaticamente.';
        end if;
        if new.status in ('closed', 'homologated') then
          new.voting_started := true;
          new.closed_at := coalesce(old.closed_at, new.closed_at, now());
        else
          raise exception 'Batalha em disputa só pode transicionar para closed ou homologated.';
        end if;
      end if;

    else
      -- Validações quando permanece no mesmo status
      if new.voting_started is distinct from old.voting_started then
        raise exception 'O marcador voting_started não pode ser alterado sem transição de abertura autorizada.';
      end if;
      if new.status = 'pending' then
        if new.voting_started = true
           or new.closed_at is not null
           or new.winner_id is not null
           or coalesce(new.votes_challenger, 0) <> 0
           or coalesce(new.votes_opponent, 0) <> 0 then
          raise exception 'Batalha pendente não pode receber marcador de início, encerramento, votos ou vencedor.';
        end if;
        if new.competition_id is null
           and (
             new.voting_starts_at is not null
             or new.voting_ends_at is not null
             or new.window_override_reason is not null
             or new.window_override_by is not null
           ) then
          raise exception 'Batalha 1x1 pendente não pode definir janela de votação ou exceção antecipadamente.';
        end if;
      elsif new.status = 'voting' then
        if new.closed_at is not null or new.winner_id is not null then
          raise exception 'Batalha em votação não pode receber encerramento ou vencedor sem alterar status.';
        end if;
      end if;
    end if;

    if new.closed_at is not null
       and new.voting_starts_at is not null
       and new.closed_at < new.voting_starts_at then
      raise exception 'A data de encerramento da batalha não pode ser anterior ao início da votação.';
    end if;

    -- Coerência de resultado na homologação (e em closed/disputed quando houver winner_id informado)
    if new.status = 'homologated'
       or (new.status in ('closed', 'disputed') and new.winner_id is not null) then
      if new.votes_challenger > new.votes_opponent
         and new.winner_id is distinct from new.challenger_id then
        raise exception 'Batalha com maioria de votos do desafiante exige winner_id igual a challenger_id.';
      elsif new.votes_opponent > new.votes_challenger
            and new.winner_id is distinct from new.opponent_id then
        raise exception 'Batalha com maioria de votos do oponente exige winner_id igual a opponent_id.';
      elsif new.votes_challenger = new.votes_opponent
            and new.winner_id is not null then
        raise exception 'Batalha com empate nos votos deve registrar winner_id = NULL.';
      end if;
    end if;

    if new.status = 'voting' and new.competition_id is null then
      if new.voting_starts_at is null or new.voting_ends_at is null then
        raise exception 'Batalha 1x1 em votação exige janela explícita de abertura e encerramento.';
      end if;
      if new.voting_ends_at <= new.voting_starts_at then
        raise exception 'O encerramento da votação da batalha deve ser posterior à abertura.';
      end if;
    elsif new.voting_starts_at is not null
          and new.voting_ends_at is not null
          and new.voting_ends_at <= new.voting_starts_at then
      raise exception 'O encerramento da votação da batalha deve ser posterior à abertura.';
    end if;

    return new;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_arena_battle_changes on public.arena_battles;
create trigger trg_guard_arena_battle_changes
  before insert or update on public.arena_battles
  for each row
  execute function public.guard_arena_battle_changes();

revoke all on function public.guard_arena_battle_changes() from public, anon, authenticated;

create or replace function public.audit_arena_battle_window_override()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if new.competition_id is null
     and new.status = 'voting'
     and new.window_override_by is not null
     and (
       tg_op = 'INSERT'
       or (tg_op = 'UPDATE' and old.status = 'pending')
     ) then
    insert into public.audit_logs (
      actor_id,
      action,
      target_type,
      target_id,
      metadata
    ) values (
      new.window_override_by,
      'arena_1x1_window_override',
      'arena_battles',
      new.id::text,
      jsonb_build_object(
        'reason', trim(new.window_override_reason),
        'voting_starts_at', new.voting_starts_at,
        'voting_ends_at', new.voting_ends_at,
        'trigger_op', tg_op
      )
    );
  end if;
  return null;
end;
$$;

drop trigger if exists trg_audit_arena_battle_window_override on public.arena_battles;
create trigger trg_audit_arena_battle_window_override
  after insert or update on public.arena_battles
  for each row
  execute function public.audit_arena_battle_window_override();

revoke all on function public.audit_arena_battle_window_override() from public, anon, authenticated;

create index if not exists idx_arena_battles_status_voting_ends
  on public.arena_battles (status, voting_ends_at);
create index if not exists idx_arena_battles_competition_status
  on public.arena_battles (competition_id, status);

-- ============================================================================
-- 6. PUBLIC.ARENA_VOTES — UNICIDADE DE VOTO, CANDIDATO E JANELA TEMPORAL
-- ============================================================================

alter table public.arena_votes enable row level security;

-- Garantia idempotente e não destrutiva da restrição única (battle_id, voter_id)
do $$
declare
  has_unique_vote boolean;
  dup_count integer;
begin
  select exists (
    select 1
    from pg_index i
    join pg_class c on c.oid = i.indrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'arena_votes'
      and i.indisunique = true
      and i.indisvalid = true
      and i.indpred is null
      and (
        select array_agg(a.attname::text order by a.attname::text)
        from unnest(i.indkey::int2[]) as k(attnum)
        join pg_attribute a on a.attrelid = c.oid and a.attnum = k.attnum
      ) = array['battle_id', 'voter_id']
  ) into has_unique_vote;

  if not has_unique_vote then
    select count(*)
    into dup_count
    from (
      select battle_id, voter_id
      from public.arena_votes
      group by battle_id, voter_id
      having count(*) > 1
    ) d;

    if dup_count > 0 then
      raise exception 'Encontrados % pares duplicados (battle_id, voter_id) em public.arena_votes; saneamento manual exigido antes de criar restrição única.', dup_count;
    end if;

    alter table public.arena_votes
      add constraint uq_arena_votes_battle_voter unique (battle_id, voter_id);
  end if;
end
$$;

revoke all on public.arena_votes from authenticated, anon, public;
grant select on public.arena_votes to authenticated;
grant insert (battle_id, voter_id, voted_for_profile_id) on public.arena_votes to authenticated;

do $$
declare
  pol record;
begin
  for pol in
    select policyname
    from pg_policies
    where schemaname = 'public'
      and tablename = 'arena_votes'
  loop
    execute format('drop policy if exists %I on public.arena_votes', pol.policyname);
  end loop;
end
$$;

create policy "Usuário vê próprios votos"
  on public.arena_votes for select
  to authenticated
  using (auth.uid() = voter_id);

create policy "Apenas verificados votam sem auto-voto"
  on public.arena_votes for insert
  to authenticated
  with check (
    auth.uid() = voter_id
    and exists (
      select 1 from public.profiles p
      where p.id = auth.uid()
        and p.is_verified = true
    )
    and exists (
      select 1
      from public.arena_battles b
      left join public.arena_competitions c on c.id = b.competition_id
      where b.id = battle_id
        and b.status = 'voting'
        and b.voting_started = true
        and b.closed_at is null
        and b.challenger_id <> auth.uid()
        and b.opponent_id <> auth.uid()
        and voted_for_profile_id in (b.challenger_id, b.opponent_id)
        and (
          (
            b.competition_id is null
            and b.voting_starts_at is not null
            and b.voting_ends_at is not null
            and now() >= b.voting_starts_at
            and now() <= b.voting_ends_at
          )
          or (
            b.competition_id is not null
            and c.id is not null
            and c.status = 'voting'
            and now() >= c.starts_at
            and now() <= c.ends_at
            and (b.voting_starts_at is null or now() >= b.voting_starts_at)
            and (b.voting_ends_at is null or now() <= b.voting_ends_at)
          )
        )
    )
  );

create or replace function public.guard_arena_vote_insert()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_verified boolean;
  v_battle record;
  v_comp record;
begin
  select p.is_verified
  into v_verified
  from public.profiles p
  where p.id = new.voter_id;

  if coalesce(v_verified, false) = false then
    raise exception 'Somente usuários verificados podem votar na BC ARENA.';
  end if;

  select
    b.id,
    b.competition_id,
    b.challenger_id,
    b.opponent_id,
    b.status,
    b.voting_started,
    b.voting_starts_at,
    b.voting_ends_at,
    b.closed_at
  into v_battle
  from public.arena_battles b
  where b.id = new.battle_id;

  if not found then
    raise exception 'Batalha da BC ARENA não encontrada.';
  end if;

  if v_battle.status <> 'voting'
     or v_battle.voting_started is distinct from true
     or v_battle.closed_at is not null then
    raise exception 'A votação desta batalha não está aberta ou já foi encerrada.';
  end if;

  if new.voter_id = v_battle.challenger_id or new.voter_id = v_battle.opponent_id then
    raise exception 'Participantes não podem votar na própria batalha.';
  end if;

  if new.voted_for_profile_id <> v_battle.challenger_id
     and new.voted_for_profile_id <> v_battle.opponent_id then
    raise exception 'O voto deve ser direcionado exclusivamente a um participante desta batalha.';
  end if;

  if v_battle.competition_id is null then
    if v_battle.voting_starts_at is null or v_battle.voting_ends_at is null then
      raise exception 'Batalha 1x1 sem janela de votação configurada.';
    end if;

    if now() < v_battle.voting_starts_at then
      raise exception 'A votação desta batalha ainda não foi aberta.';
    end if;

    if now() > v_battle.voting_ends_at then
      raise exception 'O prazo de votação desta batalha 1x1 já foi encerrado.';
    end if;
  else
    select c.id, c.status, c.starts_at, c.ends_at
    into v_comp
    from public.arena_competitions c
    where c.id = v_battle.competition_id;

    if not found then
      raise exception 'Competição oficial da batalha não encontrada.';
    end if;

    if v_comp.status <> 'voting' or now() < v_comp.starts_at or now() > v_comp.ends_at then
      raise exception 'A votação está fora do período oficial da competição.';
    end if;

    if (v_battle.voting_starts_at is not null and now() < v_battle.voting_starts_at)
       or (v_battle.voting_ends_at is not null and now() > v_battle.voting_ends_at) then
      raise exception 'A votação está fora do período autorizado para esta batalha.';
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_arena_vote_insert on public.arena_votes;
create trigger trg_guard_arena_vote_insert
  before insert on public.arena_votes
  for each row
  execute function public.guard_arena_vote_insert();

revoke all on function public.guard_arena_vote_insert() from public, anon, authenticated;

-- ============================================================================
-- 7. INVENTÁRIO COMPLETO DE PRIVILÉGIOS E POLICIES NAS DEMAIS TABELAS (22/22)
-- ============================================================================

-- 7.1 Garagem e Comunidade (002): recria todas as policies explicitamente (sem preservar por nome)
--     e aplica privilégios mínimos por tabela e coluna.

do $$
declare
  pol record;
  t text;
  tables_002 text[] := array[
    'vehicles',
    'vehicle_history',
    'posts',
    'post_likes',
    'post_saves',
    'post_shares',
    'follows',
    'moderation_reports'
  ];
begin
  foreach t in array tables_002 loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from authenticated, anon, public', t);
    for pol in
      select policyname
      from pg_policies
      where schemaname = 'public'
        and tablename = t
    loop
      execute format('drop policy if exists %I on public.%I', pol.policyname, t);
    end loop;
  end loop;
end
$$;

-- vehicles
grant select on public.vehicles to anon, authenticated;
grant insert (
  owner_id, brand, model, year, version, body_style, engine,
  suspension_type, wheels, wheel_diameter_inch, modifications,
  preparation, description, photos, is_published
) on public.vehicles to authenticated;
grant update (
  brand, model, year, version, body_style, engine,
  suspension_type, wheels, wheel_diameter_inch, modifications,
  preparation, description, photos, is_published
) on public.vehicles to authenticated;
grant delete on public.vehicles to authenticated;

create policy "Veículos publicados são visíveis ao público"
  on public.vehicles for select
  to anon, authenticated
  using (is_published = true);

create policy "Dono visualiza todos os próprios veículos"
  on public.vehicles for select
  to authenticated
  using (auth.uid() = owner_id);

create policy "Dono cadastra próprio veículo"
  on public.vehicles for insert
  to authenticated
  with check (auth.uid() = owner_id);

create policy "Dono atualiza próprio veículo"
  on public.vehicles for update
  to authenticated
  using (auth.uid() = owner_id)
  with check (auth.uid() = owner_id);

create policy "Dono exclui próprio veículo"
  on public.vehicles for delete
  to authenticated
  using (auth.uid() = owner_id);

-- vehicle_history
grant select on public.vehicle_history to anon, authenticated;
grant insert (vehicle_id, owner_id, entry_type, title, description, event_date)
  on public.vehicle_history to authenticated;
grant update (entry_type, title, description, event_date)
  on public.vehicle_history to authenticated;
grant delete on public.vehicle_history to authenticated;

create policy "Histórico público de veículos publicados"
  on public.vehicle_history for select
  to anon, authenticated
  using (
    exists (
      select 1 from public.vehicles v
      where v.id = vehicle_id
        and v.is_published = true
    )
  );

create policy "Dono visualiza histórico dos próprios veículos"
  on public.vehicle_history for select
  to authenticated
  using (auth.uid() = owner_id);

create policy "Dono insere histórico do veículo"
  on public.vehicle_history for insert
  to authenticated
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.vehicles v
      where v.id = vehicle_id
        and v.owner_id = auth.uid()
    )
  );

create policy "Dono atualiza histórico do veículo"
  on public.vehicle_history for update
  to authenticated
  using (auth.uid() = owner_id)
  with check (
    auth.uid() = owner_id
    and exists (
      select 1 from public.vehicles v
      where v.id = vehicle_id
        and v.owner_id = auth.uid()
    )
  );

create policy "Dono exclui histórico do veículo"
  on public.vehicle_history for delete
  to authenticated
  using (auth.uid() = owner_id);

-- posts
grant select on public.posts to anon, authenticated;
grant insert (author_id, vehicle_id, club_id, caption, media_urls, media_type, hashtags)
  on public.posts to authenticated;
grant update (vehicle_id, club_id, caption, media_urls, media_type, hashtags, status)
  on public.posts to authenticated;
grant delete on public.posts to authenticated;

create policy "Posts ativos são visíveis ao público"
  on public.posts for select
  to anon, authenticated
  using (status = 'active');

create policy "Autor visualiza próprios posts ocultos"
  on public.posts for select
  to authenticated
  using (auth.uid() = author_id and status = 'hidden');

create policy "Autor cria publicação"
  on public.posts for insert
  to authenticated
  with check (
    auth.uid() = author_id
    and status = 'active'
    and is_featured = false
    and likes_count = 0
    and comments_count = 0
    and saves_count = 0
    and shares_count = 0
    and (
      vehicle_id is null
      or exists (
        select 1 from public.vehicles v
        where v.id = vehicle_id
          and v.owner_id = auth.uid()
      )
    )
  );

create policy "Autor atualiza própria publicação"
  on public.posts for update
  to authenticated
  using (
    auth.uid() = author_id
    and status in ('active', 'hidden')
  )
  with check (
    auth.uid() = author_id
    and status in ('active', 'hidden')
    and (
      vehicle_id is null
      or exists (
        select 1 from public.vehicles v
        where v.id = vehicle_id
          and v.owner_id = auth.uid()
      )
    )
  );

create policy "Autor exclui própria publicação"
  on public.posts for delete
  to authenticated
  using (auth.uid() = author_id);

-- post_likes
grant select on public.post_likes to anon, authenticated;
grant insert (post_id, profile_id) on public.post_likes to authenticated;
grant delete on public.post_likes to authenticated;

create policy "Curtidas de posts visíveis"
  on public.post_likes for select
  to anon, authenticated
  using (
    exists (
      select 1 from public.posts p
      where p.id = post_id
        and (p.status = 'active' or (p.author_id = auth.uid() and p.status = 'hidden'))
    )
  );

create policy "Usuário curte publicação ativa"
  on public.post_likes for insert
  to authenticated
  with check (
    auth.uid() = profile_id
    and exists (
      select 1 from public.posts p
      where p.id = post_id
        and p.status = 'active'
    )
  );

create policy "Usuário remove própria curtida"
  on public.post_likes for delete
  to authenticated
  using (auth.uid() = profile_id);

-- post_saves
grant select, delete on public.post_saves to authenticated;
grant insert (post_id, profile_id) on public.post_saves to authenticated;

create policy "Usuário visualiza próprios salvamentos"
  on public.post_saves for select
  to authenticated
  using (auth.uid() = profile_id);

create policy "Usuário salva publicação ativa"
  on public.post_saves for insert
  to authenticated
  with check (
    auth.uid() = profile_id
    and exists (
      select 1 from public.posts p
      where p.id = post_id
        and p.status = 'active'
    )
  );

create policy "Usuário remove próprio salvamento"
  on public.post_saves for delete
  to authenticated
  using (auth.uid() = profile_id);

-- post_shares
grant select on public.post_shares to authenticated;
grant insert (post_id, profile_id, share_channel) on public.post_shares to authenticated;

create policy "Usuário visualiza próprios compartilhamentos"
  on public.post_shares for select
  to authenticated
  using (auth.uid() = profile_id);

create policy "Usuário registra compartilhamento em post ativo"
  on public.post_shares for insert
  to authenticated
  with check (
    auth.uid() = profile_id
    and exists (
      select 1 from public.posts p
      where p.id = post_id
        and p.status = 'active'
    )
  );

-- follows
grant select on public.follows to anon, authenticated;
grant insert (follower_id, following_id) on public.follows to authenticated;
grant delete on public.follows to authenticated;

create policy "Seguidores visíveis publicamente"
  on public.follows for select
  to anon, authenticated
  using (true);

create policy "Usuário segue outro membro"
  on public.follows for insert
  to authenticated
  with check (
    auth.uid() = follower_id
    and follower_id <> following_id
  );

create policy "Usuário deixa de seguir"
  on public.follows for delete
  to authenticated
  using (auth.uid() = follower_id);

-- moderation_reports
grant select on public.moderation_reports to authenticated;
grant insert (reporter_id, target_type, target_id, reason) on public.moderation_reports to authenticated;

create policy "Usuário envia denúncia"
  on public.moderation_reports for insert
  to authenticated
  with check (
    auth.uid() = reporter_id
    and status = 'open'
    and reviewed_by is null
  );

create policy "Usuário vê próprias denúncias"
  on public.moderation_reports for select
  to authenticated
  using (auth.uid() = reporter_id);

-- 7.2 Demais tabelas da 001 (arena_points_ledger, clubs, club_members, events, pro_subscriptions, audit_logs)
alter table public.arena_points_ledger enable row level security;
revoke all on public.arena_points_ledger from authenticated, anon, public;
grant select on public.arena_points_ledger to anon, authenticated;

do $$
declare
  pol record;
begin
  for pol in
    select policyname from pg_policies where schemaname = 'public' and tablename = 'arena_points_ledger'
  loop
    execute format('drop policy if exists %I on public.arena_points_ledger', pol.policyname);
  end loop;
end
$$;

create policy "Pontuação oficial visível"
  on public.arena_points_ledger for select
  to anon, authenticated
  using (true);

alter table public.clubs enable row level security;
revoke all on public.clubs from authenticated, anon, public;
grant select on public.clubs to anon, authenticated;

do $$
declare
  pol record;
begin
  for pol in
    select policyname from pg_policies where schemaname = 'public' and tablename = 'clubs'
  loop
    execute format('drop policy if exists %I on public.clubs', pol.policyname);
  end loop;
end
$$;

create policy "Clubes visíveis"
  on public.clubs for select
  to anon, authenticated
  using (true);

alter table public.club_members enable row level security;
revoke all on public.club_members from authenticated, anon, public;
grant select on public.club_members to anon, authenticated;
grant insert (club_id, profile_id, role, status) on public.club_members to authenticated;

do $$
declare
  pol record;
begin
  for pol in
    select policyname from pg_policies where schemaname = 'public' and tablename = 'club_members'
  loop
    execute format('drop policy if exists %I on public.club_members', pol.policyname);
  end loop;
end
$$;

create policy "Membros aprovados de clubes visíveis"
  on public.club_members for select
  to anon, authenticated
  using (status = 'approved');

create policy "Usuário vê próprias solicitações de clube"
  on public.club_members for select
  to authenticated
  using (auth.uid() = profile_id);

create policy "Usuário solicita entrada em clube"
  on public.club_members for insert
  to authenticated
  with check (
    auth.uid() = profile_id
    and role = 'member'
    and status = 'pending'
  );

alter table public.events enable row level security;
revoke all on public.events from authenticated, anon, public;
grant select on public.events to anon, authenticated;

do $$
declare
  pol record;
begin
  for pol in
    select policyname from pg_policies where schemaname = 'public' and tablename = 'events'
  loop
    execute format('drop policy if exists %I on public.events', pol.policyname);
  end loop;
end
$$;

create policy "Eventos publicados são visíveis ao público"
  on public.events for select
  to anon, authenticated
  using (status = 'published');

create policy "Organizador visualiza próprios eventos"
  on public.events for select
  to authenticated
  using (auth.uid() = organizer_id);

alter table public.pro_subscriptions enable row level security;
revoke all on public.pro_subscriptions from authenticated, anon, public;

do $$
declare
  pol record;
begin
  for pol in
    select policyname from pg_policies where schemaname = 'public' and tablename = 'pro_subscriptions'
  loop
    execute format('drop policy if exists %I on public.pro_subscriptions', pol.policyname);
  end loop;
end
$$;

alter table public.audit_logs enable row level security;
revoke all on public.audit_logs from authenticated, anon, public;

do $$
declare
  pol record;
begin
  for pol in
    select policyname from pg_policies where schemaname = 'public' and tablename = 'audit_logs'
  loop
    execute format('drop policy if exists %I on public.audit_logs', pol.policyname);
  end loop;
end
$$;

-- 7.3 Hardening anti-spoofing JWT e execução das funções da 002 (preservando triggers de contagem SECURITY DEFINER)
create or replace function public.guard_vehicle_changes()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  jwt_role text;
  is_server_context boolean;
  has_active_battle boolean;
begin
  jwt_role := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    case
      when left(trim(coalesce(current_setting('request.jwt.claims', true), '')), 1) = '{'
      then nullif(trim(current_setting('request.jwt.claims', true)), '')::jsonb ->> 'role'
      else null
    end,
    ''
  );

  is_server_context :=
    current_user not in ('authenticated', 'anon')
    and jwt_role not in ('authenticated', 'anon')
    and (
      jwt_role = 'service_role'
      or current_user in ('postgres', 'supabase_admin', 'service_role')
    );

  if tg_op = 'INSERT' then
    if jsonb_typeof(new.photos) <> 'array' or jsonb_array_length(new.photos) > 12 then
      raise exception 'Um veículo pode possuir no máximo 12 fotos na Garagem.';
    end if;
    new.updated_at := now();
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if not is_server_context and (jsonb_typeof(new.photos) <> 'array' or jsonb_array_length(new.photos) > 12) then
      raise exception 'Um veículo pode possuir no máximo 12 fotos na Garagem.';
    end if;

    if not is_server_context then
      if new.owner_id is distinct from old.owner_id then
        raise exception 'Não é permitido transferir a titularidade do veículo diretamente.';
      end if;

      select exists (
        select 1
        from public.arena_battles b
        where (b.challenger_vehicle_id = old.id or b.opponent_vehicle_id = old.id)
          and b.status in ('pending', 'voting', 'disputed')
      ) into has_active_battle;

      if has_active_battle then
        if new.brand is distinct from old.brand
           or new.model is distinct from old.model
           or new.year is distinct from old.year
           or new.suspension_type is distinct from old.suspension_type
           or new.wheel_diameter_inch is distinct from old.wheel_diameter_inch
           or new.is_published is distinct from old.is_published then
          raise exception 'Dados técnicos de classificação e visibilidade do veículo não podem ser alterados durante batalha ativa na BC ARENA.';
        end if;
      end if;
    end if;

    new.updated_at := now();
    return new;
  end if;

  if tg_op = 'DELETE' then
    if exists (
      select 1
      from public.arena_battles b
      where (b.challenger_vehicle_id = old.id or b.opponent_vehicle_id = old.id)
        and b.status in ('pending', 'voting', 'disputed')
    ) then
      raise exception 'Veículo vinculado a uma batalha ativa da BC ARENA não pode ser excluído.';
    end if;

    if exists (
      select 1
      from public.arena_battles b
      where b.challenger_vehicle_id = old.id or b.opponent_vehicle_id = old.id
    ) then
      raise exception 'Veículo com histórico oficial registrado na BC ARENA não pode ser excluído; ajuste sua visibilidade para privado.';
    end if;

    return old;
  end if;

  return new;
end;
$$;

create or replace function public.protect_and_validate_post()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  jwt_role text;
  is_server_context boolean;
  is_internal_counter_trigger boolean;
begin
  jwt_role := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    case
      when left(trim(coalesce(current_setting('request.jwt.claims', true), '')), 1) = '{'
      then nullif(trim(current_setting('request.jwt.claims', true)), '')::jsonb ->> 'role'
      else null
    end,
    ''
  );

  is_server_context :=
    current_user not in ('authenticated', 'anon')
    and jwt_role not in ('authenticated', 'anon')
    and (
      jwt_role = 'service_role'
      or current_user in ('postgres', 'supabase_admin', 'service_role')
    );

  is_internal_counter_trigger :=
    tg_op = 'UPDATE'
    and pg_trigger_depth() > 1
    and current_user in ('postgres', 'supabase_admin', 'service_role');

  if is_internal_counter_trigger then
    return new;
  end if;

  if not is_server_context then
    if jsonb_typeof(new.media_urls) <> 'array' or jsonb_array_length(new.media_urls) > 10 then
      raise exception 'Uma publicação pode conter no máximo 10 arquivos de mídia.';
    end if;

    if new.vehicle_id is not null then
      if not exists (
        select 1
        from public.vehicles v
        where v.id = new.vehicle_id
          and v.owner_id = new.author_id
      ) then
        raise exception 'Apenas veículos da sua própria Garagem podem ser vinculados à publicação.';
      end if;
    end if;

    if char_length(trim(coalesce(new.caption, ''))) = 0
       and jsonb_array_length(new.media_urls) = 0 then
      raise exception 'A publicação deve conter legenda ou ao menos uma mídia.';
    end if;
  end if;

  if tg_op = 'INSERT' then
    if not is_server_context then
      new.likes_count := 0;
      new.comments_count := 0;
      new.saves_count := 0;
      new.shares_count := 0;
      new.is_featured := false;
      new.status := 'active';
    end if;
    new.updated_at := now();
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if not is_server_context then
      if new.author_id is distinct from old.author_id then
        raise exception 'Não é permitido alterar o autor da publicação.';
      end if;

      if new.likes_count is distinct from old.likes_count
         or new.comments_count is distinct from old.comments_count
         or new.saves_count is distinct from old.saves_count
         or new.shares_count is distinct from old.shares_count
         or new.is_featured is distinct from old.is_featured then
        raise exception 'Alteração direta de contadores ou destaque da publicação permitida apenas via sistema.';
      end if;

      if old.status = 'removed' and new.status is distinct from old.status then
        raise exception 'Publicação removida pela moderação não pode ser reativada pelo autor.';
      end if;

      if new.status not in ('active', 'hidden') then
        raise exception 'Status administrativo permitido apenas via servidor.';
      end if;
    end if;

    new.updated_at := now();
    return new;
  end if;

  return new;
end;
$$;

create or replace function public.guard_moderation_report_insert()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  jwt_role text;
  is_server_context boolean;
begin
  jwt_role := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    case
      when left(trim(coalesce(current_setting('request.jwt.claims', true), '')), 1) = '{'
      then nullif(trim(current_setting('request.jwt.claims', true)), '')::jsonb ->> 'role'
      else null
    end,
    ''
  );

  is_server_context :=
    current_user not in ('authenticated', 'anon')
    and jwt_role not in ('authenticated', 'anon')
    and (
      jwt_role = 'service_role'
      or current_user in ('postgres', 'supabase_admin', 'service_role')
    );

  new.target_type := lower(trim(coalesce(new.target_type, '')));
  new.reason := trim(coalesce(new.reason, ''));

  if new.target_type not in ('post', 'comment', 'vehicle', 'profile', 'listing', 'club', 'event') then
    raise exception 'Tipo de alvo inválido para denúncia.';
  end if;

  if char_length(new.reason) not between 3 and 500 then
    raise exception 'O motivo da denúncia deve ter entre 3 e 500 caracteres.';
  end if;

  if not is_server_context then
    new.status := 'open';
    new.reviewed_by := null;
  end if;

  return new;
end;
$$;

revoke all on function public.guard_vehicle_changes() from public, anon, authenticated;
revoke all on function public.validate_vehicle_history_ownership() from public, anon, authenticated;
revoke all on function public.protect_and_validate_post() from public, anon, authenticated;
revoke all on function public.guard_moderation_report_insert() from public, anon, authenticated;
revoke all on function public.guard_post_share_insert() from public, anon, authenticated;
revoke all on function public.sync_post_likes_count() from public, anon, authenticated;
revoke all on function public.sync_post_comments_count() from public, anon, authenticated;
revoke all on function public.sync_post_saves_count() from public, anon, authenticated;
revoke all on function public.sync_post_shares_count() from public, anon, authenticated;
revoke all on function public.register_post_share(uuid, text) from public, anon;
grant execute on function public.register_post_share(uuid, text) to authenticated;

-- 7.4 Preservação explícita de privilégios do servidor (service_role) e verificação pós-endurecimento
do $$
declare
  tbl text;
  r text;
  all_tables text[] := array[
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
  ];
  bad_count integer;
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    foreach tbl in array all_tables loop
      execute format('grant all privileges on table public.%I to service_role', tbl);
    end loop;
  end if;

  -- Verifica que todas as 22 tabelas têm RLS habilitado
  select count(*)
  into bad_count
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = any(all_tables)
    and not c.relrowsecurity;
  if bad_count > 0 then
    raise exception 'Falha de auditoria interna: % tabelas públicas sem RLS habilitado.', bad_count;
  end if;

  -- Verifica que nenhuma policy FOR ALL permanece no schema public
  select count(*)
  into bad_count
  from pg_policies
  where schemaname = 'public'
    and tablename = any(all_tables)
    and cmd = 'ALL';
  if bad_count > 0 then
    raise exception 'Falha de auditoria interna: % policies FOR ALL remanescentes em public.', bad_count;
  end if;

  -- Verifica ausência de privilégios para PUBLIC (grantee = 0) em tabelas e colunas
  select count(*)
  into bad_count
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public'
    and c.relname = any(all_tables)
    and (
      (
        c.relacl is not null
        and exists (
          select 1 from aclexplode(c.relacl) a where a.grantee = 0
        )
      )
      or exists (
        select 1
        from pg_attribute att
        where att.attrelid = c.oid
          and att.attnum > 0
          and not att.attisdropped
          and att.attacl is not null
          and exists (
            select 1 from aclexplode(att.attacl) aa where aa.grantee = 0
          )
      )
    );
  if bad_count > 0 then
    raise exception 'Falha de auditoria interna: privilégios residuais concedidos a PUBLIC em % tabelas.', bad_count;
  end if;

  -- Verifica ausência de TRUNCATE/REFERENCES/TRIGGER para anon e authenticated
  foreach r in array array['anon', 'authenticated'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      foreach tbl in array all_tables loop
        if has_table_privilege(r, format('public.%I', tbl), 'TRUNCATE')
           or has_table_privilege(r, format('public.%I', tbl), 'REFERENCES')
           or has_table_privilege(r, format('public.%I', tbl), 'TRIGGER') then
          raise exception 'Falha de auditoria interna: privilégio perigoso remanescente para % em public.%', r, tbl;
        end if;
      end loop;
    end if;
  end loop;
end
$$;
