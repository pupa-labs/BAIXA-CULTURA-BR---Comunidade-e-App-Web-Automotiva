import {
  type ShareChannel,
  isValidUuid,
  postShareSchema,
} from '../../src/lib/domainRules.ts';
import { createUserScopedSupabaseClient, getServerSupabaseAdmin } from '../supabase.ts';
import type { AuthenticatedActor } from './authService.ts';
import { ServiceError, mapDatabaseError } from './errors.ts';

export interface ShareServicePort {
  findActivePost(postId: string): Promise<{
    id: string;
    status: 'active' | 'hidden' | 'removed';
    shares_count: number;
  } | null>;
  executeRegisterPostShare(params: {
    postId: string;
    userId: string;
    channel: ShareChannel;
    accessToken: string;
  }): Promise<{ sharesCount: number; recorded: boolean }>;
}

export function createSupabaseSharePort(): ShareServicePort {
  const admin = getServerSupabaseAdmin();
  if (!admin) {
    throw new ServiceError(503, 'SERVICE_UNAVAILABLE', 'Supabase não configurado no servidor.');
  }

  return {
    async findActivePost(postId: string) {
      const { data, error } = await admin
        .from('posts')
        .select('id, status, shares_count')
        .eq('id', postId)
        .maybeSingle();
      if (error) throw mapDatabaseError(error, 'Falha ao consultar publicação.');
      return (
        (data as {
          id: string;
          status: 'active' | 'hidden' | 'removed';
          shares_count: number;
        } | null) ?? null
      );
    },
    async executeRegisterPostShare({ postId, userId, channel, accessToken }) {
      // Caminho preferencial: executa a RPC SECURITY INVOKER da migração 002 com o JWT do usuário
      const userClient = createUserScopedSupabaseClient(accessToken);
      if (userClient) {
        const { data, error } = await userClient.rpc('register_post_share', {
          target_post_id: postId,
          target_channel: channel,
        });
        if (error) throw mapDatabaseError(error, 'Falha ao registrar compartilhamento.');
        const row = Array.isArray(data) ? data[0] : data;
        if (row && typeof row.shares_count === 'number') {
          return {
            sharesCount: row.shares_count,
            recorded: Boolean(row.recorded),
          };
        }
      }

      // Fallback seguro apenas no servidor caso VITE_SUPABASE_ANON_KEY não esteja no ambiente
      const fiveMinutesAgo = new Date(Date.now() - 5 * 60 * 1000).toISOString();
      const { count: recentCount, error: rateErr } = await admin
        .from('post_shares')
        .select('post_id', { count: 'exact', head: true })
        .eq('profile_id', userId)
        .gte('created_at', fiveMinutesAgo);
      if (rateErr) throw mapDatabaseError(rateErr, 'Falha ao validar limite de compartilhamentos.');
      if ((recentCount ?? 0) >= 20) {
        throw new ServiceError(
          429,
          'RATE_LIMITED',
          'Limite temporário de compartilhamentos atingido. Aguarde alguns minutos.',
        );
      }

      const { data: existingShare, error: checkErr } = await admin
        .from('post_shares')
        .select('post_id')
        .eq('post_id', postId)
        .eq('profile_id', userId)
        .maybeSingle();
      if (checkErr) throw mapDatabaseError(checkErr, 'Falha ao verificar compartilhamento.');

      let recorded = false;
      if (!existingShare) {
        const { error: insertErr } = await admin
          .from('post_shares')
          .upsert(
            {
              post_id: postId,
              profile_id: userId,
              share_channel: channel,
            },
            { onConflict: 'post_id,profile_id', ignoreDuplicates: true },
          );
        if (insertErr) throw mapDatabaseError(insertErr, 'Falha ao registrar compartilhamento.');
        recorded = true;
      }

      const { data: postRow } = await admin
        .from('posts')
        .select('shares_count')
        .eq('id', postId)
        .single();

      return {
        sharesCount: Number(postRow?.shares_count ?? 0),
        recorded,
      };
    },
  };
}

export async function registerCommunityPostShare(
  actor: AuthenticatedActor,
  postId: string,
  rawInput: unknown,
  port?: ShareServicePort,
): Promise<{ postId: string; sharesCount: number; recorded: boolean }> {
  if (!isValidUuid(postId)) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'ID da publicação inválido.');
  }

  const rawObj =
    rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {};
  if ('shares_count' in rawObj || 'sharesCount' in rawObj || 'profile_id' in rawObj) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      'Não é permitido manipular contadores ou identificador de usuário no compartilhamento.',
    );
  }

  const parsed = postShareSchema.safeParse(rawInput ?? {});
  if (!parsed.success) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Canal de compartilhamento inválido.',
      parsed.error.issues,
    );
  }

  const servicePort = port ?? createSupabaseSharePort();
  const post = await servicePort.findActivePost(postId);
  if (!post) {
    throw new ServiceError(404, 'NOT_FOUND', 'Publicação não encontrada.');
  }
  if (post.status !== 'active') {
    throw new ServiceError(
      409,
      'CONFLICT',
      'Não é possível compartilhar uma publicação removida ou indisponível.',
    );
  }

  const result = await servicePort.executeRegisterPostShare({
    postId,
    userId: actor.userId,
    channel: parsed.data.channel,
    accessToken: actor.accessToken,
  });

  return {
    postId,
    sharesCount: result.sharesCount,
    recorded: result.recorded,
  };
}
