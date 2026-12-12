import React, { useState } from 'react';
import {
  Calendar,
  Car,
  Compass,
  Download,
  Menu,
  ShieldCheck,
  ShoppingBag,
  Trophy,
  User,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { useOnlineStatus } from '../../hooks/usePWAInstall';
import { BrandLogo } from '../BrandLogo';
import { PWAInstallButton } from '../PWAInstallButton';

interface NavItem {
  to: string;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
}

const PRIMARY_NAV: NavItem[] = [
  { to: '/', label: 'Feed / Comunidade', shortLabel: 'Início', icon: Compass },
  { to: '/garagem', label: 'Minha Garagem', shortLabel: 'Garagem', icon: Car },
  { to: '/marketplace', label: 'Marketplace', shortLabel: 'Marketplace', icon: ShoppingBag },
  { to: '/arena', label: 'BC ARENA', shortLabel: 'Arena', icon: Trophy },
  { to: '/eventos', label: 'Eventos', shortLabel: 'Eventos', icon: Calendar },
  { to: '/clubes', label: 'Clubes', shortLabel: 'Clubes', icon: Users },
  { to: '/perfil', label: 'Perfil do Membro', shortLabel: 'Perfil', icon: User },
];

const MOBILE_BOTTOM_NAV: NavItem[] = [
  { to: '/', label: 'Feed', shortLabel: 'Início', icon: Compass },
  { to: '/garagem', label: 'Garagem', shortLabel: 'Garagem', icon: Car },
  { to: '/marketplace', label: 'Marketplace', shortLabel: 'Market', icon: ShoppingBag },
  { to: '/arena', label: 'BC ARENA', shortLabel: 'Arena', icon: Trophy },
  { to: '/perfil', label: 'Perfil', shortLabel: 'Perfil', icon: User },
];

const ROUTE_TITLES: Record<string, string> = {
  '/': 'Feed e Comunidade',
  '/garagem': 'Minha Garagem',
  '/marketplace': 'Marketplace Automotivo',
  '/arena': 'BC ARENA',
  '/eventos': 'Eventos e Encontros',
  '/clubes': 'Clubes Automotivos',
  '/perfil': 'Perfil do Membro',
  '/baixar-aplicativo': 'Baixar Aplicativo (PWA)',
  '/baixa-control': 'BAIXA CONTROL',
  '/entrar': 'Acesso à Conta',
};

export const AppShell: React.FC = () => {
  const { pathname } = useLocation();
  const { user, profile, signOut } = useAuth();
  const isOnline = useOnlineStatus();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isAdminRoute = pathname.startsWith('/baixa-control');
  const currentTitle = ROUTE_TITLES[pathname] ?? 'BAIXA CULTURA BR';

  if (isAdminRoute) {
    return <Outlet />;
  }

  return (
    <div className="min-h-screen bg-black text-white flex flex-col lg:flex-row">
      {/* Sidebar Desktop */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 lg:left-0 bg-[#0d0d0d] border-r border-[#2e2e2e] z-30">
        <div className="px-6 py-5 border-b border-[#2e2e2e]">
          <Link to="/" className="block focus-visible:outline-2 focus-visible:outline-red-600 rounded">
            <BrandLogo variant="white" size="sm" priority />
          </Link>
          <p className="mt-2 text-xs text-neutral-400">
            Originária de Minas Gerais
          </p>
        </div>

        <nav aria-label="Navegação principal" className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
          {PRIMARY_NAV.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                className={({ isActive }) =>
                  `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-[#1a1a1a] text-white border border-[#2e2e2e]'
                      : 'text-neutral-400 hover:text-white hover:bg-[#141414]'
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </NavLink>
            );
          })}

          <div className="pt-4 mt-4 border-t border-[#2e2e2e] space-y-1">
            <NavLink
              to="/baixar-aplicativo"
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-[#1a1a1a] text-white border border-[#2e2e2e]'
                    : 'text-neutral-400 hover:text-white hover:bg-[#141414]'
                }`
              }
            >
              <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Baixar Aplicativo</span>
            </NavLink>

            <NavLink
              to="/baixa-control"
              className={({ isActive }) =>
                `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  isActive
                    ? 'bg-red-600/15 text-red-400 border border-red-600/30'
                    : 'text-neutral-400 hover:text-white hover:bg-[#141414]'
                }`
              }
            >
              <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>BAIXA CONTROL</span>
            </NavLink>
          </div>
        </nav>

        <div className="p-4 border-t border-[#2e2e2e]">
          {user ? (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-semibold text-white truncate">
                  {profile?.full_name || user.email}
                </p>
                <p className="text-[11px] text-neutral-400 truncate">
                  {profile?.username ? `@${profile.username}` : 'Membro autenticado'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void signOut()}
                className="px-2.5 py-1.5 text-xs font-medium text-neutral-300 border border-[#2e2e2e] rounded-md hover:border-white hover:text-white transition whitespace-nowrap shrink-0 cursor-pointer"
              >
                Sair
              </button>
            </div>
          ) : (
            <Link
              to="/entrar"
              className="flex items-center justify-center w-full py-2.5 px-4 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-lg transition whitespace-nowrap"
            >
              Entrar ou Criar Conta
            </Link>
          )}
        </div>
      </aside>

      {/* Main Content Wrapper */}
      <div className="flex-1 lg:pl-64 flex flex-col min-h-screen">
        {/* Top Header */}
        <header className="sticky top-0 z-20 h-13 lg:h-16 bg-black/95 backdrop-blur-md border-b border-[#2e2e2e] px-4 lg:px-8 flex items-center justify-between gap-4">
          {/* Mobile Left: Menu + BrandLogo */}
          <div className="flex items-center gap-3 lg:hidden min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Abrir menu completo"
              className="min-h-[44px] min-w-[44px] -ml-2 flex items-center justify-center text-neutral-300 hover:text-white cursor-pointer"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>
            <Link to="/" aria-label="Início BAIXA CULTURA BR" className="shrink-0">
              <BrandLogo variant="white" size="xs" priority />
            </Link>
          </div>

          {/* Desktop Left: Contextual Title */}
          <div className="hidden lg:flex items-center gap-4 min-w-0">
            <h1 className="font-display-heading italic text-2xl font-bold tracking-wide text-white uppercase truncate">
              {currentTitle}
            </h1>
          </div>

          {/* Desktop Center Quick Links */}
          <nav
            aria-label="Atalhos rápidos"
            className="hidden xl:flex items-center gap-6 text-sm font-medium text-neutral-400"
          >
            <Link to="/arena" className="hover:text-white transition whitespace-nowrap shrink-0">
              BC ARENA
            </Link>
            <Link to="/eventos" className="hover:text-white transition whitespace-nowrap shrink-0">
              Eventos
            </Link>
            <Link to="/clubes" className="hover:text-white transition whitespace-nowrap shrink-0">
              Clubes
            </Link>
            <Link to="/baixar-aplicativo" className="hover:text-white transition whitespace-nowrap shrink-0">
              Baixar App
            </Link>
          </nav>

          {/* Right Action Zone */}
          <div className="flex items-center gap-3 shrink-0">
            <div className="hidden sm:block xl:hidden">
              <PWAInstallButton compact />
            </div>
            <Link
              to={user ? '/perfil' : '/entrar'}
              className="min-h-[40px] inline-flex items-center justify-center px-4 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-xs font-bold text-white transition whitespace-nowrap shrink-0"
            >
              {user ? 'Minha Conta' : 'Entrar'}
            </Link>
          </div>
        </header>

        {/* Offline Banner */}
        {!isOnline && (
          <div
            role="status"
            className="bg-[#1a1a1a] border-b border-red-600/50 px-4 py-2 text-xs text-neutral-200 flex items-center justify-center gap-2"
          >
            <WifiOff className="h-3.5 w-3.5 text-red-500 shrink-0" aria-hidden="true" />
            <span>Sem conexão com a internet. Exibindo recursos disponíveis offline.</span>
          </div>
        )}

        {/* Page Viewport */}
        <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 pb-24 lg:pb-10">
          <Outlet />
        </main>
      </div>

      {/* Mobile Bottom Navigation (<= 15% sticky height cap) */}
      <nav
        aria-label="Navegação inferior"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 h-15 bg-[#0d0d0d]/95 backdrop-blur-md border-t border-[#2e2e2e] grid grid-cols-5 items-center"
      >
        {MOBILE_BOTTOM_NAV.map((item) => {
          const Icon = item.icon;
          return (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.to === '/'}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center min-h-[44px] py-1 text-[11px] font-medium transition-colors ${
                  isActive ? 'text-white' : 'text-neutral-500 hover:text-neutral-300'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <Icon
                    className={`h-5 w-5 ${isActive ? 'text-red-500' : 'text-current'}`}
                    aria-hidden="true"
                  />
                  <span className="mt-0.5 leading-none">{item.shortLabel}</span>
                </>
              )}
            </NavLink>
          );
        })}
      </nav>

      {/* Mobile Full Drawer */}
      {mobileMenuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Menu da plataforma"
          className="fixed inset-0 z-50 lg:hidden flex"
        >
          <div
            className="fixed inset-0 bg-black/80 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
          />
          <div className="relative w-72 max-w-[85vw] bg-[#0d0d0d] border-r border-[#2e2e2e] flex flex-col h-full z-10">
            <div className="flex items-center justify-between px-4 py-4 border-b border-[#2e2e2e]">
              <BrandLogo variant="white" size="xs" />
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Fechar menu"
                className="min-h-[44px] min-w-[44px] flex items-center justify-center text-neutral-400 hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-3 space-y-1">
              {PRIMARY_NAV.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    end={item.to === '/'}
                    onClick={() => setMobileMenuOpen(false)}
                    className={({ isActive }) =>
                      `flex items-center gap-3 px-3 min-h-[44px] rounded-lg text-sm font-medium ${
                        isActive ? 'bg-[#1a1a1a] text-white' : 'text-neutral-300 hover:bg-[#141414]'
                      }`
                    }
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </NavLink>
                );
              })}
              <div className="pt-3 mt-3 border-t border-[#2e2e2e] space-y-1">
                <NavLink
                  to="/baixar-aplicativo"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center gap-3 px-3 min-h-[44px] rounded-lg text-sm font-medium text-neutral-300 hover:bg-[#141414]"
                >
                  <Download className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Baixar Aplicativo (PWA)</span>
                </NavLink>
                <NavLink
                  to="/baixa-control"
                  onClick={() => setMobileMenuOpen(false)}
                  className="flex items-center gap-3 px-3 min-h-[44px] rounded-lg text-sm font-medium text-red-400 hover:bg-red-600/10"
                >
                  <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>BAIXA CONTROL</span>
                </NavLink>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
