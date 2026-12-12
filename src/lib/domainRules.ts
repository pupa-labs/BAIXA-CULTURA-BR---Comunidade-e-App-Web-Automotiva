import { z } from 'zod';

export const MARKETPLACE_CATEGORIES = [
  'Rodas',
  'Pneus',
  'Suspensão',
  'Acessórios',
  'Peças',
  'Som automotivo',
  'Estética',
  'Produtos personalizados',
  'Veículos',
  'Serviços',
] as const;

export const ARENA_CATEGORIES = [
  'Antigos',
  'Rebaixados',
  'Fixa',
  'Fixa com mola',
  'Fixa sem mola',
  'Ar',
  'Rosca',
  'Intermediário',
  'PRO',
  '0,0',
] as const;

export const SUSPENSION_TYPES = [
  'Fixa',
  'Fixa com mola',
  'Fixa sem mola',
  'Ar',
  'Rosca',
  'Original',
] as const;

export interface BrandLogoDimensions {
  width: number;
  height: number;
}

export const OFFICIAL_LOGO_ASPECT_RATIO = 1094 / 621;

export interface ArenaVoteEligibilityInput {
  voterId: string;
  isVerified: boolean;
  challengerId: string;
  opponentId: string;
  alreadyVoted: boolean;
}

export interface ArenaVoteEligibilityResult {
  allowed: boolean;
  reason: string | null;
}

export function validateArenaVoteEligibility(
  input: ArenaVoteEligibilityInput,
): ArenaVoteEligibilityResult {
  if (!input.voterId) {
    return { allowed: false, reason: 'Entre na sua conta para votar na BC ARENA.' };
  }
  if (!input.isVerified) {
    return { allowed: false, reason: 'Somente usuários verificados podem votar.' };
  }
  if (input.voterId === input.challengerId || input.voterId === input.opponentId) {
    return { allowed: false, reason: 'Participantes não podem votar na própria batalha.' };
  }
  if (input.alreadyVoted) {
    return { allowed: false, reason: 'Cada conta verificada vota apenas uma vez por batalha.' };
  }
  return { allowed: true, reason: null };
}

export function validateClassicVehicleAge(
  vehicleYear: number,
  minAgeYears: number,
  referenceYear: number = new Date().getFullYear(),
): { eligible: boolean; ageYears: number; reason: string | null } {
  const ageYears = Math.max(0, referenceYear - vehicleYear);
  if (ageYears < minAgeYears) {
    return {
      eligible: false,
      ageYears,
      reason: `Categoria Antigos exige idade mínima configurada de ${minAgeYears} anos (veículo com ${ageYears} anos).`,
    };
  }
  return { eligible: true, ageYears, reason: null };
}

export function calculateArenaPoints(basePoints: number, _isProMember: boolean): number {
  // Regra oficial BC ARENA: assinatura PRO não aumenta pontuação nem modifica classificação.
  return basePoints;
}

export function normalizePagination(
  rawPage: number | undefined,
  rawPageSize: number | undefined,
): { page: number; pageSize: number; from: number; to: number } {
  const page = Number.isFinite(rawPage) && (rawPage ?? 0) >= 1 ? Math.floor(rawPage!) : 1;
  const pageSize =
    Number.isFinite(rawPageSize) && (rawPageSize ?? 0) >= 1
      ? Math.min(50, Math.floor(rawPageSize!))
      : 10;
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  return { page, pageSize, from, to };
}

export const VEHICLE_HISTORY_ENTRY_TYPES = [
  'projeto',
  'manutencao',
  'upgrade',
  'evento',
  'premiacao',
  'outro',
] as const;

export type VehicleHistoryEntryType = (typeof VEHICLE_HISTORY_ENTRY_TYPES)[number];

export const STORAGE_BUCKETS = ['avatars', 'vehicle-photos', 'post-media'] as const;
export type StorageBucket = (typeof STORAGE_BUCKETS)[number];

export interface StorageBucketPolicyConfig {
  isPublic: boolean;
  maxBytes: number;
  allowedMimeTypes: readonly string[];
  minFolderDepth: number;
}

export const STORAGE_BUCKET_CONFIG: Record<StorageBucket, StorageBucketPolicyConfig> = {
  avatars: {
    isPublic: true,
    maxBytes: 5 * 1024 * 1024, // 5 MB (alinhado com migração 002)
    allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    minFolderDepth: 1,
  },
  'vehicle-photos': {
    isPublic: false,
    maxBytes: 10 * 1024 * 1024, // 10 MB (alinhado com migração 002)
    allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    minFolderDepth: 2,
  },
  'post-media': {
    isPublic: false,
    maxBytes: 50 * 1024 * 1024, // 50 MB (alinhado com migração 002)
    allowedMimeTypes: ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm'],
    minFolderDepth: 2,
  },
};

export const SIGNED_URL_DEFAULT_TTL_SECONDS = 300;
export const SIGNED_URL_MIN_TTL_SECONDS = 60;
export const SIGNED_URL_MAX_TTL_SECONDS = 3600;
export const MAX_VEHICLE_PHOTOS = 12;
export const MAX_POST_MEDIA = 10;

export const POST_STATUS_VALUES = ['active', 'hidden', 'removed'] as const;
export type PostStatus = (typeof POST_STATUS_VALUES)[number];

export const REPORT_TARGET_TYPES = [
  'post',
  'comment',
  'vehicle',
  'profile',
  'listing',
  'club',
  'event',
] as const;
export type ReportTargetType = (typeof REPORT_TARGET_TYPES)[number];

export const SHARE_CHANNELS = ['link', 'native', 'internal'] as const;
export type ShareChannel = (typeof SHARE_CHANNELS)[number];

export const MODERATION_ROLES = ['moderator', 'admin', 'super_admin'] as const;
export const ADMIN_ONLY_ROLES = ['admin', 'super_admin'] as const;

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_STORAGE_PATH_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/;

export function isValidUuid(value: string): boolean {
  return UUID_REGEX.test(value.trim());
}

export function normalizeSignedUrlTtl(rawSeconds?: number): number {
  if (typeof rawSeconds !== 'number' || !Number.isFinite(rawSeconds)) {
    return SIGNED_URL_DEFAULT_TTL_SECONDS;
  }
  const rounded = Math.floor(rawSeconds);
  return Math.min(SIGNED_URL_MAX_TTL_SECONDS, Math.max(SIGNED_URL_MIN_TTL_SECONDS, rounded));
}

export function validateStorageFileMeta(params: {
  bucket: StorageBucket;
  mimeType: string;
  fileSizeBytes: number;
}): { valid: boolean; reason: string | null } {
  const config = STORAGE_BUCKET_CONFIG[params.bucket];
  if (!config) {
    return { valid: false, reason: 'Bucket de armazenamento inválido.' };
  }
  const normalizedMime = params.mimeType.trim().toLowerCase();
  if (!config.allowedMimeTypes.includes(normalizedMime)) {
    return {
      valid: false,
      reason: `Tipo de arquivo não permitido para ${params.bucket}. Aceitos: ${config.allowedMimeTypes.join(', ')}.`,
    };
  }
  if (!Number.isFinite(params.fileSizeBytes) || params.fileSizeBytes <= 0) {
    return { valid: false, reason: 'Tamanho de arquivo inválido.' };
  }
  if (params.fileSizeBytes > config.maxBytes) {
    const maxMb = Math.round(config.maxBytes / (1024 * 1024));
    return {
      valid: false,
      reason: `Arquivo excede o limite máximo de ${maxMb} MB permitido para ${params.bucket}.`,
    };
  }
  return { valid: true, reason: null };
}

export function sanitizeStorageFilename(rawFilename: string): string {
  const base = rawFilename.split(/[\\/]/).pop()?.trim() ?? '';
  const cleaned = base
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^\.+/, '');
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Nome de arquivo inválido para armazenamento.');
  }
  return cleaned.slice(0, 120);
}

export function isSafeStoragePath(rawPath: string): boolean {
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.length > 350) return false;
  if (trimmed.startsWith('/') || trimmed.endsWith('/')) return false;
  if (trimmed.includes('..') || trimmed.includes('\\') || trimmed.includes('//')) return false;
  if (trimmed.includes('?') || trimmed.includes('#')) return false;
  if (/^(https?:|data:|javascript:|blob:)/i.test(trimmed)) return false;
  return SAFE_STORAGE_PATH_REGEX.test(trimmed);
}

export function parseStoragePathSegments(rawPath: string): {
  valid: boolean;
  ownerId: string | null;
  scopeId: string | null;
  filename: string | null;
  segments: string[];
} {
  if (!isSafeStoragePath(rawPath)) {
    return { valid: false, ownerId: null, scopeId: null, filename: null, segments: [] };
  }
  const segments = rawPath.trim().split('/');
  if (segments.length < 2) {
    return { valid: false, ownerId: null, scopeId: null, filename: null, segments };
  }
  const ownerId = segments[0];
  if (!isValidUuid(ownerId)) {
    return { valid: false, ownerId: null, scopeId: null, filename: null, segments };
  }
  const scopeId = segments.length >= 3 ? segments[1] : null;
  const filename = segments[segments.length - 1] ?? null;
  return { valid: true, ownerId, scopeId, filename, segments };
}

export function buildOwnedStoragePath(params: {
  bucket: StorageBucket;
  userId: string;
  filename: string;
  vehicleId?: string;
  postKey?: string;
}): string {
  if (!isValidUuid(params.userId)) {
    throw new Error('Identificador de usuário inválido para diretório de armazenamento.');
  }
  const safeName = sanitizeStorageFilename(params.filename);

  if (params.bucket === 'avatars') {
    return `${params.userId}/${safeName}`;
  }
  if (params.bucket === 'vehicle-photos') {
    if (!params.vehicleId || !isValidUuid(params.vehicleId)) {
      throw new Error('vehicleId válido é obrigatório para upload em vehicle-photos.');
    }
    return `${params.userId}/${params.vehicleId}/${safeName}`;
  }
  const scope = (params.postKey ?? '').trim();
  if (!scope || !/^[a-zA-Z0-9_-]{4,64}$/.test(scope)) {
    throw new Error('Identificador da publicação inválido para upload em post-media.');
  }
  return `${params.userId}/${scope}/${safeName}`;
}

export function validateStoragePathOwnership(params: {
  bucket: StorageBucket;
  path: string;
  userId: string;
  vehicleId?: string;
}): { valid: boolean; reason: string | null } {
  const parsed = parseStoragePathSegments(params.path);
  if (!parsed.valid || !parsed.ownerId) {
    return { valid: false, reason: 'Caminho de arquivo inválido ou inseguro.' };
  }
  const minDepth = STORAGE_BUCKET_CONFIG[params.bucket].minFolderDepth;
  if (parsed.segments.length - 1 < minDepth) {
    return {
      valid: false,
      reason: `Estrutura de diretório insuficiente para o bucket ${params.bucket}.`,
    };
  }
  if (parsed.ownerId.toLowerCase() !== params.userId.trim().toLowerCase()) {
    return { valid: false, reason: 'Acesso negado: o arquivo pertence a outro usuário.' };
  }
  if (params.bucket === 'vehicle-photos') {
    if (!parsed.scopeId || !isValidUuid(parsed.scopeId)) {
      return { valid: false, reason: 'Caminho de foto de veículo exige UUID de veículo válido.' };
    }
    if (params.vehicleId && parsed.scopeId.toLowerCase() !== params.vehicleId.trim().toLowerCase()) {
      return { valid: false, reason: 'Foto não corresponde ao veículo informado.' };
    }
  }
  return { valid: true, reason: null };
}

export function extractHashtags(caption: string, explicitTags: string[] = []): string[] {
  const collected = new Map<string, string>();
  const matches = caption.match(/#[a-zA-Z0-9_À-ÖØ-öø-ÿ]{2,40}/g) ?? [];

  for (const raw of [...explicitTags, ...matches]) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const normalized = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
    if (!/^#[a-zA-Z0-9_À-ÖØ-öø-ÿ]{2,40}$/.test(normalized)) continue;
    const key = normalized.toLowerCase();
    if (!collected.has(key)) {
      collected.set(key, normalized);
    }
    if (collected.size >= 15) break;
  }

  return Array.from(collected.values());
}

export function inferPostMediaType(mediaUrls: string[]): 'none' | 'image' | 'video' | 'mixed' {
  if (!mediaUrls || mediaUrls.length === 0) return 'none';
  let hasVideo = false;
  let hasImage = false;
  for (const url of mediaUrls) {
    if (/\.(mp4|webm)(\?.*)?$/i.test(url.trim())) {
      hasVideo = true;
    } else {
      hasImage = true;
    }
  }
  if (hasVideo && hasImage) return 'mixed';
  if (hasVideo) return 'video';
  return 'image';
}

export function checkVehicleBattleMutationGuard(params: {
  operation: 'update' | 'delete';
  hasActiveBattle: boolean;
  hasAnyBattleHistory: boolean;
  current?: {
    brand: string;
    model: string;
    year: number;
    suspension_type: string;
    wheel_diameter_inch: number | null;
    is_published: boolean;
  };
  patch?: {
    brand?: string;
    model?: string;
    year?: number;
    suspensionType?: string;
    wheelDiameterInch?: number | null;
    isPublished?: boolean;
  };
}): { allowed: boolean; reason: string | null } {
  if (params.operation === 'delete') {
    if (params.hasActiveBattle) {
      return {
        allowed: false,
        reason: 'Veículo vinculado a uma batalha ativa da BC ARENA não pode ser excluído.',
      };
    }
    if (params.hasAnyBattleHistory) {
      return {
        allowed: false,
        reason:
          'Veículo com histórico oficial registrado na BC ARENA não pode ser excluído; ajuste sua visibilidade para privado.',
      };
    }
    return { allowed: true, reason: null };
  }

  if (params.hasActiveBattle && params.current && params.patch) {
    const p = params.patch;
    const c = params.current;
    const lockedChanged =
      (p.brand !== undefined && p.brand !== c.brand) ||
      (p.model !== undefined && p.model !== c.model) ||
      (p.year !== undefined && p.year !== c.year) ||
      (p.suspensionType !== undefined && p.suspensionType !== c.suspension_type) ||
      (p.wheelDiameterInch !== undefined && p.wheelDiameterInch !== c.wheel_diameter_inch) ||
      (p.isPublished !== undefined && p.isPublished !== c.is_published);

    if (lockedChanged) {
      return {
        allowed: false,
        reason:
          'Dados técnicos de classificação e visibilidade do veículo não podem ser alterados durante batalha ativa na BC ARENA.',
      };
    }
  }

  return { allowed: true, reason: null };
}

export function checkPostMutationGuard(params: {
  actorId: string;
  postAuthorId: string;
  currentStatus: PostStatus;
  requestedStatus?: string;
  rawPayload?: Record<string, unknown>;
}): { allowed: boolean; statusCode: 400 | 403; reason: string | null } {
  if (params.actorId !== params.postAuthorId) {
    return {
      allowed: false,
      statusCode: 403,
      reason: 'Você não tem permissão para alterar a publicação de outro membro.',
    };
  }

  const forbiddenFields = [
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
    'author_id',
    'authorId',
  ];

  if (params.rawPayload) {
    for (const key of forbiddenFields) {
      if (key in params.rawPayload && params.rawPayload[key] !== undefined) {
        return {
          allowed: false,
          statusCode: 400,
          reason:
            'Alteração direta de contadores, destaque ou autoria da publicação é proibida.',
        };
      }
    }
  }

  if (
    params.currentStatus === 'removed' &&
    params.requestedStatus !== undefined &&
    params.requestedStatus !== 'removed'
  ) {
    return {
      allowed: false,
      statusCode: 403,
      reason: 'Publicação removida pela moderação não pode ser reativada pelo autor.',
    };
  }

  if (
    params.requestedStatus !== undefined &&
    params.requestedStatus !== 'active' &&
    params.requestedStatus !== 'hidden'
  ) {
    return {
      allowed: false,
      statusCode: 403,
      reason: 'Status administrativo permitido apenas para moderação autorizada.',
    };
  }

  return { allowed: true, statusCode: 400, reason: null };
}

export const loginSchema = z.object({
  email: z.string().email('Informe um e-mail válido.'),
  password: z.string().min(6, 'A senha deve ter no mínimo 6 caracteres.'),
});

export const registerSchema = z.object({
  fullName: z.string().min(3, 'Informe seu nome completo.'),
  username: z
    .string()
    .min(3, 'Nome de usuário deve ter ao menos 3 caracteres.')
    .regex(/^[a-zA-Z0-9._]+$/, 'Use apenas letras, números, ponto ou underline.'),
  city: z.string().min(2, 'Informe sua cidade.'),
  state: z.string().length(2, 'Informe a sigla do estado (ex: MG).'),
  email: z.string().email('Informe um e-mail válido.'),
  password: z.string().min(6, 'A senha deve ter no mínimo 6 caracteres.'),
});

const safeStoragePathSchema = z
  .string()
  .trim()
  .min(1, 'Caminho de arquivo inválido.')
  .max(350, 'Caminho de arquivo muito longo.')
  .refine(isSafeStoragePath, 'Caminho de mídia inválido ou inseguro.');

export const vehicleSchema = z.object({
  brand: z.string().trim().min(2, 'Informe a marca do veículo.').max(80),
  model: z.string().trim().min(1, 'Informe o modelo do veículo.').max(80),
  year: z.coerce.number().int().min(1900, 'Ano inválido.').max(2035, 'Ano inválido.'),
  version: z.string().trim().max(80).optional(),
  bodyStyle: z.string().trim().max(60).optional(),
  engine: z.string().trim().min(2, 'Informe o motor.').max(100),
  suspensionType: z.string().trim().min(2, 'Selecione o tipo de suspensão.').max(60),
  wheels: z.string().trim().max(80).optional(),
  wheelDiameterInch: z.coerce.number().int().min(12, 'Aro mínimo 12.').max(26, 'Aro máximo 26.'),
  modifications: z.string().trim().max(800, 'Máximo de 800 caracteres.').optional(),
  preparation: z.string().trim().max(800, 'Máximo de 800 caracteres.').optional(),
  description: z.string().trim().max(600, 'Máximo de 600 caracteres.').optional(),
  photos: z
    .array(safeStoragePathSchema)
    .max(MAX_VEHICLE_PHOTOS, `Um veículo pode ter no máximo ${MAX_VEHICLE_PHOTOS} fotos.`)
    .optional(),
  isPublished: z.boolean().optional(),
});

export const vehicleUpdateSchema = vehicleSchema.partial().strict();

export const vehicleHistorySchema = z.object({
  entryType: z.enum(VEHICLE_HISTORY_ENTRY_TYPES).default('projeto'),
  title: z
    .string()
    .trim()
    .min(2, 'Informe um título para o registro.')
    .max(120, 'Título deve ter no máximo 120 caracteres.'),
  description: z.string().trim().max(1000, 'Descrição deve ter no máximo 1000 caracteres.').default(''),
  eventDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Informe a data no formato AAAA-MM-DD.')
    .optional(),
});

export const postCreateSchema = z
  .object({
    caption: z.string().trim().max(2200, 'Legenda deve ter no máximo 2200 caracteres.').default(''),
    vehicleId: z.string().uuid('ID de veículo inválido.').nullable().optional(),
    clubId: z.string().uuid('ID de clube inválido.').nullable().optional(),
    mediaUrls: z
      .array(safeStoragePathSchema)
      .max(MAX_POST_MEDIA, `Uma publicação pode conter no máximo ${MAX_POST_MEDIA} arquivos.`)
      .default([]),
    hashtags: z.array(z.string().trim().min(2).max(45)).max(15).optional(),
  })
  .refine((data) => data.caption.trim().length > 0 || data.mediaUrls.length > 0, {
    message: 'A publicação deve conter legenda ou ao menos uma mídia.',
    path: ['caption'],
  });

export const postUpdateSchema = z
  .object({
    caption: z.string().trim().max(2200, 'Legenda deve ter no máximo 2200 caracteres.').optional(),
    vehicleId: z.string().uuid('ID de veículo inválido.').nullable().optional(),
    clubId: z.string().uuid('ID de clube inválido.').nullable().optional(),
    mediaUrls: z
      .array(safeStoragePathSchema)
      .max(MAX_POST_MEDIA, `Uma publicação pode conter no máximo ${MAX_POST_MEDIA} arquivos.`)
      .optional(),
    hashtags: z.array(z.string().trim().min(2).max(45)).max(15).optional(),
    status: z.enum(['active', 'hidden']).optional(),
  })
  .strict();

export const commentCreateSchema = z
  .object({
    content: z
      .string()
      .trim()
      .min(1, 'O comentário não pode ficar vazio.')
      .max(1000, 'O comentário deve ter no máximo 1000 caracteres.'),
  })
  .strict();

export const commentUpdateSchema = commentCreateSchema;

export const reportCreateSchema = z
  .object({
    targetType: z.enum(REPORT_TARGET_TYPES, {
      error: 'Tipo de alvo inválido para denúncia.',
    }),
    targetId: z.string().uuid('Identificador do alvo inválido.'),
    reason: z
      .string()
      .trim()
      .min(3, 'Descreva o motivo com pelo menos 3 caracteres.')
      .max(500, 'O motivo deve ter no máximo 500 caracteres.'),
  })
  .strict();

export const moderationResolutionSchema = z
  .object({
    status: z.enum(['reviewing', 'resolved', 'dismissed']),
    postAction: z.enum(['none', 'hide', 'remove', 'restore']).default('none'),
    note: z.string().trim().max(500).optional(),
  })
  .strict();

export const postShareSchema = z
  .object({
    channel: z.enum(SHARE_CHANNELS).default('link'),
  })
  .strict();

export const storageUploadRequestSchema = z
  .object({
    bucket: z.enum(STORAGE_BUCKETS),
    filename: z.string().trim().min(1, 'Nome do arquivo obrigatório.').max(180),
    mimeType: z.string().trim().min(3, 'MIME type obrigatório.').max(100),
    fileSizeBytes: z.number().int().positive('Tamanho do arquivo deve ser positivo.'),
    vehicleId: z.string().uuid('vehicleId inválido.').optional(),
    postKey: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9_-]{4,64}$/, 'postKey inválido.')
      .optional(),
  })
  .strict();

export const storageSignedUrlRequestSchema = z
  .object({
    bucket: z.enum(['vehicle-photos', 'post-media']),
    path: safeStoragePathSchema,
    expiresInSeconds: z.number().int().min(60).max(3600).optional(),
  })
  .strict();

export const storageSignedUrlsBatchSchema = z
  .object({
    items: z
      .array(
        z.object({
          bucket: z.enum(['vehicle-photos', 'post-media']),
          path: safeStoragePathSchema,
        }),
      )
      .min(1)
      .max(40),
    expiresInSeconds: z.number().int().min(60).max(3600).optional(),
  })
  .strict();

export const storageDeleteRequestSchema = z
  .object({
    bucket: z.enum(STORAGE_BUCKETS),
    path: safeStoragePathSchema,
  })
  .strict();

export type LoginFormValues = z.infer<typeof loginSchema>;
export type RegisterFormValues = z.infer<typeof registerSchema>;
export type VehicleFormValues = z.infer<typeof vehicleSchema>;
export type VehicleUpdateValues = z.infer<typeof vehicleUpdateSchema>;
export type VehicleHistoryValues = z.infer<typeof vehicleHistorySchema>;
export type PostCreateValues = z.infer<typeof postCreateSchema>;
export type PostUpdateValues = z.infer<typeof postUpdateSchema>;
export type CommentCreateValues = z.infer<typeof commentCreateSchema>;
export type ReportCreateValues = z.infer<typeof reportCreateSchema>;
export type ModerationResolutionValues = z.infer<typeof moderationResolutionSchema>;
export type PostShareValues = z.infer<typeof postShareSchema>;
