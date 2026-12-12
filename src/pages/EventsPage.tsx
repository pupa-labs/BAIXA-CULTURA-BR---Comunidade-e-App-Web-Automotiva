import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Calendar, MapPin, QrCode } from 'lucide-react';
import { DatabaseStatusNotice } from '../components/DatabaseStatusNotice';
import { useSupabaseRealtimeSync } from '../hooks/useSupabaseRealtime';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

interface EventRow {
  id: string;
  title: string;
  location_name: string;
  city: string;
  state: string;
  starts_at: string;
  qr_checkin_enabled: boolean;
}

export const EventsPage: React.FC = () => {
  const [tab, setTab] = useState<'proximos' | 'meus'>('proximos');

  useSupabaseRealtimeSync({
    channelName: 'events-realtime',
    tables: ['events'],
    queryKeys: [['events-list']],
  });

  const { data: events = [], isLoading } = useQuery({
    queryKey: ['events-list', tab],
    queryFn: async (): Promise<EventRow[]> => {
      if (!supabase) return [];
      const { data, error } = await supabase
        .from('events')
        .select('id, title, location_name, city, state, starts_at, qr_checkin_enabled')
        .eq('status', 'published')
        .order('starts_at', { ascending: true })
        .limit(20);
      if (error) throw error;
      return (data as EventRow[]) ?? [];
    },
    enabled: isSupabaseConfigured,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display-heading italic text-2xl sm:text-3xl font-bold uppercase text-white">
            Encontros e Eventos Automotivos
          </h2>
          <p className="text-sm text-neutral-400">
            Calendário regional e nacional com patrocinadores e preparo para check-in via QR Code.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#1a1a1a] border border-[#2e2e2e] self-start">
          <button
            type="button"
            onClick={() => setTab('proximos')}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
              tab === 'proximos' ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
            }`}
          >
            Próximos
          </button>
          <button
            type="button"
            onClick={() => setTab('meus')}
            className={`px-4 py-2 rounded-lg text-xs font-bold transition cursor-pointer ${
              tab === 'meus' ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
            }`}
          >
            Meus eventos
          </button>
        </div>
      </div>

      <DatabaseStatusNotice configured={isSupabaseConfigured} moduleName="Eventos" />

      <section className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-6 relative min-h-[220px] bg-black">
          <img
            src="/src/assets/images/event_encontro_noturno_1796947266683.jpg"
            alt="Encontro automotivo noturno BAIXA CULTURA BR"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
        </div>
        <div className="lg:col-span-6 p-6 sm:p-8 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-red-500">
              Estrutura de Eventos Oficiais
            </p>
            <h3 className="font-display-heading italic text-2xl font-bold uppercase text-white">
              Agenda Nacional de Encontros
            </h3>
            <p className="text-sm text-neutral-300 leading-relaxed">
              Organizadores de clubes e eventos podem divulgar datas, localização, patrocinadores e
              confirmar participantes com arquitetura preparada para ingressos e check-in QR Code.
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs text-neutral-400">
            <span className="inline-flex items-center gap-1.5">
              <QrCode className="h-4 w-4 text-red-500" aria-hidden="true" />
              Check-in QR pronto no schema
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <MapPin className="h-4 w-4 text-red-500" aria-hidden="true" />
              Foco regional e nacional
            </span>
          </div>
        </div>
      </section>

      {isLoading ? (
        <div className="h-44 rounded-2xl bg-[#1a1a1a] border border-[#2e2e2e] animate-pulse" />
      ) : events.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {events.map((ev) => (
            <article
              key={ev.id}
              className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-5 space-y-2"
            >
              <p className="text-xs text-neutral-400 tabular-nums">
                {new Date(ev.starts_at).toLocaleString('pt-BR')} · {ev.city} - {ev.state}
              </p>
              <h4 className="text-lg font-bold text-white">{ev.title}</h4>
              <p className="text-xs text-neutral-400">{ev.location_name}</p>
            </article>
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-[#2e2e2e] bg-[#1a1a1a] p-8 text-center space-y-2">
          <Calendar className="h-7 w-7 text-neutral-500 mx-auto" aria-hidden="true" />
          <p className="text-sm font-semibold text-white">
            Nenhum evento publicado no momento ({tab === 'proximos' ? 'Próximos' : 'Meus eventos'}).
          </p>
        </div>
      )}
    </div>
  );
};
