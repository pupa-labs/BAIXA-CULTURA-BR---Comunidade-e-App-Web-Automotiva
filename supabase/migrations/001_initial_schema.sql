-- BAIXA CULTURA BR — Migração Inicial (Etapa 1 / Fundação)
-- Plataforma Automotiva Nacional — PostgreSQL + RLS + RBAC + Realtime

create extension if not exists "pgcrypto";

-- 1. Perfis de Membros e RBAC
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique,
  full_name text not null,
  bio text default '',
  city text default '',
  state text default 'MG',
  avatar_url text,
  role text not null default 'member' check (role in ('member', 'moderator', 'admin', 'super_admin')),
  is_verified boolean not null default false,
  is_pro boolean not null default false,
  pro_expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. Minha Garagem
create table if not exists public.vehicles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id) on delete cascade,
  brand text not null,
  model text not null,
  year integer not null check (year >= 1900 and year <= 2035),
  version text default '',
  body_style text default '',
  engine text default '',
  suspension_type text not null default 'Rebaixado',
  wheels text default '',
  wheel_diameter_inch integer check (wheel_diameter_inch between 12 and 26),
  modifications text default '',
  preparation text default '',
  description text default '',
  photos jsonb not null default '[]'::jsonb,
  is_published boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 3. Feed / Comunidade
create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  vehicle_id uuid references public.vehicles(id) on delete set null,
  club_id uuid,
  caption text not null,
  media_urls jsonb not null default '[]'::jsonb,
  hashtags text[] not null default '{}',
  likes_count integer not null default 0,
  comments_count integer not null default 0,
  is_featured boolean not null default false,
  status text not null default 'active' check (status in ('active', 'hidden', 'removed')),
  created_at timestamptz not null default now()
);

create table if not exists public.post_likes (
  post_id uuid not null references public.posts(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, profile_id)
);

create table if not exists public.post_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  content text not null,
  created_at timestamptz not null default now()
);

-- 4. Marketplace Automotivo
create table if not exists public.marketplace_listings (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.profiles(id) on delete cascade,
  category text not null check (category in (
    'Rodas', 'Pneus', 'Suspensão', 'Acessórios', 'Peças',
    'Som automotivo', 'Estética', 'Produtos personalizados', 'Veículos', 'Serviços'
  )),
  title text not null,
  description text not null,
  price_cents bigint not null check (price_cents >= 0),
  location_city text not null,
  location_state text not null default 'MG',
  photos jsonb not null default '[]'::jsonb,
  condition text not null default 'Usado',
  is_featured boolean not null default false,
  status text not null default 'active' check (status in ('active', 'paused', 'sold', 'removed')),
  created_at timestamptz not null default now()
);

-- 5. BC ARENA (Competições Oficiais e Livro-Razão de Pontos)
create table if not exists public.arena_competitions (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  competition_type text not null check (competition_type in ('1x1', 'monthly')),
  category text not null,
  wheel_filter text,
  min_vehicle_age_years integer,
  rules_snapshot jsonb not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'draft' check (status in ('draft', 'open', 'voting', 'finished', 'homologated')),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.arena_battles (
  id uuid primary key default gen_random_uuid(),
  competition_id uuid references public.arena_competitions(id) on delete cascade,
  challenger_id uuid not null references public.profiles(id),
  challenger_vehicle_id uuid references public.vehicles(id),
  challenger_photo_url text not null,
  opponent_id uuid not null references public.profiles(id),
  opponent_vehicle_id uuid references public.vehicles(id),
  opponent_photo_url text,
  status text not null default 'pending' check (status in ('pending', 'voting', 'closed', 'homologated', 'disputed')),
  winner_id uuid references public.profiles(id),
  votes_challenger integer not null default 0,
  votes_opponent integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.arena_votes (
  id uuid primary key default gen_random_uuid(),
  battle_id uuid not null references public.arena_battles(id) on delete cascade,
  voter_id uuid not null references public.profiles(id) on delete cascade,
  voted_for_profile_id uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (battle_id, voter_id)
);

create table if not exists public.arena_points_ledger (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  competition_id uuid references public.arena_competitions(id),
  battle_id uuid references public.arena_battles(id),
  points integer not null,
  reason text not null,
  approved_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

-- 6. Eventos e Clubes
create table if not exists public.clubs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references public.profiles(id),
  name text not null unique,
  slug text not null unique,
  description text not null default '',
  rules text not null default '',
  region text not null default 'MG',
  scope text not null default 'Regional',
  avatar_url text,
  created_at timestamptz not null default now()
);

create table if not exists public.club_members (
  club_id uuid not null references public.clubs(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  role text not null default 'member' check (role in ('member', 'moderator', 'admin')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  joined_at timestamptz not null default now(),
  primary key (club_id, profile_id)
);

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  organizer_id uuid not null references public.profiles(id),
  club_id uuid references public.clubs(id) on delete set null,
  title text not null,
  description text not null,
  location_name text not null,
  city text not null,
  state text not null default 'MG',
  starts_at timestamptz not null,
  cover_url text,
  sponsors jsonb not null default '[]'::jsonb,
  qr_checkin_enabled boolean not null default false,
  status text not null default 'published' check (status in ('draft', 'published', 'cancelled', 'finished')),
  created_at timestamptz not null default now()
);

create table if not exists public.event_participants (
  event_id uuid not null references public.events(id) on delete cascade,
  profile_id uuid not null references public.profiles(id) on delete cascade,
  checkin_code text,
  checked_in_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (event_id, profile_id)
);

-- 7. Assinaturas PRO, Moderação e Auditoria Administrativa
create table if not exists public.pro_subscriptions (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete cascade,
  plan_code text not null,
  status text not null check (status in ('pending', 'active', 'cancelled', 'expired')),
  provider text not null default 'mercadopago',
  external_payment_id text unique,
  amount_cents bigint,
  starts_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.moderation_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id),
  target_type text not null,
  target_id uuid not null,
  reason text not null,
  status text not null default 'open' check (status in ('open', 'reviewing', 'resolved', 'dismissed')),
  reviewed_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid references public.profiles(id),
  action text not null,
  target_type text,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- 8. Configurações Administrativas da Plataforma (ex: regras BC ARENA)
create table if not exists public.platform_settings (
  key text primary key,
  value jsonb not null,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

insert into public.platform_settings (key, value)
values ('arena_config', '{"antigos_min_age_years": 20}'::jsonb)
on conflict (key) do nothing;

-- Triggers de segurança e criação automática de perfil
create or replace function public.protect_profile_sensitive_columns()
returns trigger
language plpgsql
security definer
as $$
begin
  if coalesce(current_setting('request.jwt.claim.role', true), '') <> 'service_role' then
    if new.role is distinct from old.role
      or new.is_verified is distinct from old.is_verified
      or new.is_pro is distinct from old.is_pro
      or new.pro_expires_at is distinct from old.pro_expires_at then
      raise exception 'Alteração de privilégios, verificação ou assinatura PRO permitida apenas via servidor.';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_protect_profile_sensitive_columns on public.profiles;
create trigger trg_protect_profile_sensitive_columns
  before update on public.profiles
  for each row
  execute function public.protect_profile_sensitive_columns();

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  base_username text;
begin
  base_username := coalesce(
    nullif(trim(new.raw_user_meta_data->>'username'), ''),
    'piloto_' || left(new.id::text, 8)
  );
  insert into public.profiles (id, username, full_name, city, state)
  values (
    new.id,
    base_username,
    coalesce(nullif(trim(new.raw_user_meta_data->>'full_name'), ''), 'Membro BAIXA CULTURA BR'),
    coalesce(new.raw_user_meta_data->>'city', ''),
    coalesce(nullif(trim(new.raw_user_meta_data->>'state'), ''), 'MG')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();

-- Row Level Security (RLS)
alter table public.profiles enable row level security;
alter table public.vehicles enable row level security;
alter table public.posts enable row level security;
alter table public.post_likes enable row level security;
alter table public.post_comments enable row level security;
alter table public.marketplace_listings enable row level security;
alter table public.arena_competitions enable row level security;
alter table public.arena_battles enable row level security;
alter table public.arena_votes enable row level security;
alter table public.arena_points_ledger enable row level security;
alter table public.clubs enable row level security;
alter table public.club_members enable row level security;
alter table public.events enable row level security;
alter table public.event_participants enable row level security;
alter table public.pro_subscriptions enable row level security;
alter table public.moderation_reports enable row level security;
alter table public.audit_logs enable row level security;
alter table public.platform_settings enable row level security;

-- Políticas de leitura pública controlada e escrita autenticada
create policy "Perfis visíveis publicamente" on public.profiles for select using (true);
create policy "Usuário cria próprio perfil básico" on public.profiles
  for insert with check (
    auth.uid() = id
    and role = 'member'
    and is_verified = false
    and is_pro = false
  );
create policy "Usuário atualiza dados públicos do próprio perfil" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

create policy "Veículos publicados visíveis" on public.vehicles for select using (is_published = true or auth.uid() = owner_id);
create policy "Dono gerencia próprios veículos" on public.vehicles for all using (auth.uid() = owner_id);

create policy "Posts ativos visíveis" on public.posts for select using (status = 'active');
create policy "Autor cria e gerencia posts" on public.posts for all using (auth.uid() = author_id);

create policy "Curtidas visíveis" on public.post_likes for select using (true);
create policy "Usuário curte e descurte" on public.post_likes for all using (auth.uid() = profile_id);

create policy "Comentários visíveis" on public.post_comments for select using (true);
create policy "Autor gerencia comentários" on public.post_comments for all using (auth.uid() = author_id);

create policy "Anúncios ativos visíveis" on public.marketplace_listings for select using (status = 'active' or auth.uid() = seller_id);
create policy "Vendedor gerencia anúncios" on public.marketplace_listings for all using (auth.uid() = seller_id);

create policy "Competições visíveis" on public.arena_competitions for select using (true);
create policy "Batalhas visíveis" on public.arena_battles for select using (true);
create policy "Pontuação oficial visível" on public.arena_points_ledger for select using (true);

-- Votação no BC ARENA: apenas usuários verificados, sem auto-voto, 1 voto por batalha
create policy "Apenas verificados votam sem auto-voto" on public.arena_votes
  for insert with check (
    auth.uid() = voter_id
    and exists (
      select 1 from public.profiles p where p.id = auth.uid() and p.is_verified = true
    )
    and exists (
      select 1 from public.arena_battles b
      where b.id = battle_id
        and b.status = 'voting'
        and b.challenger_id <> auth.uid()
        and b.opponent_id <> auth.uid()
    )
  );

create policy "Eventos publicados visíveis" on public.events for select using (status = 'published' or auth.uid() = organizer_id);
create policy "Participação em eventos" on public.event_participants for all using (auth.uid() = profile_id);

create policy "Clubes visíveis" on public.clubs for select using (true);
create policy "Membros aprovados visíveis" on public.club_members for select using (status = 'approved' or auth.uid() = profile_id);
create policy "Usuário solicita entrada em clube" on public.club_members for insert with check (auth.uid() = profile_id and role = 'member' and status = 'pending');

create policy "Usuário envia denúncia" on public.moderation_reports for insert with check (auth.uid() = reporter_id);
create policy "Usuário vê próprias denúncias" on public.moderation_reports for select using (auth.uid() = reporter_id);

create policy "Configurações públicas de regras visíveis" on public.platform_settings for select using (key = 'arena_config');

-- Realtime
alter publication supabase_realtime add table
  public.profiles,
  public.vehicles,
  public.posts,
  public.marketplace_listings,
  public.arena_competitions,
  public.arena_battles,
  public.arena_votes,
  public.arena_points_ledger,
  public.events,
  public.clubs,
  public.moderation_reports,
  public.audit_logs;
