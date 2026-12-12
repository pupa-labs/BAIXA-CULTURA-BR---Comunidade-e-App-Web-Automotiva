-- BAIXA CULTURA BR — Migração 003 (Endurecimento de Segurança RLS, Triggers e Privilégios)
-- Revisão pré-aplicação da Etapa 5.2.1 sobre 001_initial_schema.sql e 002_etapa5_comunidade_garagem.sql
-- Características:
--   - Incremental, idempotente e estritamente não destrutiva (sem DROP TABLE, TRUNCATE ou DELETE).
--   - Corrige SECURITY DEFINER + current_user em protect_profile_sensitive_columns() usando SECURITY INVOKER
--     com verificação combinada de current_user e claims JWT confiáveis do Supabase.
--   - Protege event_participants contra auto check-in, adulteração e exclusão após emissão de checkin_code.
--   - Protege marketplace_listings contra auto-destaque (is_featured) e reativação de anúncios removidos.
--   - Endurece post_comments no banco para bloquear UPDATE direto quando o post não estiver 'active'.
--   - Endurece arena_battles e arena_votes com marcador permanente voting_started, máquina de estados
--     blindada contra reabertura indireta (inclusive voting -> pending), janela temporal obrigatória
--     para batalhas 1x1 configurável em platform_settings (padrão 48h), imutabilidade da homologação
--     e validação de participante, usuário verificado, ausência de auto-voto e janela da competição.
--   - Revoga privilégios herdados (incluindo TRUNCATE/REFERENCES/TRIGGER) de anon, authenticated e public.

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
    nullif(trim(current_setting('request.jwt.claims', true)), '')::jsonb ->> 'role',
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

revoke all on function public.protect_profile_sensitive_columns() from public;

revoke all on public.profiles from authenticated, anon, public;
grant select on public.profiles to anon, authenticated;
grant insert (id, username, full_name, bio, city, state, avatar_url)
  on public.profiles to authenticated;
grant update (id, username, full_name, bio, city, state, avatar_url)
  on public.profiles to authenticated;

drop policy if exists "Perfis visíveis publicamente" on public.profiles;
drop policy if exists "Usuário cria próprio perfil básico" on public.profiles;
drop policy if exists "Usuário atualiza dados públicos do próprio perfil" on public.profiles;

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

drop policy if exists "Participação em eventos" on public.event_participants;
drop policy if exists "Participante e organizador visualizam inscrições" on public.event_participants;
drop policy if exists "Participante inscreve-se em evento publicado" on public.event_participants;
drop policy if exists "Participante cancela inscrição sem check-in" on public.event_participants;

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
    nullif(trim(current_setting('request.jwt.claims', true)), '')::jsonb ->> 'role',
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

revoke all on function public.guard_event_participant_changes() from public;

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

drop policy if exists "Anúncios ativos visíveis" on public.marketplace_listings;
drop policy if exists "Vendedor gerencia anúncios" on public.marketplace_listings;
drop policy if exists "Anúncios ativos são visíveis ao público" on public.marketplace_listings;
drop policy if exists "Vendedor visualiza próprios anúncios" on public.marketplace_listings;
drop policy if exists "Vendedor cria próprio anúncio" on public.marketplace_listings;
drop policy if exists "Vendedor atualiza próprio anúncio não removido" on public.marketplace_listings;
drop policy if exists "Vendedor exclui próprio anúncio não removido" on public.marketplace_listings;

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
    nullif(trim(current_setting('request.jwt.claims', true)), '')::jsonb ->> 'role',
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

revoke all on function public.guard_marketplace_listing_changes() from public;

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

revoke all on function public.guard_post_comment_changes() from public;

drop policy if exists "Autor edita próprio comentário" on public.post_comments;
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

-- ============================================================================
-- 5. PUBLIC.ARENA_BATTLES & PLATFORM_SETTINGS — JANELA 1X1 E MÁQUINA DE ESTADOS
-- ============================================================================

alter table public.platform_settings enable row level security;

revoke all on public.platform_settings from authenticated, anon, public;
grant select on public.platform_settings to anon, authenticated;

insert into public.platform_settings (key, value)
values ('arena_1x1_config', '{"voting_duration_hours": 48}'::jsonb)
on conflict (key) do nothing;

drop policy if exists "Configurações públicas de regras visíveis" on public.platform_settings;
create policy "Configurações públicas de regras visíveis"
  on public.platform_settings for select
  to anon, authenticated
  using (key = 'arena_config');

drop policy if exists "Configurações públicas de batalha 1x1 visíveis" on public.platform_settings;
create policy "Configurações públicas de batalha 1x1 visíveis"
  on public.platform_settings for select
  to anon, authenticated
  using (key = 'arena_1x1_config');

alter table public.arena_competitions enable row level security;
revoke all on public.arena_competitions from authenticated, anon, public;
grant select on public.arena_competitions to anon, authenticated;

drop policy if exists "Competições visíveis" on public.arena_competitions;
create policy "Competições visíveis"
  on public.arena_competitions for select
  to anon, authenticated
  using (true);

alter table public.arena_battles
  add column if not exists voting_started boolean not null default false,
  add column if not exists voting_starts_at timestamptz,
  add column if not exists voting_ends_at timestamptz,
  add column if not exists closed_at timestamptz;

-- Backfill idempotente e não destrutivo para batalhas legadas antes da criação das constraints
do $$
declare
  v_duration_hours integer;
begin
  select coalesce(
    (
      select (s.value ->> 'voting_duration_hours')::integer
      from public.platform_settings s
      where s.key = 'arena_1x1_config'
        and (s.value ->> 'voting_duration_hours') ~ '^[0-9]+$'
        and (s.value ->> 'voting_duration_hours')::integer between 1 and 720
    ),
    (
      select (s.value ->> 'battle_voting_duration_hours')::integer
      from public.platform_settings s
      where s.key = 'arena_config'
        and (s.value ->> 'battle_voting_duration_hours') ~ '^[0-9]+$'
        and (s.value ->> 'battle_voting_duration_hours')::integer between 1 and 720
    ),
    48
  ) into v_duration_hours;

  update public.arena_battles b
  set voting_started = true
  where b.voting_started = false
    and (
      b.status in ('voting', 'closed', 'homologated', 'disputed')
      or b.voting_starts_at is not null
      or b.closed_at is not null
      or exists (
        select 1 from public.arena_votes v where v.battle_id = b.id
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
end
$$;

alter table public.arena_battles enable row level security;

revoke all on public.arena_battles from authenticated, anon, public;
grant select on public.arena_battles to anon, authenticated;

drop policy if exists "Batalhas visíveis" on public.arena_battles;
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
begin
  jwt_role := coalesce(
    nullif(current_setting('request.jwt.claim.role', true), ''),
    nullif(trim(current_setting('request.jwt.claims', true)), '')::jsonb ->> 'role',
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

  select coalesce(
    (
      select (s.value ->> 'voting_duration_hours')::integer
      from public.platform_settings s
      where s.key = 'arena_1x1_config'
        and (s.value ->> 'voting_duration_hours') ~ '^[0-9]+$'
        and (s.value ->> 'voting_duration_hours')::integer between 1 and 720
    ),
    (
      select (s.value ->> 'battle_voting_duration_hours')::integer
      from public.platform_settings s
      where s.key = 'arena_config'
        and (s.value ->> 'battle_voting_duration_hours') ~ '^[0-9]+$'
        and (s.value ->> 'battle_voting_duration_hours')::integer between 1 and 720
    ),
    48
  ) into v_duration_hours;

  if tg_op = 'INSERT' then
    if new.status = 'pending' then
      if new.voting_started = true or new.closed_at is not null then
        raise exception 'Batalha pendente não pode nascer marcada como iniciada ou encerrada.';
      end if;
      if new.voting_starts_at is not null
         and new.voting_ends_at is not null
         and new.voting_ends_at <= new.voting_starts_at then
        raise exception 'O encerramento da votação da batalha deve ser posterior à abertura.';
      end if;
    elsif new.status = 'voting' then
      if new.closed_at is not null then
        raise exception 'Batalha aberta para votação não pode iniciar já encerrada.';
      end if;
      new.voting_started := true;
      if new.competition_id is null then
        new.voting_starts_at := coalesce(new.voting_starts_at, now());
        new.voting_ends_at := coalesce(
          new.voting_ends_at,
          new.voting_starts_at + make_interval(hours => v_duration_hours)
        );
        if new.voting_ends_at <= new.voting_starts_at then
          raise exception 'O encerramento da votação da batalha deve ser posterior à abertura.';
        end if;
      elsif new.voting_starts_at is not null
            and new.voting_ends_at is not null
            and new.voting_ends_at <= new.voting_starts_at then
        raise exception 'O encerramento da votação da batalha deve ser posterior à abertura.';
      end if;
    elsif new.status = 'closed' then
      new.closed_at := coalesce(new.closed_at, now());
    elsif new.status in ('homologated', 'disputed') then
      new.voting_started := true;
      new.closed_at := coalesce(new.closed_at, now());
    end if;

    return new;
  end if;

  if tg_op = 'UPDATE' then
    -- Imutabilidade de identidade da batalha e vínculo com competição
    if new.id is distinct from old.id
       or new.challenger_id is distinct from old.challenger_id
       or new.opponent_id is distinct from old.opponent_id
       or new.competition_id is distinct from old.competition_id then
      raise exception 'Identificadores, participantes ou competição vinculada da batalha não podem ser alterados.';
    end if;

    -- Marcador persistente voting_started é irreversível
    if old.voting_started = true and new.voting_started is distinct from true then
      raise exception 'O marcador de votação iniciada é permanente e não pode ser revertido.';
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
         or new.closed_at is distinct from old.closed_at then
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
    end if;

    -- Matriz explícita de transições de status
    if new.status is distinct from old.status then
      if old.status = 'pending' then
        if new.status = 'voting' then
          if old.voting_started = true or old.closed_at is not null or new.closed_at is not null then
            raise exception 'Batalha já iniciada ou encerrada não pode ser reaberta para votação.';
          end if;
          new.voting_started := true;
          if new.competition_id is null then
            new.voting_starts_at := coalesce(new.voting_starts_at, now());
            new.voting_ends_at := coalesce(
              new.voting_ends_at,
              new.voting_starts_at + make_interval(hours => v_duration_hours)
            );
          end if;
        elsif new.status = 'closed' then
          -- Cancelamento/encerramento antes de iniciar votação: nunca poderá abrir votação ou ser homologada
          new.voting_started := false;
          new.closed_at := coalesce(new.closed_at, now());
        else
          raise exception 'Batalha pendente só pode transicionar para voting ou closed.';
        end if;
      elsif old.status = 'voting' then
        if new.status in ('closed', 'disputed', 'homologated') then
          new.voting_started := true;
          new.closed_at := coalesce(new.closed_at, now());
        else
          raise exception 'Batalha em votação só pode transicionar para closed, disputed ou homologated.';
        end if;
      elsif old.status = 'closed' then
        if old.voting_started = false then
          raise exception 'Batalha encerrada antes da votação não pode ser reaberta, disputada ou homologada.';
        end if;
        if new.status in ('disputed', 'homologated') then
          new.closed_at := coalesce(old.closed_at, new.closed_at, now());
        else
          raise exception 'Batalha encerrada não pode retornar para pending ou voting.';
        end if;
      elsif old.status = 'disputed' then
        if new.status in ('closed', 'homologated') then
          new.closed_at := coalesce(old.closed_at, new.closed_at, now());
        else
          raise exception 'Batalha em disputa só pode transicionar para closed ou homologated.';
        end if;
      end if;
    else
      -- Validações quando permanece no mesmo status
      if new.status = 'pending' then
        if new.voting_started = true or new.closed_at is not null then
          raise exception 'Batalha pendente não pode receber marcador de início ou encerramento.';
        end if;
      elsif new.status = 'voting' then
        if new.closed_at is not null then
          raise exception 'Batalha em votação não pode receber data de encerramento sem alterar status.';
        end if;
        new.voting_started := true;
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

revoke all on function public.guard_arena_battle_changes() from public;

create index if not exists idx_arena_battles_status_voting_ends
  on public.arena_battles (status, voting_ends_at);
create index if not exists idx_arena_battles_competition_status
  on public.arena_battles (competition_id, status);

-- ============================================================================
-- 6. PUBLIC.ARENA_VOTES — CANDIDATO VÁLIDO E JANELA TEMPORAL (1X1 E COMPETIÇÃO)
-- ============================================================================

alter table public.arena_votes enable row level security;

revoke all on public.arena_votes from authenticated, anon, public;
grant select on public.arena_votes to authenticated;
grant insert (battle_id, voter_id, voted_for_profile_id) on public.arena_votes to authenticated;

drop policy if exists "Apenas verificados votam sem auto-voto" on public.arena_votes;
drop policy if exists "Usuário vê próprios votos" on public.arena_votes;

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

revoke all on function public.guard_arena_vote_insert() from public;

-- ============================================================================
-- 7. BLOQUEIO DE TRUNCATE E PRIVILÉGIOS HERDADOS NAS DEMAIS TABELAS
-- ============================================================================

-- Remove privilégios perigosos herdados (TRUNCATE/REFERENCES/TRIGGER) que ignoram RLS
revoke truncate, references, trigger on
  public.vehicles,
  public.vehicle_history,
  public.posts,
  public.post_likes,
  public.post_saves,
  public.post_shares,
  public.follows,
  public.moderation_reports,
  public.club_members
from authenticated, anon, public;

-- Tabelas exclusivamente de leitura pública ou restritas ao servidor (service_role)
revoke all on public.arena_points_ledger from authenticated, anon, public;
grant select on public.arena_points_ledger to anon, authenticated;

revoke all on public.clubs from authenticated, anon, public;
grant select on public.clubs to anon, authenticated;

revoke all on public.events from authenticated, anon, public;
grant select on public.events to anon, authenticated;

revoke all on public.pro_subscriptions from authenticated, anon, public;
revoke all on public.audit_logs from authenticated, anon, public;
