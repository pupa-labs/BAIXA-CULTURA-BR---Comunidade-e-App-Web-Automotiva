import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { normalizePagination } from '../src/lib/domainRules.ts';

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const anonKey = process.env.VITE_SUPABASE_ANON_KEY || '';

export function isServerSupabaseConfigured(): boolean {
  return Boolean(supabaseUrl.trim() && serviceRoleKey.trim());
}

export function isClientSupabaseConfigured(): boolean {
  return Boolean((process.env.VITE_SUPABASE_URL || '').trim() && anonKey.trim());
}

let cachedAdminClient: SupabaseClient | null = null;

export function getServerSupabaseAdmin(): SupabaseClient | null {
  if (!isServerSupabaseConfigured()) {
    return null;
  }
  if (!cachedAdminClient) {
    cachedAdminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: {
        autoRefreshToken: false,
        persistSession: false,
      },
    });
  }
  return cachedAdminClient;
}

export function createUserScopedSupabaseClient(accessToken: string): SupabaseClient | null {
  const effectiveAnonKey = (process.env.SUPABASE_ANON_KEY || anonKey).trim();
  if (!supabaseUrl.trim() || !effectiveAnonKey || !accessToken.trim()) {
    return null;
  }
  return createClient(supabaseUrl, effectiveAnonKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
    global: {
      headers: {
        Authorization: `Bearer ${accessToken.trim()}`,
      },
    },
  });
}

export interface PlatformCounts {
  users: number;
  proUsers: number;
  vehicles: number;
  posts: number;
  listings: number;
  events: number;
  clubs: number;
  competitions: number;
  reportsOpen: number;
}

export interface PlatformOverviewResponse {
  configured: boolean;
  clientConfigured: boolean;
  counts: PlatformCounts | null;
  recentAudit: Array<{
    id: string;
    action: string;
    target_type: string | null;
    created_at: string;
  }>;
}

export async function verifyAdminRequest(authHeader: string | undefined): Promise<{
  authorized: boolean;
  httpStatus: 200 | 401 | 403;
  reason?: string;
  userId?: string;
  role?: string;
}> {
  const admin = getServerSupabaseAdmin();
  if (!admin) {
    return {
      authorized: false,
      httpStatus: 401,
      reason: 'Supabase não configurado no servidor.',
    };
  }
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return {
      authorized: false,
      httpStatus: 401,
      reason: 'Sessão administrativa ausente. Entre com uma conta autorizada.',
    };
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    return {
      authorized: false,
      httpStatus: 401,
      reason: 'Token de autenticação inválido.',
    };
  }

  const { data: userData, error: authError } = await admin.auth.getUser(token);
  if (authError || !userData?.user) {
    return {
      authorized: false,
      httpStatus: 401,
      reason: 'Sessão inválida ou expirada.',
    };
  }

  const { data: profile, error: profileError } = await admin
    .from('profiles')
    .select('role')
    .eq('id', userData.user.id)
    .maybeSingle();

  if (profileError || !profile) {
    return {
      authorized: false,
      httpStatus: 403,
      reason: 'Perfil administrativo não encontrado.',
    };
  }

  if (profile.role !== 'admin' && profile.role !== 'super_admin') {
    return {
      authorized: false,
      httpStatus: 403,
      reason: 'Acesso restrito a administradores.',
    };
  }

  return {
    authorized: true,
    httpStatus: 200,
    userId: userData.user.id,
    role: profile.role,
  };
}

export async function fetchRealPlatformOverview(): Promise<PlatformOverviewResponse> {
  const admin = getServerSupabaseAdmin();
  if (!admin) {
    return {
      configured: false,
      clientConfigured: isClientSupabaseConfigured(),
      counts: null,
      recentAudit: [],
    };
  }

  const [
    usersRes,
    proRes,
    vehiclesRes,
    postsRes,
    listingsRes,
    eventsRes,
    clubsRes,
    competitionsRes,
    reportsRes,
    auditRes,
  ] = await Promise.all([
    admin.from('profiles').select('id', { count: 'exact', head: true }),
    admin.from('profiles').select('id', { count: 'exact', head: true }).eq('is_pro', true),
    admin.from('vehicles').select('id', { count: 'exact', head: true }),
    admin.from('posts').select('id', { count: 'exact', head: true }),
    admin.from('marketplace_listings').select('id', { count: 'exact', head: true }),
    admin.from('events').select('id', { count: 'exact', head: true }),
    admin.from('clubs').select('id', { count: 'exact', head: true }),
    admin.from('arena_competitions').select('id', { count: 'exact', head: true }),
    admin.from('moderation_reports').select('id', { count: 'exact', head: true }).eq('status', 'open'),
    admin
      .from('audit_logs')
      .select('id, action, target_type, created_at')
      .order('created_at', { ascending: false })
      .limit(8),
  ]);

  return {
    configured: true,
    clientConfigured: isClientSupabaseConfigured(),
    counts: {
      users: usersRes.count ?? 0,
      proUsers: proRes.count ?? 0,
      vehicles: vehiclesRes.count ?? 0,
      posts: postsRes.count ?? 0,
      listings: listingsRes.count ?? 0,
      events: eventsRes.count ?? 0,
      clubs: clubsRes.count ?? 0,
      competitions: competitionsRes.count ?? 0,
      reportsOpen: reportsRes.count ?? 0,
    },
    recentAudit: auditRes.data ?? [],
  };
}

export interface AdminRecordSummary {
  id: string;
  primary: string;
  secondary: string;
  status: string;
  createdAt: string;
}

export interface AdminRecordsPageResult {
  configured: boolean;
  items: AdminRecordSummary[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export async function fetchAdminModuleRecords(params: {
  module: string;
  page?: number;
  pageSize?: number;
  search?: string;
}): Promise<AdminRecordsPageResult> {
  const admin = getServerSupabaseAdmin();
  const { page, pageSize, from, to } = normalizePagination(params.page, params.pageSize);
  if (!admin) {
    return {
      configured: false,
      items: [],
      total: 0,
      page,
      pageSize,
      totalPages: 1,
    };
  }

  const term = (params.search ?? '').trim();

  if (params.module === 'usuarios' || params.module === 'permissoes' || params.module === 'pro') {
    let q = admin
      .from('profiles')
      .select('id, full_name, username, role, is_pro, is_verified, created_at', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);

    if (params.module === 'pro') q = q.eq('is_pro', true);
    if (term) q = q.or(`username.ilike.%${term}%,full_name.ilike.%${term}%`);

    const { data, count, error } = await q;
    if (error) throw error;
    const total = count ?? 0;
    return {
      configured: true,
      items: (data ?? []).map((row) => ({
        id: row.id,
        primary: `${row.full_name} (@${row.username})`,
        secondary: `Perfil: ${row.role}${row.is_verified ? ' · Verificado' : ''}`,
        status: row.is_pro ? 'PRO ativo' : row.role,
        createdAt: row.created_at,
      })),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  if (params.module === 'garagem') {
    let q = admin
      .from('vehicles')
      .select('id, brand, model, year, suspension_type, is_published, created_at', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);
    if (term) q = q.or(`brand.ilike.%${term}%,model.ilike.%${term}%`);
    const { data, count, error } = await q;
    if (error) throw error;
    const total = count ?? 0;
    return {
      configured: true,
      items: (data ?? []).map((row) => ({
        id: row.id,
        primary: `${row.brand} ${row.model} (${row.year})`,
        secondary: `Suspensão: ${row.suspension_type}`,
        status: row.is_published ? 'Publicado' : 'Privado',
        createdAt: row.created_at,
      })),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  if (params.module === 'marketplace') {
    let q = admin
      .from('marketplace_listings')
      .select('id, title, category, price_cents, status, created_at', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);
    if (term) q = q.ilike('title', `%${term}%`);
    const { data, count, error } = await q;
    if (error) throw error;
    const total = count ?? 0;
    return {
      configured: true,
      items: (data ?? []).map((row) => ({
        id: row.id,
        primary: row.title,
        secondary: `${row.category} · ${(Number(row.price_cents) / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`,
        status: row.status,
        createdAt: row.created_at,
      })),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  if (params.module === 'moderacao') {
    let q = admin
      .from('moderation_reports')
      .select('id, target_type, reason, status, created_at', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);
    if (term) q = q.ilike('reason', `%${term}%`);
    const { data, count, error } = await q;
    if (error) throw error;
    const total = count ?? 0;
    return {
      configured: true,
      items: (data ?? []).map((row) => ({
        id: row.id,
        primary: `Denúncia (${row.target_type})`,
        secondary: row.reason,
        status: row.status,
        createdAt: row.created_at,
      })),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  if (params.module === 'eventos') {
    let q = admin
      .from('events')
      .select('id, title, city, state, status, created_at', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);
    if (term) q = q.ilike('title', `%${term}%`);
    const { data, count, error } = await q;
    if (error) throw error;
    const total = count ?? 0;
    return {
      configured: true,
      items: (data ?? []).map((row) => ({
        id: row.id,
        primary: row.title,
        secondary: `${row.city} - ${row.state}`,
        status: row.status,
        createdAt: row.created_at,
      })),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  if (params.module === 'clubes') {
    let q = admin
      .from('clubs')
      .select('id, name, scope, region, created_at', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);
    if (term) q = q.ilike('name', `%${term}%`);
    const { data, count, error } = await q;
    if (error) throw error;
    const total = count ?? 0;
    return {
      configured: true,
      items: (data ?? []).map((row) => ({
        id: row.id,
        primary: row.name,
        secondary: `${row.scope} · ${row.region}`,
        status: 'Ativo',
        createdAt: row.created_at,
      })),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  if (params.module === 'pagamentos') {
    let q = admin
      .from('pro_subscriptions')
      .select('id, plan_code, provider, status, created_at', { count: 'exact' })
      .order('created_at', { ascending: false })
      .range(from, to);
    if (term) q = q.ilike('plan_code', `%${term}%`);
    const { data, count, error } = await q;
    if (error) throw error;
    const total = count ?? 0;
    return {
      configured: true,
      items: (data ?? []).map((row) => ({
        id: row.id,
        primary: `Plano ${row.plan_code}`,
        secondary: `Provedor: ${row.provider}`,
        status: row.status,
        createdAt: row.created_at,
      })),
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  // Fallback padrão: audit_logs (Dashboard e Auditoria)
  let q = admin
    .from('audit_logs')
    .select('id, action, target_type, target_id, created_at', { count: 'exact' })
    .order('created_at', { ascending: false })
    .range(from, to);
  if (term) q = q.ilike('action', `%${term}%`);
  const { data, count, error } = await q;
  if (error) throw error;
  const total = count ?? 0;
  return {
    configured: true,
    items: (data ?? []).map((row) => ({
      id: row.id,
      primary: row.action,
      secondary: row.target_type ? `${row.target_type} · ${row.target_id ?? ''}` : 'Sistema',
      status: 'Registrado',
      createdAt: row.created_at,
    })),
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

export async function getArenaConfigFromServer(): Promise<{
  configured: boolean;
  antigosMinAgeYears: number;
}> {
  const admin = getServerSupabaseAdmin();
  if (!admin) {
    return { configured: false, antigosMinAgeYears: 20 };
  }
  const { data } = await admin
    .from('platform_settings')
    .select('value')
    .eq('key', 'arena_config')
    .maybeSingle();

  const rawAge = (data?.value as { antigos_min_age_years?: unknown } | null)?.antigos_min_age_years;
  const parsedAge = typeof rawAge === 'number' && rawAge >= 1 ? rawAge : 20;
  return { configured: true, antigosMinAgeYears: parsedAge };
}

export async function updateArenaConfigOnServer(params: {
  actorId: string;
  antigosMinAgeYears: number;
}): Promise<void> {
  const admin = getServerSupabaseAdmin();
  if (!admin) {
    throw new Error('Supabase não configurado no servidor.');
  }

  const { error: upsertError } = await admin.from('platform_settings').upsert({
    key: 'arena_config',
    value: { antigos_min_age_years: params.antigosMinAgeYears },
    updated_by: params.actorId,
    updated_at: new Date().toISOString(),
  });
  if (upsertError) throw upsertError;

  await admin.from('audit_logs').insert({
    actor_id: params.actorId,
    action: 'update_arena_antigos_min_age',
    target_type: 'platform_settings',
    target_id: 'arena_config',
    metadata: { antigos_min_age_years: params.antigosMinAgeYears },
  });
}
