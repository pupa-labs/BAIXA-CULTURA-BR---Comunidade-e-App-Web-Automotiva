import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertCircle,
  ArrowLeft,
  Bell,
  Calendar,
  Car,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Crown,
  FileBarChart,
  Flag,
  LayoutDashboard,
  Lock,
  Save,
  Search,
  Settings,
  Shield,
  ShoppingBag,
  Trophy,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import { useAuth } from '../contexts/AuthContext';
import { useSupabaseRealtimeSync } from '../hooks/useSupabaseRealtime';
import { ARENA_CATEGORIES } from '../lib/domainRules';

type AdminSectionId =
  | 'dashboard'
  | 'usuarios'
  | 'permissoes'
  | 'pro'
  | 'moderacao'
  | 'garagem'
  | 'marketplace'
  | 'eventos'
  | 'clubes'
  | 'arena'
  | 'pagamentos'
  | 'notificacoes'
  | 'relatorios'
  | 'auditoria'
  | 'configuracoes';

interface AdminNavItem {
  id: AdminSectionId;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  supportsRecords?: boolean;
}

const ADMIN_MODULES: AdminNavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, supportsRecords: true },
  { id: 'usuarios', label: 'Usuários', icon: Users, supportsRecords: true },
  { id: 'permissoes', label: 'Permissões (RBAC)', icon: Shield, supportsRecords: true },
  { id: 'pro', label: 'Assinatura PRO', icon: Crown, supportsRecords: true },
  { id: 'moderacao', label: 'Moderação', icon: Flag, supportsRecords: true },
  { id: 'garagem', label: 'Garagem', icon: Car, supportsRecords: true },
  { id: 'marketplace', label: 'Marketplace', icon: ShoppingBag, supportsRecords: true },
  { id: 'eventos', label: 'Eventos', icon: Calendar, supportsRecords: true },
  { id: 'clubes', label: 'Clubes', icon: Users, supportsRecords: true },
  { id: 'arena', label: 'BC ARENA CONTROL', icon: Trophy },
  { id: 'pagamentos', label: 'Pagamentos', icon: CreditCard, supportsRecords: true },
  { id: 'notificacoes', label: 'Notificações', icon: Bell },
  { id: 'relatorios', label: 'Relatórios', icon: FileBarChart },
  { id: 'auditoria', label: 'Auditoria', icon: Activity, supportsRecords: true },
  { id: 'configuracoes', label: 'Configurações', icon: Settings },
];

export const BaixaControlPage: React.FC = () => {
  const [activeSection, setActiveSection] = useState<AdminSectionId>('dashboard');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [minClassicAge, setMinClassicAge] = useState<number>(20);
  const [arenaMessage, setArenaMessage] = useState<string | null>(null);
  const { session, profile } = useAuth();
  const queryClient = useQueryClient();

  const realtimeState = useSupabaseRealtimeSync({
    channelName: 'baixa-control-realtime',
    tables: [
      'profiles',
      'vehicles',
      'posts',
      'marketplace_listings',
      'events',
      'clubs',
      'arena_competitions',
      'moderation_reports',
      'audit_logs',
    ],
    queryKeys: [['admin-overview'], ['admin-records'], ['admin-arena-config']],
  });

  const {
    data: overview,
    isLoading: loadingOverview,
    isError: overviewError,
  } = useQuery({
    queryKey: ['admin-overview', session?.access_token],
    queryFn: async () => {
      const headers: Record<string, string> = {};
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }
      const res = await fetch('/api/admin/overview', { headers });
      const payload = await res.json();
      return { status: res.status, ...payload } as {
        status: number;
        configured?: boolean;
        requiresSetup?: boolean;
        error?: string;
        operatorRole?: string;
        counts?: {
          users: number;
          proUsers: number;
          vehicles: number;
          posts: number;
          listings: number;
          events: number;
          clubs: number;
          competitions: number;
          reportsOpen: number;
        } | null;
      };
    },
  });

  const currentModuleMeta = ADMIN_MODULES.find((m) => m.id === activeSection);
  const supportsRecords = Boolean(currentModuleMeta?.supportsRecords);

  const {
    data: recordsData,
    isLoading: loadingRecords,
    isError: recordsError,
  } = useQuery({
    queryKey: ['admin-records', activeSection, page, search, session?.access_token],
    queryFn: async () => {
      const headers: Record<string, string> = {};
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }
      const qs = new URLSearchParams({
        module: activeSection,
        page: String(page),
        pageSize: '10',
        search: search.trim(),
      });
      const res = await fetch(`/api/admin/records?${qs.toString()}`, { headers });
      const payload = await res.json();
      return { status: res.status, ...payload } as {
        status: number;
        configured?: boolean;
        requiresSetup?: boolean;
        error?: string;
        items?: Array<{
          id: string;
          primary: string;
          secondary: string;
          status: string;
          createdAt: string;
        }>;
        total?: number;
        page?: number;
        totalPages?: number;
      };
    },
    enabled: supportsRecords,
  });

  const { data: arenaConfig } = useQuery({
    queryKey: ['admin-arena-config', session?.access_token],
    queryFn: async () => {
      const headers: Record<string, string> = {};
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }
      const res = await fetch('/api/admin/arena-config', { headers });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        configured: boolean;
        antigosMinAgeYears: number;
      };
      if (data.antigosMinAgeYears) {
        setMinClassicAge(data.antigosMinAgeYears);
      }
      return data;
    },
    enabled: activeSection === 'arena',
  });

  const saveArenaConfigMutation = useMutation({
    mutationFn: async (age: number) => {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (session?.access_token) {
        headers.Authorization = `Bearer ${session.access_token}`;
      }
      const res = await fetch('/api/admin/arena-config', {
        method: 'PUT',
        headers,
        body: JSON.stringify({ antigosMinAgeYears: age }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Falha ao salvar configuração.');
      }
      return data;
    },
    onSuccess: () => {
      setArenaMessage('Idade mínima da categoria Antigos salva e registrada em audit_logs.');
      void queryClient.invalidateQueries({ queryKey: ['admin-arena-config'] });
      void queryClient.invalidateQueries({ queryKey: ['admin-records'] });
    },
    onError: (err: Error) => {
      setArenaMessage(err.message);
    },
  });

  const isAdminUser = profile?.role === 'admin' || profile?.role === 'super_admin';
  const formatCount = (val: number | undefined) =>
    overview?.configured && val !== undefined ? val.toLocaleString('pt-BR') : '—';

  const handleSelectModule = (id: AdminSectionId) => {
    setActiveSection(id);
    setPage(1);
    setSearch('');
    setArenaMessage(null);
  };

  const realtimeLabel =
    realtimeState.status === 'subscribed'
      ? 'Tempo real ativo'
      : realtimeState.status === 'reconnecting'
        ? 'Reconectando tempo real'
        : realtimeState.status === 'error'
          ? 'Canal em erro'
          : 'Aguardando Supabase Realtime';

  return (
    <div className="min-h-screen bg-black text-white flex flex-col lg:flex-row">
      {/* Sidebar Escura BAIXA CONTROL */}
      <aside className="lg:w-64 bg-[#0d0d0d] border-b lg:border-b-0 lg:border-r border-[#2e2e2e] flex flex-col shrink-0">
        <div className="px-5 py-4 border-b border-[#2e2e2e] flex items-center justify-between lg:block">
          <div>
            <p className="font-display-heading italic text-lg font-extrabold tracking-wide uppercase text-white">
              BAIXA CONTROL
            </p>
            <p className="text-[11px] text-neutral-400">Administração Geral e RBAC</p>
          </div>
          <Link
            to="/"
            className="lg:hidden inline-flex items-center gap-1.5 text-xs text-neutral-300 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Plataforma</span>
          </Link>
        </div>

        <nav
          aria-label="Módulos administrativos"
          className="p-2.5 flex lg:flex-col gap-1 overflow-x-auto lg:overflow-y-auto flex-1"
        >
          {ADMIN_MODULES.map((mod) => {
            const Icon = mod.icon;
            const active = activeSection === mod.id;
            return (
              <button
                key={mod.id}
                type="button"
                onClick={() => handleSelectModule(mod.id)}
                className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs font-medium transition whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-red-600 text-white font-bold'
                    : 'text-neutral-400 hover:text-white hover:bg-[#1a1a1a]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{mod.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="hidden lg:block p-4 border-t border-[#2e2e2e]">
          <Link
            to="/"
            className="inline-flex items-center gap-2 text-xs text-neutral-300 hover:text-white transition"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Voltar para a plataforma</span>
          </Link>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-16 px-6 border-b border-[#2e2e2e] bg-[#0d0d0d] flex items-center justify-between gap-6">
          <div className="min-w-0">
            <h1 className="font-display-heading italic text-xl sm:text-2xl font-bold uppercase text-white truncate">
              {currentModuleMeta?.label}
            </h1>
            <p className="text-xs text-neutral-400 truncate">
              Consultas reais ao banco · {realtimeLabel}
            </p>
          </div>

          <BrandLogo variant="white" size="xs" priority />
        </header>

        <main className="flex-1 p-6 space-y-6 max-w-7xl w-full mx-auto">
          {overviewError && (
            <div
              role="alert"
              className="rounded-xl border border-red-600/40 bg-red-600/10 p-4 text-xs text-red-200 flex items-center gap-2.5"
            >
              <AlertCircle className="h-4 w-4 text-red-500 shrink-0" aria-hidden="true" />
              <span>Falha ao consultar o servidor administrativo (/api/admin/overview).</span>
            </div>
          )}

          {overview?.requiresSetup && (
            <div className="rounded-xl border border-[#2e2e2e] bg-[#1a1a1a] p-5 flex items-start gap-3">
              <Lock className="h-5 w-5 text-red-500 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-1">
                <p className="text-sm font-bold text-white">
                  Conexão Supabase pendente para consultas administrativas reais
                </p>
                <p className="text-xs text-neutral-400 leading-relaxed">
                  Nenhum indicador fictício é exibido neste painel. Configure{' '}
                  <code className="font-mono text-neutral-300">SUPABASE_URL</code> e{' '}
                  <code className="font-mono text-neutral-300">SUPABASE_SERVICE_ROLE_KEY</code> no
                  ambiente do servidor e autentique uma conta com perfil{' '}
                  <code className="font-mono text-neutral-300">admin</code> ou{' '}
                  <code className="font-mono text-neutral-300">super_admin</code>.
                </p>
              </div>
            </div>
          )}

          {(overview?.status === 401 || overview?.status === 403) && (
            <div className="rounded-xl border border-red-600/40 bg-red-600/10 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <Lock className="h-5 w-5 text-red-500 shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <p className="text-sm font-bold text-white">
                    Acesso protegido por RBAC ({overview.status})
                  </p>
                  <p className="text-xs text-red-200 mt-0.5">
                    {overview.error || 'Entre com uma conta administrativa autorizada.'}
                  </p>
                </div>
              </div>
              {!isAdminUser && (
                <Link
                  to="/entrar"
                  className="px-4 py-2 rounded-lg bg-white text-black text-xs font-bold whitespace-nowrap self-start sm:self-center"
                >
                  Entrar como Admin
                </Link>
              )}
            </div>
          )}

          {/* Indicadores Oficiais (Zero números inventados) */}
          <section
            aria-label="Indicadores reais da plataforma"
            className="grid grid-cols-2 lg:grid-cols-4 gap-4"
          >
            <div className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-5">
              <p className="text-xs text-neutral-400">Usuários</p>
              <p className="mt-2 text-2xl font-bold text-white tabular-nums">
                {loadingOverview ? '...' : formatCount(overview?.counts?.users)}
              </p>
            </div>
            <div className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-5">
              <p className="text-xs text-neutral-400">Usuários PRO</p>
              <p className="mt-2 text-2xl font-bold text-white tabular-nums">
                {loadingOverview ? '...' : formatCount(overview?.counts?.proUsers)}
              </p>
            </div>
            <div className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-5">
              <p className="text-xs text-neutral-400">Veículos</p>
              <p className="mt-2 text-2xl font-bold text-white tabular-nums">
                {loadingOverview ? '...' : formatCount(overview?.counts?.vehicles)}
              </p>
            </div>
            <div className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-5">
              <p className="text-xs text-neutral-400">Competições</p>
              <p className="mt-2 text-2xl font-bold text-white tabular-nums">
                {loadingOverview ? '...' : formatCount(overview?.counts?.competitions)}
              </p>
            </div>
          </section>

          <section className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            <div className="rounded-xl border border-[#2e2e2e] bg-[#141414] p-4">
              <p className="text-xs text-neutral-400">Publicações</p>
              <p className="mt-1 text-lg font-bold text-white tabular-nums">
                {formatCount(overview?.counts?.posts)}
              </p>
            </div>
            <div className="rounded-xl border border-[#2e2e2e] bg-[#141414] p-4">
              <p className="text-xs text-neutral-400">Anúncios</p>
              <p className="mt-1 text-lg font-bold text-white tabular-nums">
                {formatCount(overview?.counts?.listings)}
              </p>
            </div>
            <div className="rounded-xl border border-[#2e2e2e] bg-[#141414] p-4">
              <p className="text-xs text-neutral-400">Eventos</p>
              <p className="mt-1 text-lg font-bold text-white tabular-nums">
                {formatCount(overview?.counts?.events)}
              </p>
            </div>
            <div className="rounded-xl border border-[#2e2e2e] bg-[#141414] p-4">
              <p className="text-xs text-neutral-400">Clubes</p>
              <p className="mt-1 text-lg font-bold text-white tabular-nums">
                {formatCount(overview?.counts?.clubs)}
              </p>
            </div>
            <div className="rounded-xl border border-[#2e2e2e] bg-[#141414] p-4">
              <p className="text-xs text-neutral-400">Denúncias abertas</p>
              <p className="mt-1 text-lg font-bold text-red-400 tabular-nums">
                {formatCount(overview?.counts?.reportsOpen)}
              </p>
            </div>
          </section>

          {/* Painel Contextual do Módulo Selecionado */}
          {activeSection === 'arena' ? (
            <section className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-6 space-y-5">
              <div>
                <h2 className="font-display-heading italic text-2xl font-bold uppercase text-white">
                  BC ARENA CONTROL — Regras e Homologação
                </h2>
                <p className="text-xs text-neutral-400 mt-1">
                  Competições iniciadas preservam snapshots imutáveis das regras configuradas neste
                  painel.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-xl border border-[#2e2e2e] bg-black p-4 space-y-3">
                  <label htmlFor="admin-classic-age" className="block text-xs font-bold text-white">
                    Idade mínima para categoria Antigos (anos)
                  </label>
                  <div className="flex items-center gap-3">
                    <input
                      id="admin-classic-age"
                      type="number"
                      min={1}
                      max={100}
                      value={minClassicAge}
                      onChange={(e) => setMinClassicAge(Math.max(1, Number(e.target.value) || 20))}
                      className="w-28 h-10 rounded-lg bg-[#1a1a1a] border border-[#2e2e2e] px-3 text-sm text-white tabular-nums"
                    />
                    <button
                      type="button"
                      disabled={saveArenaConfigMutation.isPending}
                      onClick={() => saveArenaConfigMutation.mutate(minClassicAge)}
                      className="h-10 px-4 rounded-lg bg-white text-black text-xs font-bold inline-flex items-center gap-2 hover:bg-neutral-200 disabled:opacity-50 transition cursor-pointer"
                    >
                      <Save className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {saveArenaConfigMutation.isPending ? 'Salvando...' : 'Salvar regra'}
                      </span>
                    </button>
                  </div>
                  {arenaMessage && (
                    <p role="status" className="text-xs text-neutral-300">
                      {arenaMessage}
                    </p>
                  )}
                  {arenaConfig && !arenaConfig.configured && (
                    <p className="text-[11px] text-neutral-500">
                      Valor padrão em memória; requer Supabase configurado para persistência.
                    </p>
                  )}
                </div>

                <div className="rounded-xl border border-[#2e2e2e] bg-black p-4 space-y-2">
                  <p className="text-xs font-bold text-white">Categorias ativas configuráveis</p>
                  <p className="text-xs text-neutral-400 leading-relaxed">
                    {ARENA_CATEGORIES.join(' · ')}
                  </p>
                </div>
              </div>
            </section>
          ) : supportsRecords ? (
            <section className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <h2 className="text-base font-bold text-white">
                  Registros de {currentModuleMeta?.label}
                </h2>
                <div className="relative w-full sm:w-72">
                  <Search
                    className="h-4 w-4 text-neutral-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <label htmlFor="admin-records-search" className="sr-only">
                    Filtrar registros administrativos
                  </label>
                  <input
                    id="admin-records-search"
                    type="search"
                    value={search}
                    onChange={(e) => {
                      setSearch(e.target.value);
                      setPage(1);
                    }}
                    placeholder="Filtrar registros..."
                    className="w-full h-10 pl-9 pr-3 rounded-lg bg-black border border-[#2e2e2e] text-xs text-white placeholder:text-neutral-500 focus:border-white focus:outline-none"
                  />
                </div>
              </div>

              {recordsError ? (
                <p className="text-xs text-red-400">
                  Não foi possível consultar os registros deste módulo.
                </p>
              ) : loadingRecords ? (
                <div className="space-y-2">
                  {[1, 2, 3].map((n) => (
                    <div
                      key={n}
                      className="h-11 rounded-lg bg-black/70 border border-[#2e2e2e] animate-pulse"
                    />
                  ))}
                </div>
              ) : recordsData?.items && recordsData.items.length > 0 ? (
                <div className="divide-y divide-[#2e2e2e] border border-[#2e2e2e] rounded-xl bg-black">
                  {recordsData.items.map((item) => (
                    <div
                      key={item.id}
                      className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-white truncate">{item.primary}</p>
                        <p className="text-neutral-400 truncate">{item.secondary}</p>
                      </div>
                      <div className="flex items-center gap-3 shrink-0 text-neutral-400 tabular-nums">
                        <span className="text-white font-medium">{item.status}</span>
                        <span aria-hidden="true">·</span>
                        <span>{new Date(item.createdAt).toLocaleDateString('pt-BR')}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-neutral-400">
                  {recordsData?.requiresSetup
                    ? 'Aguardando conexão Supabase para listar registros reais deste módulo.'
                    : 'Nenhum registro encontrado para os filtros atuais.'}
                </p>
              )}

              <div className="flex items-center justify-between pt-2 border-t border-[#2e2e2e] text-xs text-neutral-400 tabular-nums">
                <span>
                  Página {recordsData?.page ?? page} de {recordsData?.totalPages ?? 1} (
                  {recordsData?.total ?? 0} registros)
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    aria-label="Página anterior"
                    className="h-9 px-3 rounded-lg border border-[#2e2e2e] bg-black text-white disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Anterior</span>
                  </button>
                  <button
                    type="button"
                    disabled={page >= (recordsData?.totalPages ?? 1)}
                    onClick={() => setPage((p) => p + 1)}
                    aria-label="Próxima página"
                    className="h-9 px-3 rounded-lg border border-[#2e2e2e] bg-black text-white disabled:opacity-40 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <span>Próxima</span>
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </section>
          ) : (
            <section className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-6 space-y-2">
              <h2 className="text-base font-bold text-white">{currentModuleMeta?.label}</h2>
              <p className="text-xs text-neutral-400 leading-relaxed">
                Estrutura reservada na arquitetura do BAIXA CONTROL para implementação operacional
                na Etapa 6 (após a conclusão da auditoria de fundação).
              </p>
            </section>
          )}
        </main>
      </div>
    </div>
  );
};
