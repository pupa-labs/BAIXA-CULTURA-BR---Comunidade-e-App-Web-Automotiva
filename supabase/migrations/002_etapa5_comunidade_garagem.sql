-- BAIXA CULTURA BR — Migração 002 (Etapa 5: Comunidade e Minha Garagem)
-- Versão auditada e endurecida (evolução incremental sobre 001_initial_schema.sql)
-- Cobre:
--   1. Saneamento não destrutivo de dados legados
--   2. Evolução de posts, post_comments, vehicles e moderation_reports
--   3. Novas tabelas: post_saves, post_shares, follows e vehicle_history
--   4. Privilégios por coluna (REVOKE/GRANT) impedindo escrita direta em contadores/campos de sistema
--   5. Funções e triggers (SECURITY INVOKER para validações, SECURITY DEFINER apenas para contadores atômicos)
--   6. Proteção integral da BC ARENA (bloqueio de exclusão/alteração técnica em batalhas ativas)
--   7. Endurecimento completo das políticas RLS (incluindo SELECT explícito da Garagem e bloqueio a anon)
--   8. Proteção contra denúncias duplicadas e índices de performance
--   9. Buckets privados/controlados no Supabase Storage (avatars público; vehicle-photos e post-media privados)
--  10. Publicação Realtime idempotente

-- ============================================================================
-- 1. EVOLUÇÃO DE COLUNAS E SANEAMENTO NÃO DESTRUTIVO DE DADOS EXISTENTES
-- ============================================================================

alter table public.posts
  add column if not exists media_type text not null default 'none',
  add column if not exists saves_count integer not null default 0,
  add column if not exists shares_count integer not null default 0,
  add column if not exists updated_at timestamptz not null default now();

alter table public.post_comments
  add column if not exists updated_at timestamptz not null default now();

-- Saneamento não destrutivo em public.posts
update public.posts
set
  media_urls = case
    when media_urls is null or jsonb_typeof(media_urls) <> 'array' then '[]'::jsonb
    else media_urls
  end,
  likes_count = greatest(0, coalesce(likes_count, 0)),
  comments_count = greatest(0, coalesce(comments_count, 0)),
  saves_count = greatest(0, coalesce(saves_count, 0)),
  shares_count = greatest(0, coalesce(shares_count, 0)),
  caption = coalesce(caption, '')
where
  media_urls is null
  or jsonb_typeof(media_urls) <> 'array'
  or likes_count is null or likes_count < 0
  or comments_count is null or comments_count < 0
  or saves_count is null or saves_count < 0
  or shares_count is null or shares_count < 0
  or caption is null;

-- Atualiza media_type de posts legados sem apagar ou sobrescrever mídia existente
update public.posts p
set media_type = case
  when jsonb_array_length(p.media_urls) = 0 then 'none'
  when exists (
    select 1 from jsonb_array_elements_text(p.media_urls) as m(url)
    where m.url ~* '\.(mp4|webm)(\?.*)?$'
  ) and exists (
    select 1 from jsonb_array_elements_text(p.media_urls) as m(url)
    where m.url !~* '\.(mp4|webm)(\?.*)?$'
  ) then 'mixed'
  when exists (
    select 1 from jsonb_array_elements_text(p.media_urls) as m(url)
    where m.url ~* '\.(mp4|webm)(\?.*)?$'
  ) then 'video'
  else 'image'
end
where p.media_type = 'none'
  and jsonb_typeof(p.media_urls) = 'array'
  and jsonb_array_length(p.media_urls) > 0;

-- Saneamento não destrutivo em public.vehicles
update public.vehicles
set photos = '[]'::jsonb
where photos is null
  or jsonb_typeof(photos) <> 'array';

-- Saneamento não destrutivo de denúncias abertas duplicadas antes de criar índice único parcial
do $$
begin
  with ranked_open_reports as (
    select
      id,
      row_number() over (
        partition by reporter_id, lower(trim(target_type)), target_id
        order by created_at desc, id desc
      ) as rn
    from public.moderation_reports
    where status in ('open', 'reviewing')
  )
  update public.moderation_reports mr
  set status = 'dismissed'
  from ranked_open_reports r
  where mr.id = r.id
    and r.rn > 1;
end
$$;

-- Constraints estruturais seguras (limites de comprimento/tamanho antigos usam NOT VALID + triggers para nunca abortar migração em dados legados)
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_posts_media_type' and conrelid = 'public.posts'::regclass
  ) then
    alter table public.posts
      add constraint chk_posts_media_type
      check (media_type in ('none', 'image', 'video', 'mixed'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_posts_non_negative_counters' and conrelid = 'public.posts'::regclass
  ) then
    alter table public.posts
      add constraint chk_posts_non_negative_counters
      check (
        likes_count >= 0
        and comments_count >= 0
        and saves_count >= 0
        and shares_count >= 0
      );
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_posts_media_urls_is_array' and conrelid = 'public.posts'::regclass
  ) then
    alter table public.posts
      add constraint chk_posts_media_urls_is_array
      check (jsonb_typeof(media_urls) = 'array');
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_vehicles_photos_is_array' and conrelid = 'public.vehicles'::regclass
  ) then
    alter table public.vehicles
      add constraint chk_vehicles_photos_is_array
      check (jsonb_typeof(photos) = 'array');
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_post_comments_content_length' and conrelid = 'public.post_comments'::regclass
  ) then
    alter table public.post_comments
      add constraint chk_post_comments_content_length
      check (char_length(trim(content)) between 1 and 1000) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_moderation_reports_target_type' and conrelid = 'public.moderation_reports'::regclass
  ) then
    alter table public.moderation_reports
      add constraint chk_moderation_reports_target_type
      check (target_type in ('post', 'comment', 'vehicle', 'profile', 'listing', 'club', 'event')) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'chk_moderation_reports_reason_length' and conrelid = 'public.moderation_reports'::regclass
  ) then
    alter table public.moderation_reports
      add constraint chk_moderation_reports_reason_length
      check (char_length(trim(reason)) between 3 and 500) not valid;
  end if;
end
$$;

-- ============================================================================
-- 2. NOVAS TABELAS DA ETAPA 5 (post_saves, post_shares, follows, vehicle_history)
-- ============================================================================

create table if not exists public.post_saves (
  post_id uuid not null references public.posts(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, profile_id)
);

create table if not exists public.post_shares (
  post_id uuid not null references public.posts(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  share_channel text not null default 'link' check (share_channel in ('link', 'native', 'internal')),
  created_at timestamptz not null default now(),
  primary key (post_id, profile_id)
);

create table if not exists public.follows (
  follower_id uuid not null references public.profiles(id) on delete cascade,
  following_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (follower_id, following_id),
  constraint chk_follows_no_self check (follower_id <> following_id)
);

create table if not exists public.vehicle_history (
  id uuid primary key default gen_random_uuid(),
  vehicle_id uuid not null references public.vehicles(id) on delete cascade,
  owner_id uuid not null references public.profiles(id) on delete cascade,
  entry_type text not null default 'projeto' check (
    entry_type in ('projeto', 'manutencao', 'upgrade', 'evento', 'premiacao', 'outro')
  ),
  title text not null check (char_length(trim(title)) between 2 and 120),
  description text not null default '' check (char_length(description) <= 1000),
  event_date date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ============================================================================
-- 3. FUNÇÕES E TRIGGERS (SEM VARIÁVEL DE SESSÃO INSEGURA)
-- ============================================================================

-- Remove RPC anterior que permitia chamadas anônimas e incrementos ilimitados
drop function if exists public.increment_post_share(uuid);

-- 3.1 Garagem e BC ARENA (SECURITY INVOKER: current_user reflete o chamador real)
create or replace function public.guard_vehicle_changes()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  is_server_context boolean;
  has_active_battle boolean;
begin
  is_server_context :=
    coalesce(current_setting('request.jwt.claim.role', true), '') = 'service_role'
    or current_user not in ('authenticated', 'anon');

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

drop trigger if exists trg_guard_vehicle_changes on public.vehicles;
create trigger trg_guard_vehicle_changes
  before insert or update or delete on public.vehicles
  for each row
  execute function public.guard_vehicle_changes();

-- 3.2 Histórico de Veículo (SECURITY INVOKER)
create or replace function public.validate_vehicle_history_ownership()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  if not exists (
    select 1
    from public.vehicles v
    where v.id = new.vehicle_id
      and v.owner_id = new.owner_id
  ) then
    raise exception 'Apenas o proprietário do veículo pode registrar ou alterar o histórico na Garagem.';
  end if;

  if tg_op = 'UPDATE' then
    if new.vehicle_id is distinct from old.vehicle_id or new.owner_id is distinct from old.owner_id then
      raise exception 'Não é permitido alterar o veículo ou o proprietário de um registro de histórico.';
    end if;
    new.updated_at := now();
  end if;

  return new;
end;
$$;

drop trigger if exists trg_validate_vehicle_history_ownership on public.vehicle_history;
create trigger trg_validate_vehicle_history_ownership
  before insert or update on public.vehicle_history
  for each row
  execute function public.validate_vehicle_history_ownership();

-- 3.3 Posts: valida propriedade do veículo, normaliza inserção e protege contadores/status
-- SECURITY INVOKER garante que current_user seja 'authenticated'/'anon' em chamadas diretas do cliente
-- e 'postgres' (com pg_trigger_depth() > 1) apenas quando chamado pelas triggers SECURITY DEFINER dos contadores.
create or replace function public.protect_and_validate_post()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  is_server_context boolean;
  is_internal_counter_trigger boolean;
begin
  is_server_context :=
    coalesce(current_setting('request.jwt.claim.role', true), '') = 'service_role'
    or current_user not in ('authenticated', 'anon');

  is_internal_counter_trigger :=
    tg_op = 'UPDATE'
    and pg_trigger_depth() > 1
    and current_user not in ('authenticated', 'anon');

  -- Atualizações atômicas vindas exclusivamente dos triggers de contadores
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

drop trigger if exists trg_protect_and_validate_post on public.posts;
create trigger trg_protect_and_validate_post
  before insert or update on public.posts
  for each row
  execute function public.protect_and_validate_post();

-- 3.4 Comentários: integridade de autoria, publicação ativa e tamanho (SECURITY INVOKER)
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

  if tg_op = 'INSERT' then
    if not exists (
      select 1 from public.posts p
      where p.id = new.post_id
        and p.status = 'active'
    ) then
      raise exception 'Não é possível comentar em uma publicação indisponível.';
    end if;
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

-- 3.5 Denúncias: normalização e garantia de estado inicial seguro (SECURITY INVOKER)
create or replace function public.guard_moderation_report_insert()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
begin
  new.target_type := lower(trim(coalesce(new.target_type, '')));
  new.reason := trim(coalesce(new.reason, ''));

  if new.target_type not in ('post', 'comment', 'vehicle', 'profile', 'listing', 'club', 'event') then
    raise exception 'Tipo de alvo inválido para denúncia.';
  end if;

  if char_length(new.reason) not between 3 and 500 then
    raise exception 'O motivo da denúncia deve ter entre 3 e 500 caracteres.';
  end if;

  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role'
     and current_user in ('authenticated', 'anon') then
    new.status := 'open';
    new.reviewed_by := null;
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_moderation_report_insert on public.moderation_reports;
create trigger trg_guard_moderation_report_insert
  before insert on public.moderation_reports
  for each row
  execute function public.guard_moderation_report_insert();

-- 3.6 Compartilhamentos: limite de frequência anti-abuso (SECURITY INVOKER)
create or replace function public.guard_post_share_insert()
returns trigger
language plpgsql
security invoker
set search_path = public
as $$
declare
  recent_shares_count integer;
begin
  if not exists (
    select 1 from public.posts p
    where p.id = new.post_id
      and p.status = 'active'
  ) then
    raise exception 'Não é possível compartilhar uma publicação indisponível.';
  end if;

  select count(*)
  into recent_shares_count
  from public.post_shares ps
  where ps.profile_id = new.profile_id
    and ps.created_at >= now() - interval '5 minutes';

  if recent_shares_count >= 20 then
    raise exception 'Limite temporário de compartilhamentos atingido. Aguarde alguns minutos.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_guard_post_share_insert on public.post_shares;
create trigger trg_guard_post_share_insert
  before insert on public.post_shares
  for each row
  execute function public.guard_post_share_insert();

-- 3.7 Triggers atômicos de contadores (exclusivamente SECURITY DEFINER com search_path restrito)
create or replace function public.sync_post_likes_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.posts
    set likes_count = likes_count + 1
    where id = new.post_id;
  elsif tg_op = 'DELETE' then
    update public.posts
    set likes_count = greatest(0, likes_count - 1)
    where id = old.post_id;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_sync_post_likes_count on public.post_likes;
create trigger trg_sync_post_likes_count
  after insert or delete on public.post_likes
  for each row
  execute function public.sync_post_likes_count();

create or replace function public.sync_post_comments_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.posts
    set comments_count = comments_count + 1
    where id = new.post_id;
  elsif tg_op = 'DELETE' then
    update public.posts
    set comments_count = greatest(0, comments_count - 1)
    where id = old.post_id;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_sync_post_comments_count on public.post_comments;
create trigger trg_sync_post_comments_count
  after insert or delete on public.post_comments
  for each row
  execute function public.sync_post_comments_count();

create or replace function public.sync_post_saves_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.posts
    set saves_count = saves_count + 1
    where id = new.post_id;
  elsif tg_op = 'DELETE' then
    update public.posts
    set saves_count = greatest(0, saves_count - 1)
    where id = old.post_id;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_sync_post_saves_count on public.post_saves;
create trigger trg_sync_post_saves_count
  after insert or delete on public.post_saves
  for each row
  execute function public.sync_post_saves_count();

create or replace function public.sync_post_shares_count()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    update public.posts
    set shares_count = shares_count + 1
    where id = new.post_id;
  elsif tg_op = 'DELETE' then
    update public.posts
    set shares_count = greatest(0, shares_count - 1)
    where id = old.post_id;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_sync_post_shares_count on public.post_shares;
create trigger trg_sync_post_shares_count
  after insert or delete on public.post_shares
  for each row
  execute function public.sync_post_shares_count();

-- 3.8 RPC idempotente de compartilhamento (SECURITY INVOKER, apenas authenticated)
create or replace function public.register_post_share(
  target_post_id uuid,
  target_channel text default 'link'
)
returns table (
  shares_count integer,
  recorded boolean
)
language plpgsql
security invoker
set search_path = public
as $$
declare
  v_user_id uuid;
  v_channel text;
  v_inserted_count integer;
  v_total_shares integer;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'Autenticação obrigatória para registrar compartilhamento.';
  end if;

  v_channel := lower(trim(coalesce(target_channel, 'link')));
  if v_channel not in ('link', 'native', 'internal') then
    raise exception 'Canal de compartilhamento inválido.';
  end if;

  if not exists (
    select 1 from public.posts p
    where p.id = target_post_id
      and p.status = 'active'
  ) then
    raise exception 'Publicação ativa não encontrada para compartilhamento.';
  end if;

  if exists (
    select 1 from public.post_shares ps
    where ps.post_id = target_post_id
      and ps.profile_id = v_user_id
  ) then
    select p.shares_count into v_total_shares
    from public.posts p
    where p.id = target_post_id;
    return query select coalesce(v_total_shares, 0), false;
    return;
  end if;

  insert into public.post_shares (post_id, profile_id, share_channel)
  values (target_post_id, v_user_id, v_channel)
  on conflict (post_id, profile_id) do nothing;

  get diagnostics v_inserted_count = row_count;

  select p.shares_count
  into v_total_shares
  from public.posts p
  where p.id = target_post_id;

  return query select coalesce(v_total_shares, 0), (v_inserted_count > 0);
end;
$$;

-- Restrição rigorosa de privilégios de execução das funções
revoke all on function public.guard_vehicle_changes() from public;
revoke all on function public.validate_vehicle_history_ownership() from public;
revoke all on function public.protect_and_validate_post() from public;
revoke all on function public.guard_post_comment_changes() from public;
revoke all on function public.guard_moderation_report_insert() from public;
revoke all on function public.guard_post_share_insert() from public;
revoke all on function public.sync_post_likes_count() from public;
revoke all on function public.sync_post_comments_count() from public;
revoke all on function public.sync_post_saves_count() from public;
revoke all on function public.sync_post_shares_count() from public;
revoke all on function public.register_post_share(uuid, text) from public, anon;
grant execute on function public.register_post_share(uuid, text) to authenticated;

-- Reconciliação inicial não destrutiva de contadores caso a migração 001 já tivesse registros
update public.posts p
set
  likes_count = (select count(*) from public.post_likes pl where pl.post_id = p.id),
  comments_count = (select count(*) from public.post_comments pc where pc.post_id = p.id),
  saves_count = (select count(*) from public.post_saves ps where ps.post_id = p.id),
  shares_count = (select count(*) from public.post_shares sh where sh.post_id = p.id)
where
  p.likes_count is distinct from (select count(*)::integer from public.post_likes pl where pl.post_id = p.id)
  or p.comments_count is distinct from (select count(*)::integer from public.post_comments pc where pc.post_id = p.id)
  or p.saves_count is distinct from (select count(*)::integer from public.post_saves ps where ps.post_id = p.id)
  or p.shares_count is distinct from (select count(*)::integer from public.post_shares sh where sh.post_id = p.id);

-- ============================================================================
-- 4. PRIVILÉGIOS POR COLUNA (BLOQUEIO NO MOTOR SQL CONTRA ALTERAÇÃO DE CONTADORES)
-- ============================================================================

-- 4.1 posts
revoke insert, update, delete on public.posts from authenticated, anon, public;
grant select on public.posts to anon, authenticated;
grant insert (author_id, vehicle_id, club_id, caption, media_urls, media_type, hashtags)
  on public.posts to authenticated;
grant update (vehicle_id, club_id, caption, media_urls, media_type, hashtags, status)
  on public.posts to authenticated;
grant delete on public.posts to authenticated;

-- 4.2 vehicles
revoke insert, update, delete on public.vehicles from authenticated, anon, public;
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

-- 4.3 vehicle_history
revoke insert, update, delete on public.vehicle_history from authenticated, anon, public;
grant select on public.vehicle_history to anon, authenticated;
grant insert (vehicle_id, owner_id, entry_type, title, description, event_date)
  on public.vehicle_history to authenticated;
grant update (entry_type, title, description, event_date)
  on public.vehicle_history to authenticated;
grant delete on public.vehicle_history to authenticated;

-- 4.4 post_comments
revoke insert, update, delete on public.post_comments from authenticated, anon, public;
grant select on public.post_comments to anon, authenticated;
grant insert (post_id, author_id, content) on public.post_comments to authenticated;
grant update (content) on public.post_comments to authenticated;
grant delete on public.post_comments to authenticated;

-- 4.5 post_likes, post_saves, post_shares e follows
revoke insert, update, delete on public.post_likes from authenticated, anon, public;
grant select on public.post_likes to anon, authenticated;
grant insert (post_id, profile_id) on public.post_likes to authenticated;
grant delete on public.post_likes to authenticated;

revoke all on public.post_saves from anon, public;
grant select, delete on public.post_saves to authenticated;
grant insert (post_id, profile_id) on public.post_saves to authenticated;

revoke all on public.post_shares from anon, public;
grant select on public.post_shares to authenticated;
grant insert (post_id, profile_id, share_channel) on public.post_shares to authenticated;

revoke insert, update, delete on public.follows from authenticated, anon, public;
grant select on public.follows to anon, authenticated;
grant insert (follower_id, following_id) on public.follows to authenticated;
grant delete on public.follows to authenticated;

-- 4.6 moderation_reports (anon sem acesso; authenticated apenas insere em nome próprio e lê as próprias)
revoke all on public.moderation_reports from anon, public;
grant select on public.moderation_reports to authenticated;
grant insert (reporter_id, target_type, target_id, reason) on public.moderation_reports to authenticated;

-- ============================================================================
-- 5. ENDURECIMENTO COMPLETO DAS POLÍTICAS RLS
-- ============================================================================

alter table public.post_saves enable row level security;
alter table public.post_shares enable row level security;
alter table public.follows enable row level security;
alter table public.vehicle_history enable row level security;

-- 5.1 vehicles (SELECT explícito separado entre público publicado e dono autenticado)
drop policy if exists "Veículos publicados visíveis" on public.vehicles;
drop policy if exists "Veículos publicados são visíveis ao público" on public.vehicles;
drop policy if exists "Dono visualiza todos os próprios veículos" on public.vehicles;
drop policy if exists "Dono gerencia próprios veículos" on public.vehicles;
drop policy if exists "Dono cadastra próprio veículo" on public.vehicles;
drop policy if exists "Dono atualiza próprio veículo" on public.vehicles;
drop policy if exists "Dono exclui próprio veículo" on public.vehicles;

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

-- 5.2 vehicle_history (herda rigorosamente a visibilidade do veículo)
drop policy if exists "Histórico visível conforme publicação do veículo" on public.vehicle_history;
drop policy if exists "Histórico público de veículos publicados" on public.vehicle_history;
drop policy if exists "Dono visualiza histórico dos próprios veículos" on public.vehicle_history;
drop policy if exists "Dono insere histórico do veículo" on public.vehicle_history;
drop policy if exists "Dono atualiza histórico do veículo" on public.vehicle_history;
drop policy if exists "Dono exclui histórico do veículo" on public.vehicle_history;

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

-- 5.3 posts
drop policy if exists "Posts ativos visíveis" on public.posts;
drop policy if exists "Posts ativos ou ocultos do próprio autor visíveis" on public.posts;
drop policy if exists "Posts ativos são visíveis ao público" on public.posts;
drop policy if exists "Autor visualiza próprios posts ocultos" on public.posts;
drop policy if exists "Autor cria e gerencia posts" on public.posts;
drop policy if exists "Autor cria publicação" on public.posts;
drop policy if exists "Autor atualiza própria publicação" on public.posts;
drop policy if exists "Autor exclui própria publicação" on public.posts;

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

-- 5.4 post_likes (leitura condicionada a post visível; INSERT em post ativo; sem UPDATE)
drop policy if exists "Curtidas visíveis" on public.post_likes;
drop policy if exists "Curtidas de posts visíveis" on public.post_likes;
drop policy if exists "Usuário curte e descurte" on public.post_likes;
drop policy if exists "Usuário curte publicação ativa" on public.post_likes;
drop policy if exists "Usuário remove própria curtida" on public.post_likes;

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

-- 5.5 post_comments
drop policy if exists "Comentários visíveis" on public.post_comments;
drop policy if exists "Autor gerencia comentários" on public.post_comments;
drop policy if exists "Comentários de posts visíveis" on public.post_comments;
drop policy if exists "Usuário comenta publicação ativa" on public.post_comments;
drop policy if exists "Autor edita próprio comentário" on public.post_comments;
drop policy if exists "Autor do comentário ou do post exclui comentário" on public.post_comments;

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
  using (auth.uid() = author_id)
  with check (auth.uid() = author_id);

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

-- 5.6 post_saves (estritamente privado ao usuário autenticado)
drop policy if exists "Usuário visualiza próprios salvamentos" on public.post_saves;
drop policy if exists "Usuário salva publicação ativa" on public.post_saves;
drop policy if exists "Usuário remove próprio salvamento" on public.post_saves;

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

-- 5.7 post_shares (registro individual privado ao usuário autenticado; contagem pública via posts.shares_count)
drop policy if exists "Usuário visualiza próprios compartilhamentos" on public.post_shares;
drop policy if exists "Usuário registra compartilhamento em post ativo" on public.post_shares;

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

-- 5.8 follows
drop policy if exists "Seguidores visíveis publicamente" on public.follows;
drop policy if exists "Usuário segue outro membro" on public.follows;
drop policy if exists "Usuário deixa de seguir" on public.follows;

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

-- 5.9 moderation_reports (substitui policies da 001 garantindo escopo exclusivo authenticated)
drop policy if exists "Usuário envia denúncia" on public.moderation_reports;
drop policy if exists "Usuário vê próprias denúncias" on public.moderation_reports;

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

-- ============================================================================
-- 6. PROTEÇÃO CONTRA DENÚNCIAS DUPLICADAS E ÍNDICES DE PERFORMANCE
-- ============================================================================

create unique index if not exists idx_moderation_reports_unique_open
  on public.moderation_reports (reporter_id, target_type, target_id)
  where status in ('open', 'reviewing');

create index if not exists idx_moderation_reports_status_created
  on public.moderation_reports (status, created_at desc);

create index if not exists idx_posts_status_created_at
  on public.posts (status, created_at desc);

create index if not exists idx_posts_author_created_at
  on public.posts (author_id, created_at desc);

create index if not exists idx_posts_vehicle_id
  on public.posts (vehicle_id)
  where vehicle_id is not null;

create index if not exists idx_posts_hashtags_gin
  on public.posts using gin (hashtags);

create index if not exists idx_post_comments_post_created_at
  on public.post_comments (post_id, created_at asc);

create index if not exists idx_post_saves_profile_created_at
  on public.post_saves (profile_id, created_at desc);

create index if not exists idx_post_shares_profile_created_at
  on public.post_shares (profile_id, created_at desc);

create index if not exists idx_follows_following_id
  on public.follows (following_id);

create index if not exists idx_vehicles_owner_published
  on public.vehicles (owner_id, is_published, created_at desc);

create index if not exists idx_vehicle_history_vehicle_date
  on public.vehicle_history (vehicle_id, event_date desc, created_at desc);

create index if not exists idx_profiles_username_lower
  on public.profiles (lower(username));

-- ============================================================================
-- 7. SUPABASE STORAGE BUCKETS E POLÍTICAS DE PRIVACIDADE
-- ============================================================================
-- Estratégia de privacidade:
--   - 'avatars': public = true (perfis são públicos; escrita isolada em ${auth.uid()}/...)
--   - 'vehicle-photos': public = false (impede acesso via /object/public/ a veículos privados;
--     acesso por URL assinada emitida apenas quando vehicles.is_published = true ou owner_id = auth.uid())
--   - 'post-media': public = false (impede exposição direta de mídias de posts ocultos/removidos;
--     acesso por URL assinada emitida apenas para posts status = 'active' ou autor)

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  (
    'avatars',
    'avatars',
    true,
    5242880,
    array['image/jpeg', 'image/png', 'image/webp']
  ),
  (
    'vehicle-photos',
    'vehicle-photos',
    false,
    10485760,
    array['image/jpeg', 'image/png', 'image/webp']
  ),
  (
    'post-media',
    'post-media',
    false,
    52428800,
    array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm']
  )
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Leitura pública de mídias da comunidade e garagem" on storage.objects;
drop policy if exists "Upload autenticado na pasta do próprio usuário" on storage.objects;
drop policy if exists "Atualização autenticada das próprias mídias" on storage.objects;
drop policy if exists "Exclusão autenticada das próprias mídias" on storage.objects;
drop policy if exists "Leitura pública de avatares" on storage.objects;
drop policy if exists "Leitura controlada de fotos de veículos publicados ou do dono" on storage.objects;
drop policy if exists "Leitura controlada de mídias de posts ativos ou do autor" on storage.objects;
drop policy if exists "Upload autenticado de avatares na própria pasta" on storage.objects;
drop policy if exists "Upload autenticado de fotos de veículo do próprio dono" on storage.objects;
drop policy if exists "Upload autenticado de mídias de post na própria pasta" on storage.objects;
drop policy if exists "Atualização autenticada apenas pelo proprietário do arquivo" on storage.objects;
drop policy if exists "Exclusão autenticada apenas pelo proprietário do arquivo" on storage.objects;

-- SELECT
create policy "Leitura pública de avatares"
  on storage.objects for select
  using (bucket_id = 'avatars');

create policy "Leitura controlada de fotos de veículos publicados ou do dono"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'vehicle-photos'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or exists (
        select 1
        from public.vehicles v
        where v.id::text = (storage.foldername(name))[2]
          and v.owner_id::text = (storage.foldername(name))[1]
          and v.is_published = true
      )
    )
  );

create policy "Leitura controlada de mídias de posts ativos ou do autor"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'post-media'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or exists (
        select 1
        from public.posts p
        where p.status = 'active'
          and p.author_id::text = (storage.foldername(name))[1]
          and exists (
            select 1
            from jsonb_array_elements_text(p.media_urls) as m(val)
            where m.val = name or right(m.val, length(name) + 1) = '/' || name
          )
      )
    )
  );

-- INSERT (estrutura obrigatória por pasta do usuário)
create policy "Upload autenticado de avatares na própria pasta"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
    and array_length(storage.foldername(name), 1) >= 1
  );

create policy "Upload autenticado de fotos de veículo do próprio dono"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'vehicle-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
    and array_length(storage.foldername(name), 1) >= 2
    and exists (
      select 1
      from public.vehicles v
      where v.id::text = (storage.foldername(name))[2]
        and v.owner_id = auth.uid()
    )
  );

create policy "Upload autenticado de mídias de post na própria pasta"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'post-media'
    and (storage.foldername(name))[1] = auth.uid()::text
    and array_length(storage.foldername(name), 1) >= 2
  );

-- UPDATE / DELETE (apenas proprietário real do objeto e na própria pasta)
create policy "Atualização autenticada apenas pelo proprietário do arquivo"
  on storage.objects for update
  to authenticated
  using (
    bucket_id in ('avatars', 'vehicle-photos', 'post-media')
    and (storage.foldername(name))[1] = auth.uid()::text
    and owner = auth.uid()
  )
  with check (
    bucket_id in ('avatars', 'vehicle-photos', 'post-media')
    and (storage.foldername(name))[1] = auth.uid()::text
    and owner = auth.uid()
  );

create policy "Exclusão autenticada apenas pelo proprietário do arquivo"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id in ('avatars', 'vehicle-photos', 'post-media')
    and (storage.foldername(name))[1] = auth.uid()::text
    and owner = auth.uid()
  );

-- ============================================================================
-- 8. PUBLICAÇÃO REALTIME (Idempotente)
-- ============================================================================

do $$
declare
  tbl text;
  tables_to_add text[] := array[
    'post_likes',
    'post_comments',
    'post_saves',
    'post_shares',
    'follows',
    'vehicle_history'
  ];
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach tbl in array tables_to_add loop
      if not exists (
        select 1
        from pg_publication_tables
        where pubname = 'supabase_realtime'
          and schemaname = 'public'
          and tablename = tbl
      ) then
        execute format('alter publication supabase_realtime add table public.%I', tbl);
      end if;
    end loop;
  end if;
end
$$;
