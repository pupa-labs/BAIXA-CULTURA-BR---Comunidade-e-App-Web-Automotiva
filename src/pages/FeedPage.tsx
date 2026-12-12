import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bookmark,
  Camera,
  Heart,
  MessageCircle,
  Search,
  Share2,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { BrandLogo } from '../components/BrandLogo';
import { DatabaseStatusNotice } from '../components/DatabaseStatusNotice';
import { useAuth } from '../contexts/AuthContext';
import { useSupabaseRealtimeSync } from '../hooks/useSupabaseRealtime';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

interface FeedPost {
  id: string;
  caption: string;
  hashtags: string[];
  media_urls: string[];
  likes_count: number;
  comments_count: number;
  created_at: string;
  profiles?: {
    username: string;
    full_name: string;
    city: string;
    state: string;
    is_verified: boolean;
    is_pro: boolean;
  } | null;
}

const HASHTAG_FILTERS = ['Todos', '#BaixaCulturaBR', '#Fixa', '#Ar', '#Antigos', '#MG'] as const;

export const FeedPage: React.FC = () => {
  const [searchQuery, setSearchQuery] = useState('');
  const [activeTag, setActiveTag] = useState<string>('Todos');
  const { user } = useAuth();

  const { data: summary } = useQuery({
    queryKey: ['platform-summary'],
    queryFn: async () => {
      const res = await fetch('/api/platform/summary');
      if (!res.ok) throw new Error('Falha ao carregar resumo');
      return res.json() as Promise<{
        configured: boolean;
        counts: Record<string, number> | null;
      }>;
    },
  });

  const {
    data: posts = [],
    isLoading,
    error,
  } = useQuery({
    queryKey: ['feed-posts', activeTag, searchQuery],
    queryFn: async (): Promise<FeedPost[]> => {
      if (!supabase) return [];
      let query = supabase
        .from('posts')
        .select(
          'id, caption, hashtags, media_urls, likes_count, comments_count, created_at, profiles(username, full_name, city, state, is_verified, is_pro)',
        )
        .eq('status', 'active')
        .order('created_at', { ascending: false })
        .limit(20);

      if (activeTag !== 'Todos') {
        query = query.contains('hashtags', [activeTag]);
      }
      if (searchQuery.trim()) {
        query = query.ilike('caption', `%${searchQuery.trim()}%`);
      }

      const { data, error: queryError } = await query;
      if (queryError) throw queryError;
      return (data as unknown as FeedPost[]) ?? [];
    },
    enabled: isSupabaseConfigured,
  });

  useSupabaseRealtimeSync({
    channelName: 'feed-realtime',
    tables: ['posts'],
    queryKeys: [['feed-posts'], ['platform-summary']],
  });

  return (
    <div className="space-y-8">
      {/* Hero Institucional da Plataforma */}
      <section className="relative overflow-hidden rounded-2xl border border-[#2e2e2e] bg-[#0d0d0d]">
        <div className="grid grid-cols-1 lg:grid-cols-12 items-stretch">
          <div className="lg:col-span-7 p-6 sm:p-8 lg:p-10 flex flex-col justify-between gap-6 z-10">
            <div className="space-y-4">
              <div className="hidden lg:block">
                <BrandLogo variant="white" size="md" priority />
              </div>
              <div className="space-y-2">
                <p className="text-xs font-medium tracking-widest uppercase text-neutral-400">
                  Plataforma Automotiva Nacional · Originária de Minas Gerais
                </p>
                <h2 className="font-display-heading italic text-3xl sm:text-4xl lg:text-5xl font-extrabold uppercase tracking-tight text-white">
                  Mais que carros. Uma cultura sobre rodas.
                </h2>
              </div>
              <p className="text-sm text-neutral-300 max-w-xl leading-relaxed">
                Conecte sua garagem, acompanhe projetos reais, dispute batalhas oficiais na BC ARENA
                e encontre peças, clubes e eventos da cena automotiva brasileira.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Link
                to="/garagem"
                className="inline-flex items-center justify-center h-11 px-5 rounded-lg bg-red-600 hover:bg-red-700 text-xs font-bold text-white transition whitespace-nowrap"
              >
                Cadastrar Veículo na Garagem
              </Link>
              <Link
                to="/arena"
                className="inline-flex items-center justify-center h-11 px-5 rounded-lg border border-[#2e2e2e] bg-[#1a1a1a] hover:border-white text-xs font-semibold text-white transition whitespace-nowrap"
              >
                Explorar BC ARENA
              </Link>
            </div>
          </div>

          <div className="lg:col-span-5 relative min-h-[220px] lg:min-h-full bg-black">
            <img
              src="/src/assets/images/hero_automotive_mg_1796947265712.jpg"
              alt="Projeto automotivo rebaixado em Minas Gerais"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent lg:bg-gradient-to-r lg:from-[#0d0d0d] lg:via-black/20 lg:to-transparent" />
          </div>
        </div>
      </section>

      <DatabaseStatusNotice configured={isSupabaseConfigured} moduleName="Feed e Comunidade" />

      {/* Busca e Filtros do Feed */}
      <section aria-label="Filtros da comunidade" className="space-y-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search
              className="h-4 w-4 text-neutral-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <label htmlFor="feed-search" className="sr-only">
              Buscar publicações na comunidade
            </label>
            <input
              id="feed-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar projetos, hashtags ou membros..."
              className="w-full h-11 pl-10 pr-4 rounded-lg bg-[#1a1a1a] border border-[#2e2e2e] text-sm text-white placeholder:text-neutral-500 focus:border-white focus:outline-none"
            />
          </div>

          <Link
            to={user ? '/garagem' : '/entrar'}
            className="inline-flex items-center justify-center gap-2 h-11 px-4 rounded-lg bg-white text-black text-xs font-bold hover:bg-neutral-200 transition whitespace-nowrap shrink-0"
          >
            <Camera className="h-4 w-4" aria-hidden="true" />
            <span>Nova publicação</span>
          </Link>
        </div>

        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {HASHTAG_FILTERS.map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => setActiveTag(tag)}
              className={`h-9 px-3.5 rounded-lg text-xs font-semibold transition whitespace-nowrap shrink-0 cursor-pointer ${
                activeTag === tag
                  ? 'bg-white text-black'
                  : 'bg-[#1a1a1a] text-neutral-300 border border-[#2e2e2e] hover:border-neutral-500'
              }`}
            >
              {tag}
            </button>
          ))}
        </div>
      </section>

      {/* Lista de Publicações Reais / Estado Vazio */}
      <section aria-label="Publicações da comunidade" className="space-y-4">
        {isLoading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {[1, 2].map((skeleton) => (
              <div
                key={skeleton}
                className="h-72 rounded-2xl bg-[#1a1a1a] border border-[#2e2e2e] animate-pulse"
              />
            ))}
          </div>
        ) : error ? (
          <div className="rounded-xl border border-red-600/40 bg-red-600/10 p-5 text-sm text-red-200">
            Não foi possível carregar as publicações no momento.
          </div>
        ) : posts.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {posts.map((post) => (
              <article
                key={post.id}
                className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] overflow-hidden flex flex-col"
              >
                <div className="px-4 py-3 flex items-center justify-between border-b border-[#2e2e2e]">
                  <div>
                    <p className="text-sm font-semibold text-white">
                      @{post.profiles?.username || 'membro'}
                    </p>
                    <p className="text-xs text-neutral-400">
                      {post.profiles?.city || 'Minas Gerais'} · {post.profiles?.state || 'MG'}
                    </p>
                  </div>
                  <span className="text-xs text-neutral-500 tabular-nums">
                    {new Date(post.created_at).toLocaleDateString('pt-BR')}
                  </span>
                </div>

                {post.media_urls?.[0] && (
                  <img
                    src={post.media_urls[0]}
                    alt={post.caption}
                    referrerPolicy="no-referrer"
                    className="w-full aspect-[4/3] object-cover bg-black"
                  />
                )}

                <div className="p-4 space-y-3">
                  <div className="flex items-center justify-between text-neutral-300">
                    <div className="flex items-center gap-4 text-xs tabular-nums">
                      <span className="inline-flex items-center gap-1.5">
                        <Heart className="h-4 w-4 text-red-500" aria-hidden="true" />
                        {post.likes_count}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <MessageCircle className="h-4 w-4" aria-hidden="true" />
                        {post.comments_count}
                      </span>
                      <Share2 className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <Bookmark className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <p className="text-sm text-neutral-200 leading-relaxed">{post.caption}</p>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-8 text-center space-y-3">
            <h3 className="font-display-heading italic text-2xl font-bold uppercase text-white">
              Nenhuma publicação registrada ainda
            </h3>
            <p className="text-sm text-neutral-400 max-w-md mx-auto">
              Assim que os membros publicarem fotos e projetos da garagem no banco Supabase, o feed
              será atualizado em tempo real nesta área.
            </p>
            <div className="pt-2 flex flex-wrap justify-center gap-3 text-xs text-neutral-400 tabular-nums">
              <span>Status do servidor: {summary?.configured ? 'Conectado' : 'Aguardando credenciais'}</span>
              <span aria-hidden="true">·</span>
              <span>Publicações: {summary?.counts?.posts ?? 0}</span>
              <span aria-hidden="true">·</span>
              <span>Veículos: {summary?.counts?.vehicles ?? 0}</span>
            </div>
          </div>
        )}
      </section>
    </div>
  );
};
