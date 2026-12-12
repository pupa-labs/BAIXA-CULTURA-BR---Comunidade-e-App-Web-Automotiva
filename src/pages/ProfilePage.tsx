import React from 'react';
import { Award, Car, CheckCircle2, Crown, MapPin, Settings } from 'lucide-react';
import { Link } from 'react-router-dom';
import { DatabaseStatusNotice } from '../components/DatabaseStatusNotice';
import { useAuth } from '../contexts/AuthContext';

export const ProfilePage: React.FC = () => {
  const { user, profile, isSupabaseConfigured, signOut } = useAuth();

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <DatabaseStatusNotice configured={isSupabaseConfigured} moduleName="Perfil do Membro" />

      <section className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-6 sm:p-8">
        {user ? (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="flex items-center gap-4">
              <div className="h-20 w-20 rounded-full border-2 border-[#2e2e2e] bg-black flex items-center justify-center text-2xl font-bold text-white shrink-0">
                {(profile?.full_name || user.email || 'BC').slice(0, 2).toUpperCase()}
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="font-display-heading italic text-2xl font-bold uppercase text-white">
                    {profile?.full_name || 'Membro BAIXA CULTURA BR'}
                  </h2>
                  {profile?.is_verified && (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-sky-400">
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      Verificado
                    </span>
                  )}
                  {profile?.is_pro && (
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-white">
                      <Crown className="h-4 w-4 text-red-500" aria-hidden="true" />
                      PRO
                    </span>
                  )}
                </div>
                <p className="text-xs text-neutral-400">
                  @{profile?.username || user.email?.split('@')[0]}
                </p>
                <p className="text-xs text-neutral-400 flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {profile?.city || 'Minas Gerais'} - {profile?.state || 'MG'}
                  </span>
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2.5">
              <Link
                to="/garagem"
                className="h-10 px-4 rounded-lg bg-white text-black text-xs font-bold inline-flex items-center justify-center hover:bg-neutral-200 transition whitespace-nowrap"
              >
                Minha Garagem
              </Link>
              <button
                type="button"
                onClick={() => void signOut()}
                aria-label="Sair da conta"
                className="h-10 px-3.5 rounded-lg border border-[#2e2e2e] bg-black text-xs font-semibold text-neutral-300 hover:text-white hover:border-white transition inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Sair</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-6">
            <div className="space-y-2">
              <h2 className="font-display-heading italic text-2xl font-bold uppercase text-white">
                Identidade Automotiva do Membro
              </h2>
              <p className="text-sm text-neutral-400 max-w-xl leading-relaxed">
                Entre ou cadastre-se para gerenciar seu perfil, selo de verificação, assinatura PRO,
                veículos da garagem, troféus na BC ARENA e histórico de atividades.
              </p>
            </div>
            <Link
              to="/entrar"
              className="h-11 px-5 rounded-lg bg-red-600 hover:bg-red-700 text-xs font-bold text-white inline-flex items-center justify-center transition whitespace-nowrap shrink-0"
            >
              Entrar ou Criar Conta
            </Link>
          </div>
        )}

        <div className="mt-6 pt-6 border-t border-[#2e2e2e] grid grid-cols-3 gap-4 text-center">
          <div>
            <p className="text-xl font-bold text-white tabular-nums">0</p>
            <p className="text-xs text-neutral-400">Publicações</p>
          </div>
          <div>
            <p className="text-xl font-bold text-white tabular-nums">0</p>
            <p className="text-xs text-neutral-400">Seguidores</p>
          </div>
          <div>
            <p className="text-xl font-bold text-white tabular-nums">0</p>
            <p className="text-xs text-neutral-400">Seguindo</p>
          </div>
        </div>
      </section>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <section className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-6 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Car className="h-4 w-4 text-red-500" aria-hidden="true" />
              <span>Garagem do Membro</span>
            </h3>
            <Link to="/garagem" className="text-xs text-neutral-300 hover:text-white underline">
              Abrir garagem
            </Link>
          </div>
          <p className="text-xs text-neutral-400">
            Nenhum veículo vinculado a esta sessão no momento.
          </p>
        </section>

        <section className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-6 space-y-3">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Award className="h-4 w-4 text-red-500" aria-hidden="true" />
            <span>Troféus BC ARENA</span>
          </h3>
          <p className="text-xs text-neutral-400">
            Troféus homologados em batalhas 1x1 e campeonatos mensais aparecerão aqui.
          </p>
        </section>
      </div>
    </div>
  );
};
