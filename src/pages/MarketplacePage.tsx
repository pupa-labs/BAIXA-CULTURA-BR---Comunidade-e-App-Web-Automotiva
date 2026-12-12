import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Plus, Search, ShoppingBag } from 'lucide-react';
import { Link } from 'react-router-dom';
import { DatabaseStatusNotice } from '../components/DatabaseStatusNotice';
import { MARKETPLACE_CATEGORIES } from '../lib/domainRules';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

interface ListingRow {
  id: string;
  category: string;
  title: string;
  price_cents: number;
  location_city: string;
  location_state: string;
  condition: string;
  photos: string[];
}

export const MarketplacePage: React.FC = () => {
  const [selectedCategory, setSelectedCategory] = useState<string>('Todos');
  const [queryText, setQueryText] = useState('');

  const { data: listings = [], isLoading } = useQuery({
    queryKey: ['marketplace-listings', selectedCategory, queryText],
    queryFn: async (): Promise<ListingRow[]> => {
      if (!supabase) return [];
      let q = supabase
        .from('marketplace_listings')
        .select('id, category, title, price_cents, location_city, location_state, condition, photos')
        .eq('status', 'active')
        .order('created_at', { ascending: false })
        .limit(30);

      if (selectedCategory !== 'Todos') {
        q = q.eq('category', selectedCategory);
      }
      if (queryText.trim()) {
        q = q.ilike('title', `%${queryText.trim()}%`);
      }

      const { data, error } = await q;
      if (error) throw error;
      return (data as ListingRow[]) ?? [];
    },
    enabled: isSupabaseConfigured,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display-heading italic text-2xl sm:text-3xl font-bold uppercase text-white">
            Marketplace Automotivo
          </h2>
          <p className="text-sm text-neutral-400">
            Rodas, pneus, suspensão, peças, estética, veículos e serviços especializados.
          </p>
        </div>
        <Link
          to="/entrar"
          className="h-11 px-4 rounded-lg bg-white text-black text-xs font-bold inline-flex items-center justify-center gap-2 hover:bg-neutral-200 transition whitespace-nowrap shrink-0"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>Anunciar item</span>
        </Link>
      </div>

      <DatabaseStatusNotice configured={isSupabaseConfigured} moduleName="Marketplace" />

      <div className="space-y-3">
        <div className="relative">
          <Search
            className="h-4 w-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
            aria-hidden="true"
          />
          <label htmlFor="market-search" className="sr-only">
            Buscar no Marketplace
          </label>
          <input
            id="market-search"
            type="search"
            value={queryText}
            onChange={(e) => setQueryText(e.target.value)}
            placeholder="Buscar no Marketplace (ex: Rodas Aro 17, Suspensão Rosca, Gol G4)..."
            className="w-full h-11 pl-10 pr-4 rounded-lg bg-[#1a1a1a] border border-[#2e2e2e] text-sm text-white placeholder:text-neutral-500 focus:border-white focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {['Todos', ...MARKETPLACE_CATEGORIES].map((cat) => (
            <button
              key={cat}
              type="button"
              onClick={() => setSelectedCategory(cat)}
              className={`h-9 px-3.5 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 cursor-pointer ${
                selectedCategory === cat
                  ? 'bg-red-600 text-white'
                  : 'bg-[#1a1a1a] text-neutral-300 border border-[#2e2e2e] hover:border-neutral-500'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-60 rounded-2xl bg-[#1a1a1a] border border-[#2e2e2e] animate-pulse" />
          ))}
        </div>
      ) : listings.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {listings.map((item) => (
            <article
              key={item.id}
              className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] overflow-hidden flex flex-col"
            >
              {item.photos?.[0] && (
                <img
                  src={item.photos[0]}
                  alt={item.title}
                  referrerPolicy="no-referrer"
                  className="w-full aspect-[4/3] object-cover bg-black"
                />
              )}
              <div className="p-4 space-y-2 flex-1 flex flex-col justify-between">
                <div>
                  <p className="text-xs text-neutral-400">
                    {item.category} · {item.condition}
                  </p>
                  <h3 className="text-base font-bold text-white mt-0.5">{item.title}</h3>
                  <p className="text-xs text-neutral-400 mt-1">
                    {item.location_city} - {item.location_state}
                  </p>
                </div>
                <p className="text-lg font-bold text-white tabular-nums pt-2">
                  {(item.price_cents / 100).toLocaleString('pt-BR', {
                    style: 'currency',
                    currency: 'BRL',
                  })}
                </p>
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-8 text-center space-y-3">
          <ShoppingBag className="h-8 w-8 text-neutral-500 mx-auto" aria-hidden="true" />
          <h3 className="font-display-heading italic text-2xl font-bold uppercase text-white">
            Nenhum anúncio ativo em {selectedCategory}
          </h3>
          <p className="text-sm text-neutral-400 max-w-lg mx-auto">
            As 10 categorias oficiais do Marketplace estão configuradas e prontas para receber
            anúncios de vendedores e lojas automotivas assim que o banco Supabase estiver conectado.
          </p>
        </div>
      )}
    </div>
  );
};
