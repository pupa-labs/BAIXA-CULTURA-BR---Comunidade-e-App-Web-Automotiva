import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Search, Users } from 'lucide-react';
import { DatabaseStatusNotice } from '../components/DatabaseStatusNotice';
import { useSupabaseRealtimeSync } from '../hooks/useSupabaseRealtime';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

interface ClubRow {
  id: string;
  name: string;
  region: string;
  scope: string;
  description: string;
}

export const ClubsPage: React.FC = () => {
  const [search, setSearch] = useState('');

  useSupabaseRealtimeSync({
    channelName: 'clubs-realtime',
    tables: ['clubs'],
    queryKeys: [['clubs-list']],
  });

  const { data: clubs = [], isLoading } = useQuery({
    queryKey: ['clubs-list', search],
    queryFn: async (): Promise<ClubRow[]> => {
      if (!supabase) return [];
      let q = supabase
        .from('clubs')
        .select('id, name, region, scope, description')
        .order('created_at', { ascending: false })
        .limit(24);
      if (search.trim()) {
        q = q.ilike('name', `%${search.trim()}%`);
      }
      const { data, error } = await q;
      if (error) throw error;
      return (data as ClubRow[]) ?? [];
    },
    enabled: isSupabaseConfigured,
  });

  return (
    <div className="space-y-6">
      <div>
        <h2 className="font-display-heading italic text-2xl sm:text-3xl font-bold uppercase text-white">
          Clubes Automotivos
        </h2>
        <p className="text-sm text-neutral-400">
          Comunidades regionais e nacionais com identidade própria, regras, moderadores e feed
          exclusivo.
        </p>
      </div>

      <DatabaseStatusNotice configured={isSupabaseConfigured} moduleName="Clubes" />

      <div className="relative">
        <Search
          className="h-4 w-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
          aria-hidden="true"
        />
        <label htmlFor="clubs-search" className="sr-only">
          Buscar clubes automotivos
        </label>
        <input
          id="clubs-search"
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar clubes por nome ou estado..."
          className="w-full h-11 pl-10 pr-4 rounded-lg bg-[#1a1a1a] border border-[#2e2e2e] text-sm text-white placeholder:text-neutral-500 focus:border-white focus:outline-none"
        />
      </div>

      {isLoading ? (
        <div className="h-44 rounded-2xl bg-[#1a1a1a] border border-[#2e2e2e] animate-pulse" />
      ) : clubs.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {clubs.map((club) => (
            <article
              key={club.id}
              className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-5 space-y-2"
            >
              <p className="text-xs text-neutral-400">
                {club.scope} · {club.region}
              </p>
              <h3 className="text-base font-bold text-white">{club.name}</h3>
              <p className="text-xs text-neutral-400 line-clamp-2">{club.description}</p>
            </article>
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-8 text-center space-y-2">
          <Users className="h-7 w-7 text-neutral-500 mx-auto" aria-hidden="true" />
          <h3 className="font-display-heading italic text-2xl font-bold uppercase text-white">
            Nenhum clube cadastrado ainda
          </h3>
          <p className="text-sm text-neutral-400 max-w-md mx-auto">
            As tabelas <code className="font-mono text-neutral-300">clubs</code> e{' '}
            <code className="font-mono text-neutral-300">club_members</code> com solicitações de
            entrada e RBAC por clube já estão prontas no banco.
          </p>
        </div>
      )}
    </div>
  );
};
