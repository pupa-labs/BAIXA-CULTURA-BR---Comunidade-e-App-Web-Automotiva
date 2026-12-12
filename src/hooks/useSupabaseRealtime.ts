import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

export type RealtimeChannelStatus =
  | 'unconfigured'
  | 'connecting'
  | 'subscribed'
  | 'reconnecting'
  | 'error';

interface UseSupabaseRealtimeOptions {
  channelName: string;
  tables: string[];
  queryKeys: ReadonlyArray<ReadonlyArray<unknown>>;
  enabled?: boolean;
}

export function useSupabaseRealtimeSync({
  channelName,
  tables,
  queryKeys,
  enabled = true,
}: UseSupabaseRealtimeOptions): {
  status: RealtimeChannelStatus;
  lastEventAt: string | null;
} {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<RealtimeChannelStatus>(
    isSupabaseConfigured ? 'connecting' : 'unconfigured',
  );
  const [lastEventAt, setLastEventAt] = useState<string | null>(null);

  const tablesKey = tables.join(',');
  const queryKeysSerialized = JSON.stringify(queryKeys);

  useEffect(() => {
    const client = supabase;
    if (!client || !enabled) {
      setStatus('unconfigured');
      return;
    }

    setStatus('connecting');
    let channel = client.channel(channelName);

    for (const table of tables) {
      channel = channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table },
        () => {
          setLastEventAt(new Date().toISOString());
          for (const key of queryKeys) {
            void queryClient.invalidateQueries({ queryKey: [...key] });
          }
        },
      );
    }

    channel.subscribe((subscriptionStatus) => {
      if (subscriptionStatus === 'SUBSCRIBED') {
        setStatus('subscribed');
      } else if (subscriptionStatus === 'CHANNEL_ERROR' || subscriptionStatus === 'TIMED_OUT') {
        setStatus('reconnecting');
      } else if (subscriptionStatus === 'CLOSED') {
        setStatus('error');
      }
    });

    return () => {
      void client.removeChannel(channel);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelName, tablesKey, queryKeysSerialized, enabled, queryClient]);

  return { status, lastEventAt };
}
