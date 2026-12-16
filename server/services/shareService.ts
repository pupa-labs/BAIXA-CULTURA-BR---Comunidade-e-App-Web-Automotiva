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

export interface RpcClientLike {
  rpc(
    fn: string,
    args: { target_post_id: string; target_channel: string },
  ): PromiseLike<{ data: unknown; error: unknown }>;
}

export interface ShareAdminClientLike {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): {
        maybeSingle(): PromiseLike<{ data: unknown; error: unknown }>;
      };
    };
  };
}

export interface ShareSupabaseDeps {
  getAdminClient?: () => ShareAdminClientLike | null;
  createUserClient?: (accessToken: string) => RpcClientLike | null;
}

export function parseRegisterPostShareRpcResult(data: unknown): {
  sharesCount: number;
  recorded: boolean;
} {
  let row: unknown = data;

  if (Array.isArray(data)) {
    if (data.length !== 1) {
      throw new ServiceError(
        502,
        'INTERNAL_ERROR',
        'Resposta inválida do serviço de banco ao registrar compartilhamento.',
      );
    }
    row = data[0];
  }

  if (typeof row !== 'object' || row === null || Array.isArray(row)) {
    throw new ServiceError(
      502,
      'INTERNAL_ERROR',
      'Resposta inválida do serviço de banco ao registrar compartilhamento.',
    );
  }

  const record = row as Record<string, unknown>;
  if (
    !Object.prototype.hasOwnProperty.call(record, 'shares_count') ||
    !Object.prototype.hasOwnProperty.call(record, 'recorded')
  ) {
    throw new ServiceError(
      502,
      'INTERNAL_ERROR',
      'Resposta incompleta do serviço de banco ao registrar compartilhamento.',
    );
  }

  const sharesCount = record.shares_count;
  const recorded = record.recorded;

  if (typeof sharesCount !== 'number' || !Number.isInteger(sharesCount) || sharesCount < 0) {
    throw new ServiceError(
      502,
      'INTERNAL_ERROR',
      'Contador de compartilhamentos inválido retornado pelo banco.',
    );
  }

  if (typeof recorded !== 'boolean') {
    throw new ServiceError(
      502,
      'INTERNAL_ERROR',
      'Indicador de registro inválido retornado pelo banco.',
    );
  }

  return { sharesCount, recorded };
}

export function createSupabaseSharePort(deps?: ShareSupabaseDeps): ShareServicePort {
  const getAdmin = deps?.getAdminClient ?? getServerSupabaseAdmin;
  const createUserClient = deps?.createUserClient ?? createUserScopedSupabaseClient;
  const admin = getAdmin();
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
    async executeRegisterPostShare({ postId, channel, accessToken }) {
      const cleanToken = accessToken.trim();
      if (!cleanToken) {
        throw new ServiceError(
          401,
          'UNAUTHORIZED',
          'Sessão do usuário ausente para registrar compartilhamento.',
        );
      }

      const userClient = createUserClient(cleanToken);
      if (!userClient) {
        throw new ServiceError(
          503,
          'SERVICE_UNAVAILABLE',
          'Cliente Supabase do usuário indisponível. Verifique a configuração da chave anônima no servidor.',
        );
      }

      let rpcResult: { data: unknown; error: unknown };
      try {
        rpcResult = await userClient.rpc('register_post_share', {
          target_post_id: postId,
          target_channel: channel,
        });
      } catch (err) {
        throw mapDatabaseError(err, 'Falha ao registrar compartilhamento.');
      }

      if (rpcResult.error) {
        throw mapDatabaseError(rpcResult.error, 'Falha ao registrar compartilhamento.');
      }

      return parseRegisterPostShareRpcResult(rpcResult.data);
    },
  };
}

const FORBIDDEN_SHARE_KEYS = [
  'shares_count',
  'sharesCount',
  'profile_id',
  'profileId',
  'user_id',
  'userId',
  'post_id',
  'postId',
  'recorded',
] as const;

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
    rawInput && typeof rawInput === 'object' && !Array.isArray(rawInput)
      ? (rawInput as Record<string, unknown>)
      : {};
  for (const key of FORBIDDEN_SHARE_KEYS) {
    if (key in rawObj && rawObj[key] !== undefined) {
      throw new ServiceError(
        400,
        'VALIDATION_ERROR',
        'Não é permitido manipular contadores, registro ou identificadores de usuário no compartilhamento.',
      );
    }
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
