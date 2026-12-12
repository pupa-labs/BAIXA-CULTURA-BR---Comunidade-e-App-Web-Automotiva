import {
  MODERATION_ROLES,
  STORAGE_BUCKET_CONFIG,
  type StorageBucket,
  buildOwnedStoragePath,
  normalizeSignedUrlTtl,
  parseStoragePathSegments,
  storageDeleteRequestSchema,
  storageSignedUrlRequestSchema,
  storageSignedUrlsBatchSchema,
  storageUploadRequestSchema,
  validateStorageFileMeta,
  validateStoragePathOwnership,
} from '../../src/lib/domainRules.ts';
import { getServerSupabaseAdmin } from '../supabase.ts';
import { type AuthenticatedActor, hasModulePermission } from './authService.ts';
import { ServiceError, mapDatabaseError } from './errors.ts';

export interface StoragePort {
  findVehicleOwnerAndPhotos(vehicleId: string): Promise<{
    id: string;
    owner_id: string;
    is_published: boolean;
    photos: string[];
  } | null>;
  findPostsByAuthorForMedia(authorId: string): Promise<
    Array<{
      id: string;
      author_id: string;
      status: 'active' | 'hidden' | 'removed';
      media_urls: string[];
    }>
  >;
  hasOpenReportForPost(postId: string): Promise<boolean>;
  createSignedUploadUrl(
    bucket: StorageBucket,
    path: string,
  ): Promise<{ signedUrl: string; token: string; path: string }>;
  createSignedUrl(bucket: StorageBucket, path: string, expiresInSeconds: number): Promise<string>;
  getPublicUrl(bucket: 'avatars', path: string): string;
  removeObjects(bucket: StorageBucket, paths: string[]): Promise<void>;
}

function normalizeJsonStringArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === 'string');
}

function pathMatchesMediaList(mediaList: string[], targetPath: string): boolean {
  const cleanTarget = targetPath.trim();
  const suffix = `/${cleanTarget}`;
  return mediaList.some((entry) => {
    const val = entry.trim();
    return val === cleanTarget || val.endsWith(suffix);
  });
}

export function createSupabaseStoragePort(): StoragePort {
  const admin = getServerSupabaseAdmin();
  if (!admin) {
    throw new ServiceError(
      503,
      'SERVICE_UNAVAILABLE',
      'Supabase Storage não configurado no servidor.',
    );
  }

  return {
    async findVehicleOwnerAndPhotos(vehicleId: string) {
      const { data, error } = await admin
        .from('vehicles')
        .select('id, owner_id, is_published, photos')
        .eq('id', vehicleId)
        .maybeSingle();
      if (error) throw mapDatabaseError(error, 'Falha ao verificar veículo no Storage.');
      if (!data) return null;
      return {
        id: data.id as string,
        owner_id: data.owner_id as string,
        is_published: Boolean(data.is_published),
        photos: normalizeJsonStringArray(data.photos),
      };
    },
    async findPostsByAuthorForMedia(authorId: string) {
      const { data, error } = await admin
        .from('posts')
        .select('id, author_id, status, media_urls')
        .eq('author_id', authorId);
      if (error) throw mapDatabaseError(error, 'Falha ao verificar mídia da publicação.');
      return (data ?? []).map((row) => ({
        id: row.id as string,
        author_id: row.author_id as string,
        status: row.status as 'active' | 'hidden' | 'removed',
        media_urls: normalizeJsonStringArray(row.media_urls),
      }));
    },
    async hasOpenReportForPost(postId: string) {
      const { count, error } = await admin
        .from('moderation_reports')
        .select('id', { count: 'exact', head: true })
        .eq('target_type', 'post')
        .eq('target_id', postId)
        .in('status', ['open', 'reviewing']);
      if (error) throw mapDatabaseError(error, 'Falha ao verificar denúncias da publicação.');
      return (count ?? 0) > 0;
    },
    async createSignedUploadUrl(bucket: StorageBucket, path: string) {
      const { data, error } = await admin.storage.from(bucket).createSignedUploadUrl(path);
      if (error || !data) {
        throw new ServiceError(
          500,
          'STORAGE_ERROR',
          error?.message || 'Falha ao gerar autorização de upload no Storage.',
        );
      }
      return {
        signedUrl: data.signedUrl,
        token: data.token,
        path: data.path,
      };
    },
    async createSignedUrl(bucket: StorageBucket, path: string, expiresInSeconds: number) {
      const { data, error } = await admin.storage
        .from(bucket)
        .createSignedUrl(path, expiresInSeconds);
      if (error || !data?.signedUrl) {
        throw new ServiceError(
          500,
          'STORAGE_ERROR',
          error?.message || 'Falha ao assinar URL do arquivo privado.',
        );
      }
      return data.signedUrl;
    },
    getPublicUrl(bucket: 'avatars', path: string) {
      const { data } = admin.storage.from(bucket).getPublicUrl(path);
      return data.publicUrl;
    },
    async removeObjects(bucket: StorageBucket, paths: string[]) {
      const { error } = await admin.storage.from(bucket).remove(paths);
      if (error) {
        throw new ServiceError(
          500,
          'STORAGE_ERROR',
          error.message || 'Falha ao remover arquivo do Storage.',
        );
      }
    },
  };
}

export async function prepareAuthorizedUpload(
  actor: AuthenticatedActor,
  rawInput: unknown,
  storagePort?: StoragePort,
): Promise<{
  bucket: StorageBucket;
  path: string;
  signedUrl: string;
  token: string;
  isPublicBucket: boolean;
  maxBytes: number;
}> {
  const parsed = storageUploadRequestSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Dados inválidos para upload.',
      parsed.error.issues,
    );
  }

  const { bucket, filename, mimeType, fileSizeBytes, vehicleId, postKey } = parsed.data;

  const fileCheck = validateStorageFileMeta({ bucket, mimeType, fileSizeBytes });
  if (!fileCheck.valid) {
    throw new ServiceError(400, 'VALIDATION_ERROR', fileCheck.reason ?? 'Arquivo inválido.');
  }

  const port = storagePort ?? createSupabaseStoragePort();

  if (bucket === 'vehicle-photos') {
    if (!vehicleId) {
      throw new ServiceError(
        400,
        'VALIDATION_ERROR',
        'Informe o veículo da Garagem antes de enviar fotos.',
      );
    }
    const vehicle = await port.findVehicleOwnerAndPhotos(vehicleId);
    if (!vehicle) {
      throw new ServiceError(404, 'NOT_FOUND', 'Veículo não encontrado na Garagem.');
    }
    if (vehicle.owner_id !== actor.userId) {
      throw new ServiceError(
        403,
        'FORBIDDEN',
        'Você não pode enviar fotos para o veículo de outro usuário.',
      );
    }
  }

  let targetPath: string;
  try {
    targetPath = buildOwnedStoragePath({
      bucket,
      userId: actor.userId,
      filename,
      vehicleId,
      postKey,
    });
  } catch (err) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      err instanceof Error ? err.message : 'Caminho de upload inválido.',
    );
  }

  const signedUpload = await port.createSignedUploadUrl(bucket, targetPath);

  return {
    bucket,
    path: signedUpload.path,
    signedUrl: signedUpload.signedUrl,
    token: signedUpload.token,
    isPublicBucket: STORAGE_BUCKET_CONFIG[bucket].isPublic,
    maxBytes: STORAGE_BUCKET_CONFIG[bucket].maxBytes,
  };
}

async function authorizePrivateObjectRead(
  actor: AuthenticatedActor | null,
  bucket: 'vehicle-photos' | 'post-media',
  path: string,
  port: StoragePort,
): Promise<void> {
  const segments = parseStoragePathSegments(path);
  if (!segments.valid || !segments.ownerId || !segments.scopeId) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'Caminho de mídia privada inválido.');
  }

  const isOwner = Boolean(
    actor && actor.userId.toLowerCase() === segments.ownerId.toLowerCase(),
  );
  const isModerator = Boolean(actor && hasModulePermission(actor.role, MODERATION_ROLES));

  if (bucket === 'vehicle-photos') {
    const vehicle = await port.findVehicleOwnerAndPhotos(segments.scopeId);
    if (!vehicle || vehicle.owner_id.toLowerCase() !== segments.ownerId.toLowerCase()) {
      throw new ServiceError(404, 'NOT_FOUND', 'Arquivo de veículo não encontrado.');
    }

    if (isOwner) {
      return;
    }

    if (!vehicle.is_published) {
      throw new ServiceError(
        403,
        'FORBIDDEN',
        'Fotos de veículos privados são acessíveis apenas pelo proprietário.',
      );
    }

    if (!pathMatchesMediaList(vehicle.photos, path)) {
      throw new ServiceError(
        403,
        'FORBIDDEN',
        'Acesso negado: arquivo não vinculado à galeria publicada do veículo.',
      );
    }
    return;
  }

  // bucket === 'post-media'
  if (isOwner) {
    return;
  }

  const authorPosts = await port.findPostsByAuthorForMedia(segments.ownerId);
  const matchingPosts = authorPosts.filter((p) => pathMatchesMediaList(p.media_urls, path));

  if (matchingPosts.some((p) => p.status === 'active')) {
    return;
  }

  if (isModerator) {
    for (const post of matchingPosts) {
      if (await port.hasOpenReportForPost(post.id)) {
        return;
      }
    }
  }

  throw new ServiceError(
    403,
    'FORBIDDEN',
    'Acesso negado à mídia privada desta publicação.',
  );
}

export async function resolveAuthorizedSignedUrl(
  actor: AuthenticatedActor | null,
  rawInput: unknown,
  storagePort?: StoragePort,
): Promise<{
  bucket: 'vehicle-photos' | 'post-media';
  path: string;
  signedUrl: string;
  expiresInSeconds: number;
  expiresAt: string;
}> {
  const parsed = storageSignedUrlRequestSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Parâmetros inválidos para assinatura de URL.',
      parsed.error.issues,
    );
  }

  const { bucket, path } = parsed.data;
  const expiresInSeconds = normalizeSignedUrlTtl(parsed.data.expiresInSeconds);
  const port = storagePort ?? createSupabaseStoragePort();

  await authorizePrivateObjectRead(actor, bucket, path, port);

  const signedUrl = await port.createSignedUrl(bucket, path, expiresInSeconds);
  const expiresAt = new Date(Date.now() + expiresInSeconds * 1000).toISOString();

  return {
    bucket,
    path,
    signedUrl,
    expiresInSeconds,
    expiresAt,
  };
}

export async function resolveAuthorizedSignedUrlsBatch(
  actor: AuthenticatedActor | null,
  rawInput: unknown,
  storagePort?: StoragePort,
): Promise<{
  expiresInSeconds: number;
  results: Array<{
    bucket: 'vehicle-photos' | 'post-media';
    path: string;
    authorized: boolean;
    signedUrl: string | null;
    reason: string | null;
  }>;
}> {
  const parsed = storageSignedUrlsBatchSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Lista de arquivos inválida.',
      parsed.error.issues,
    );
  }

  const expiresInSeconds = normalizeSignedUrlTtl(parsed.data.expiresInSeconds);
  const port = storagePort ?? createSupabaseStoragePort();

  const results = await Promise.all(
    parsed.data.items.map(async (item) => {
      try {
        await authorizePrivateObjectRead(actor, item.bucket, item.path, port);
        const signedUrl = await port.createSignedUrl(item.bucket, item.path, expiresInSeconds);
        return {
          bucket: item.bucket,
          path: item.path,
          authorized: true,
          signedUrl,
          reason: null,
        };
      } catch (err) {
        const message =
          err instanceof ServiceError ? err.message : 'Não autorizado para acessar este arquivo.';
        return {
          bucket: item.bucket,
          path: item.path,
          authorized: false,
          signedUrl: null,
          reason: message,
        };
      }
    }),
  );

  return { expiresInSeconds, results };
}

export async function deleteOwnedStorageObject(
  actor: AuthenticatedActor,
  rawInput: unknown,
  storagePort?: StoragePort,
): Promise<{ bucket: StorageBucket; path: string; deleted: true }> {
  const parsed = storageDeleteRequestSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Dados inválidos para exclusão de arquivo.',
      parsed.error.issues,
    );
  }

  const { bucket, path } = parsed.data;
  const ownership = validateStoragePathOwnership({
    bucket,
    path,
    userId: actor.userId,
  });

  if (!ownership.valid) {
    throw new ServiceError(
      403,
      'FORBIDDEN',
      ownership.reason || 'Você só pode excluir arquivos do seu próprio diretório.',
    );
  }

  const port = storagePort ?? createSupabaseStoragePort();

  if (bucket === 'vehicle-photos') {
    const segments = parseStoragePathSegments(path);
    if (segments.scopeId) {
      const vehicle = await port.findVehicleOwnerAndPhotos(segments.scopeId);
      if (vehicle && vehicle.owner_id !== actor.userId) {
        throw new ServiceError(
          403,
          'FORBIDDEN',
          'Você não pode excluir fotos de veículos de outro membro.',
        );
      }
    }
  }

  await port.removeObjects(bucket, [path]);
  return { bucket, path, deleted: true };
}
