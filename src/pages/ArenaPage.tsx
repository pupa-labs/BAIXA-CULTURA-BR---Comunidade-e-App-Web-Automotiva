import React, { useState } from 'react';
import { Award, CheckCircle2, ShieldAlert, Swords, Trophy } from 'lucide-react';
import { DatabaseStatusNotice } from '../components/DatabaseStatusNotice';
import { useSupabaseRealtimeSync } from '../hooks/useSupabaseRealtime';
import { ARENA_CATEGORIES, validateClassicVehicleAge } from '../lib/domainRules';
import { isSupabaseConfigured } from '../lib/supabase';

const WHEEL_FILTERS = ['Todos os Aros', 'Aro 13', 'Aro 14', 'Aro 15', 'Aro 17', 'Aro 18', 'Aro 20+'] as const;

export const ArenaPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<'desafios' | 'campeonato' | 'ranking'>('desafios');
  const [category, setCategory] = useState<string>('Antigos');
  const [wheelFilter, setWheelFilter] = useState<string>('Todos os Aros');
  const [minClassicAge, setMinClassicAge] = useState<number>(20);
  const [testVehicleYear, setTestVehicleYear] = useState<number>(2004);
  const [eligibilityFeedback, setEligibilityFeedback] = useState<string | null>(null);

  useSupabaseRealtimeSync({
    channelName: 'arena-realtime',
    tables: ['arena_battles', 'arena_votes', 'arena_points_ledger'],
    queryKeys: [['arena-battles'], ['arena-ranking']],
  });

  const checkAgeEligibility = () => {
    const res = validateClassicVehicleAge(testVehicleYear, minClassicAge);
    setEligibilityFeedback(
      res.eligible
        ? `Veículo ${testVehicleYear} (${res.ageYears} anos) elegível para Antigos (mínimo ${minClassicAge} anos).`
        : res.reason,
    );
  };

  return (
    <div className="space-y-6">
      {/* Cabeçalho Oficial BC ARENA */}
      <section className="rounded-2xl border border-[#2e2e2e] bg-[#0d0d0d] p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-widest text-red-500">
            <Trophy className="h-4 w-4" aria-hidden="true" />
            <span>Competições Oficiais</span>
          </div>
          <h2 className="font-display-heading italic text-3xl sm:text-4xl font-extrabold uppercase text-white">
            BC ARENA
          </h2>
          <p className="text-sm text-neutral-300">
            A disputa pela cultura automotiva. Batalhas 1x1 e Campeonato Mensal com auditoria e
            livro-razão de pontos.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-black border border-[#2e2e2e] self-start lg:self-center">
          <button
            type="button"
            onClick={() => setActiveTab('desafios')}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer ${
              activeTab === 'desafios' ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
            }`}
          >
            Desafios 1x1
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('campeonato')}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer ${
              activeTab === 'campeonato' ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
            }`}
          >
            Campeonato Mensal
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('ranking')}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition whitespace-nowrap cursor-pointer ${
              activeTab === 'ranking' ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
            }`}
          >
            Ranking
          </button>
        </div>
      </section>

      <DatabaseStatusNotice configured={isSupabaseConfigured} moduleName="BC ARENA" />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Coluna Principal */}
        <div className="lg:col-span-8 space-y-6">
          {/* Filtros de Categoria e Aro */}
          <div className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="arena-cat" className="block text-xs font-medium text-neutral-300 mb-1.5">
                  Categoria Oficial
                </label>
                <select
                  id="arena-cat"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  className="w-full h-11 rounded-lg bg-black border border-[#2e2e2e] px-3 text-sm text-white focus:border-white focus:outline-none"
                >
                  {ARENA_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="arena-aro" className="block text-xs font-medium text-neutral-300 mb-1.5">
                  Subcategoria por Aro
                </label>
                <select
                  id="arena-aro"
                  value={wheelFilter}
                  onChange={(e) => setWheelFilter(e.target.value)}
                  className="w-full h-11 rounded-lg bg-black border border-[#2e2e2e] px-3 text-sm text-white focus:border-white focus:outline-none"
                >
                  {WHEEL_FILTERS.map((w) => (
                    <option key={w} value={w}>
                      {w}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {category === 'Antigos' && (
              <div className="rounded-xl border border-[#2e2e2e] bg-black p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-white">
                    Categoria Antigos — Idade mínima configurada: {minClassicAge} anos
                  </p>
                  <span className="text-[11px] text-neutral-400">
                    Regra parametrizada pelo BC ARENA CONTROL
                  </span>
                </div>
                <div className="flex flex-wrap items-end gap-3">
                  <div>
                    <label htmlFor="classic-year" className="block text-[11px] text-neutral-400 mb-1">
                      Simular ano do veículo
                    </label>
                    <input
                      id="classic-year"
                      type="number"
                      value={testVehicleYear}
                      onChange={(e) => setTestVehicleYear(Number(e.target.value) || 2000)}
                      className="w-28 h-9 rounded-lg bg-[#1a1a1a] border border-[#2e2e2e] px-2.5 text-xs text-white tabular-nums"
                    />
                  </div>
                  <div>
                    <label htmlFor="classic-min" className="block text-[11px] text-neutral-400 mb-1">
                      Idade mínima (anos)
                    </label>
                    <input
                      id="classic-min"
                      type="number"
                      value={minClassicAge}
                      onChange={(e) => setMinClassicAge(Math.max(1, Number(e.target.value) || 20))}
                      className="w-24 h-9 rounded-lg bg-[#1a1a1a] border border-[#2e2e2e] px-2.5 text-xs text-white tabular-nums"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={checkAgeEligibility}
                    className="h-9 px-3.5 rounded-lg bg-white text-black text-xs font-bold hover:bg-neutral-200 transition cursor-pointer"
                  >
                    Validar elegibilidade
                  </button>
                </div>
                {eligibilityFeedback && (
                  <p className="text-xs text-neutral-200 pt-1">{eligibilityFeedback}</p>
                )}
              </div>
            )}
          </div>

          {/* Área da Aba Ativa */}
          <div className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-6 sm:p-8 text-center space-y-4">
            {activeTab === 'desafios' && (
              <>
                <Swords className="h-8 w-8 text-red-500 mx-auto" aria-hidden="true" />
                <h3 className="font-display-heading italic text-2xl font-bold uppercase text-white">
                  Nenhuma batalha 1x1 aberta em {category}
                </h3>
                <p className="text-sm text-neutral-400 max-w-md mx-auto">
                  Quando membros desafiarem adversários com fotos da Garagem ou Feed, as votações
                  oficiais aparecerão aqui com atualização em tempo real.
                </p>
              </>
            )}

            {activeTab === 'campeonato' && (
              <>
                <Trophy className="h-8 w-8 text-red-500 mx-auto" aria-hidden="true" />
                <h3 className="font-display-heading italic text-2xl font-bold uppercase text-white">
                  Campeonato Mensal ({category} · {wheelFilter})
                </h3>
                <p className="text-sm text-neutral-400 max-w-md mx-auto">
                  Competições mensais preservam snapshot oficial das regras no momento da abertura e
                  passam por homologação administrativa antes da premiação.
                </p>
              </>
            )}

            {activeTab === 'ranking' && (
              <>
                <Award className="h-8 w-8 text-red-500 mx-auto" aria-hidden="true" />
                <h3 className="font-display-heading italic text-2xl font-bold uppercase text-white">
                  Ranking Oficial BC ARENA
                </h3>
                <p className="text-sm text-neutral-400 max-w-md mx-auto">
                  A pontuação é calculada exclusivamente pelo livro-razão auditado no backend
                  (<code className="font-mono text-neutral-300">arena_points_ledger</code>).
                </p>
              </>
            )}

            <div className="pt-2 inline-flex items-center gap-2 text-xs text-neutral-300">
              <ShieldAlert className="h-4 w-4 text-red-500 shrink-0" aria-hidden="true" />
              <span>Somente usuários verificados podem votar — 1 voto por conta por batalha.</span>
            </div>
          </div>
        </div>

        {/* Coluna Lateral: Regras Oficiais do BC ARENA */}
        <aside className="lg:col-span-4 rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-6 space-y-5">
          <h3 className="font-display-heading italic text-xl font-bold uppercase text-white">
            Regras do BC ARENA
          </h3>
          <ul className="space-y-3 text-sm text-neutral-300">
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="h-4 w-4 text-red-500 shrink-0 mt-0.5" aria-hidden="true" />
              <span>Todos podem competir em batalhas 1x1 e campeonatos mensais.</span>
            </li>
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="h-4 w-4 text-red-500 shrink-0 mt-0.5" aria-hidden="true" />
              <span>Todos pontuam e podem conquistar troféus oficiais.</span>
            </li>
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="h-4 w-4 text-red-500 shrink-0 mt-0.5" aria-hidden="true" />
              <span>Somente membros verificados podem votar (sem auto-voto).</span>
            </li>
            <li className="flex items-start gap-2.5">
              <CheckCircle2 className="h-4 w-4 text-red-500 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                Membros PRO recebem brindes exclusivos, sem bônus de pontos ou alteração no ranking.
              </span>
            </li>
          </ul>
        </aside>
      </div>
    </div>
  );
};
