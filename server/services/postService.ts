import {
  type PostStatus,
  checkPostMutationGuard,
  extractHashtags,
  inferPostMediaType,
  isValidUuid,
  postCreateSchema,
  postUpdateSchema,
  validateStoragePathOwnership,
} from '../../src/lib/domainRules.ts';
import { getServerSupabaseAdmin } from '../supabase.ts';
import type { AuthenticatedActor } from './authService.ts';
import { ServiceError, mapDatabaseError } from './errors.ts';

export interface PostRecord {
  id: string;
  author_id: string;
  vehicle_id: string | null;
  club_id: string | null;
  caption: string;
  media_urls: string[];
  media_type: 'none' | 'image' | 'video' | 'mixed';
  hashtags: string[];
  likes_count: number;
  comments_count: number;
  saves_count: number;
  shares_count: number;
  is_featured: boolean;
  status: PostStatus;
  created_at: string;
  updated_at: string;
}

export interface PostServicePort {
  findVehicleOwner(vehicleId: string): Promise<{ id: string; owner_id: string } | null>;
  findPostById(postId: string): Promise<PostRecord | null>;
  insertPost(payload: Record<string, unknown>): Promise<PostRecord>;
  updatePost(postId: string, patch: Record<string, unknown>): Promise<PostRecord>;
  deletePost(postId: string): Promise<void>;
}

function mapPostRow(row: Record<string, unknown>): PostRecord {
  const media = Array.isArray(row.media_urls)
    ? row.media_urls.filter((x): x is string => typeof x === 'string')
    : [];
  const tags = Array.isArray(row.hashtags)
    ? row.hashtags.filter((x): x is string => typeof x === 'string')
    : [];

  return {
    id: String(row.id),
    author_id: String(row.author_id),
    vehicle_id: row.vehicle_id ? String(row.vehicle_id) : null,
    club_id: row.club_id ? String(row.club_id) : null,
    caption: String(row.caption ?? ''),
    media_urls: media,
    media_type: (row.media_type as PostRecord['media_type']) ?? inferPostMediaType(media),
    hashtags: tags,
    likes_count: Number(row.likes_count ?? 0),
    comments_count: Number(row.comments_count ?? 0),
    saves_count: Number(row.saves_count ?? 0),
    shares_count: Number(row.shares_count ?? 0),
    is_featured: Boolean(row.is_featured),
    status: row.status as PostStatus,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at ?? row.created_at),
  };
}

export function createSupabasePostPort(): PostServicePort {
  const admin = getServerSupabaseAdmin();
  if (!admin) {
    throw new ServiceError(503, 'SERVICE_UNAVAILABLE', 'Supabase não configurado no servidor.');
  }

  return {
    async findVehicleOwner(vehicleId: string) {
      const { data, error } = await admin
        .from('vehicles')
        .select('id, owner_id')
        .eq('id', vehicleId)
        .maybeSingle();
      if (error) throw mapDatabaseError(error, 'Falha ao validar veículo vinculado.');
      return (data as { id: string; owner_id: string } | null) ?? null;
    },
    async findPostById(postId: string) {
      const { data, error } = await admin.from('posts').select('*').eq('id', postId).maybeSingle();
      if (error) throw mapDatabaseError(error, 'Falha ao localizar publicação.');
      return data ? mapPostRow(data as Record<string, unknown>) : null;
    },
    async insertPost(payload: Record<string, unknown>) {
      const { data, error } = await admin.from('posts').insert(payload).select('*').single();
      if (error) throw mapDatabaseError(error, 'Falha ao criar publicação.');
      return mapPostRow(data as Record<string, unknown>);
    },
    async updatePost(postId: string, patch: Record<string, unknown>) {
      const { data, error } = await admin
        .from('posts')
        .update(patch)
        .eq('id', postId)
        .select('*')
        .single();
      if (error) throw mapDatabaseError(error, 'Falha ao atualizar publicação.');
      return mapPostRow(data as Record<string, unknown>);
    },
    async deletePost(postId: string) {
      const { error } = await admin.from('posts').delete().eq('id', postId);
      if (error) throw mapDatabaseError(error, 'Falha ao excluir publicação.');
    },
  };
}

function validatePostMediaPaths(mediaUrls: string[], authorId: string): void {
  for (const mediaPath of mediaUrls) {
    const check = validateStoragePathOwnership({
      bucket: 'post-media',
      path: mediaPath,
      userId: authorId,
    });
    if (!check.valid) {
      throw new ServiceError(
        403,
        'FORBIDDEN',
        check.reason || 'Mídia informada não pertence à pasta do autor.',
      );
    }
  }
}

export async function createCommunityPost(
  actor: AuthenticatedActor,
  rawInput: unknown,
  port?: PostServicePort,
): Promise<PostRecord> {
  const rawObj =
    rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {};
  const forbiddenCreateKeys = [
    'author_id',
    'authorId',
    'likes_count',
    'likesCount',
    'comments_count',
    'commentsCount',
    'saves_count',
    'savesCount',
    'shares_count',
    'sharesCount',
    'is_featured',
    'isFeatured',
    'status',
  ];
  for (const key of forbiddenCreateKeys) {
    if (key in rawObj && rawObj[key] !== undefined) {
      throw new ServiceError(
        400,
        'VALIDATION_ERROR',
        'Campos de sistema, autoria ou contadores não podem ser enviados pelo cliente.',
      );
    }
  }

  const parsed = postCreateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Dados inválidos para criação da publicação.',
      parsed.error.issues,
    );
  }

  const servicePort = port ?? createSupabasePostPort();
  const { caption, vehicleId, clubId, mediaUrls, hashtags } = parsed.data;

  if (mediaUrls.length > 0) {
    validatePostMediaPaths(mediaUrls, actor.userId);
  }

  if (vehicleId) {
    const vehicle = await servicePort.findVehicleOwner(vehicleId);
    if (!vehicle) {
      throw new ServiceError(404, 'NOT_FOUND', 'Veículo vinculado não encontrado.');
    }
    if (vehicle.owner_id !== actor.userId) {
      throw new ServiceError(
        403,
        'FORBIDDEN',
        'Apenas veículos da sua própria Garagem podem ser vinculados à publicação.',
      );
    }
  }

  const normalizedTags = extractHashtags(caption, hashtags ?? []);
  const mediaType = inferPostMediaType(mediaUrls);

  return servicePort.insertPost({
    author_id: actor.userId,
    vehicle_id: vehicleId ?? null,
    club_id: clubId ?? null,
    caption,
    media_urls: mediaUrls,
    media_type: mediaType,
    hashtags: normalizedTags,
    likes_count: 0,
    comments_count: 0,
    saves_count: 0,
    shares_count: 0,
    is_featured: false,
    status: 'active',
  });
}

export async function updateCommunityPost(
  actor: AuthenticatedActor,
  postId: string,
  rawInput: unknown,
  port?: PostServicePort,
): Promise<PostRecord> {
  if (!isValidUuid(postId)) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'ID da publicação inválido.');
  }

  const rawObj =
    rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {};

  const servicePort = port ?? createSupabasePostPort();
  const existing = await servicePort.findPostById(postId);
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Publicação não encontrada.');
  }

  const guard = checkPostMutationGuard({
    actorId: actor.userId,
    postAuthorId: existing.author_id,
    currentStatus: existing.status,
    requestedStatus: typeof rawObj.status === 'string' ? rawObj.status : undefined,
    rawPayload: rawObj,
  });

  if (!guard.allowed) {
    throw new ServiceError(
      guard.statusCode,
      guard.statusCode === 403 ? 'FORBIDDEN' : 'VALIDATION_ERROR',
      guard.reason || 'Operação não permitida nesta publicação.',
    );
  }

  const parsed = postUpdateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Dados inválidos para atualização da publicação.',
      parsed.error.issues,
    );
  }

  if (parsed.data.mediaUrls !== undefined) {
    validatePostMediaPaths(parsed.data.mediaUrls, actor.userId);
  }

  if (parsed.data.vehicleId) {
    const vehicle = await servicePort.findVehicleOwner(parsed.data.vehicleId);
    if (!vehicle) {
      throw new ServiceError(404, 'NOT_FOUND', 'Veículo vinculado não encontrado.');
    }
    if (vehicle.owner_id !== actor.userId) {
      throw new ServiceError(
        403,
        'FORBIDDEN',
        'Apenas veículos da sua própria Garagem podem ser vinculados à publicação.',
      );
    }
  }

  const nextCaption = parsed.data.caption ?? existing.caption;
  const nextMedia = parsed.data.mediaUrls ?? existing.media_urls;
  if (nextCaption.trim().length === 0 && nextMedia.length === 0) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      'A publicação deve conter legenda ou ao menos uma mídia.',
    );
  }

  const patch: Record<string, unknown> = {};
  if (parsed.data.caption !== undefined) {
    patch.caption = parsed.data.caption;
    patch.hashtags = extractHashtags(parsed.data.caption, parsed.data.hashtags ?? []);
  } else if (parsed.data.hashtags !== undefined) {
    patch.hashtags = extractHashtags(existing.caption, parsed.data.hashtags);
  }
  if (parsed.data.vehicleId !== undefined) patch.vehicle_id = parsed.data.vehicleId;
  if (parsed.data.clubId !== undefined) patch.club_id = parsed.data.clubId;
  if (parsed.data.mediaUrls !== undefined) {
    patch.media_urls = parsed.data.mediaUrls;
    patch.media_type = inferPostMediaType(parsed.data.mediaUrls);
  }
  if (parsed.data.status !== undefined) patch.status = parsed.data.status;

  if (Object.keys(patch).length === 0) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'Nenhum campo informado para atualização.');
  }

  return servicePort.updatePost(postId, patch);
}

export async function deleteCommunityPost(
  actor: AuthenticatedActor,
  postId: string,
  port?: PostServicePort,
): Promise<{ deleted: true; postId: string }> {
  if (!isValidUuid(postId)) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'ID da publicação inválido.');
  }

  const servicePort = port ?? createSupabasePostPort();
  const existing = await servicePort.findPostById(postId);
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Publicação não encontrada.');
  }

  if (existing.author_id !== actor.userId) {
    throw new ServiceError(
      403,
      'FORBIDDEN',
      'Você não tem permissão para excluir a publicação de outro membro.',
    );
  }

  await servicePort.deletePost(postId);
  return { deleted: true, postId };
}
