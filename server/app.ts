import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import {
  ADMIN_ONLY_ROLES,
  MODERATION_ROLES,
  validateArenaVoteEligibility,
  validateClassicVehicleAge,
} from '../src/lib/domainRules.ts';
import {
  type AuthLookupPort,
  type AuthenticatedExpressRequest,
  optionalAuthMiddleware,
  requireAuthMiddleware,
  requireRolesMiddleware,
  verifyRoleAuthorization,
} from './services/authService.ts';
import {
  type CommentServicePort,
  createPostComment,
  deletePostComment,
  listPostComments,
  updatePostComment,
} from './services/commentService.ts';
import { sendServiceError } from './services/errors.ts';
import {
  type PostServicePort,
  createCommunityPost,
  deleteCommunityPost,
  updateCommunityPost,
} from './services/postService.ts';
import {
  type ReportServicePort,
  createModerationReport,
  resolveModerationReport,
} from './services/reportService.ts';
import { type ShareServicePort, registerCommunityPostShare } from './services/shareService.ts';
import {
  type StoragePort,
  deleteOwnedStorageObject,
  prepareAuthorizedUpload,
  resolveAuthorizedSignedUrl,
  resolveAuthorizedSignedUrlsBatch,
} from './services/storageService.ts';
import {
  type VehicleServicePort,
  createGarageVehicle,
  createVehicleHistoryEntry,
  deleteGarageVehicle,
  deleteVehicleHistoryEntry,
  getGarageVehicleDetail,
  listGarageVehicles,
  updateGarageVehicle,
  updateVehicleHistoryEntry,
} from './services/vehicleService.ts';
import {
  fetchAdminModuleRecords,
  fetchRealPlatformOverview,
  getArenaConfigFromServer,
  getServerSupabaseAdmin,
  isClientSupabaseConfigured,
  isServerSupabaseConfigured,
  updateArenaConfigOnServer,
  verifyAdminRequest,
} from './supabase.ts';

export interface ApiAppOverrides {
  authPort?: AuthLookupPort;
  storagePort?: StoragePort;
  vehiclePort?: VehicleServicePort;
  postPort?: PostServicePort;
  commentPort?: CommentServicePort;
  reportPort?: ReportServicePort;
  sharePort?: ShareServicePort;
  isConfiguredOverride?: () => boolean;
}

const adminRecordsQuerySchema = z.object({
  module: z.string().min(1).max(40).default('auditoria'),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
  search: z.string().max(100).optional(),
});

const arenaConfigUpdateSchema = z.object({
  antigosMinAgeYears: z.number().int().min(1).max(100),
});

const arenaCheckSchema = z.object({
  voterId: z.string().min(1),
  isVerified: z.boolean(),
  challengerId: z.string().min(1),
  opponentId: z.string().min(1),
  alreadyVoted: z.boolean(),
  vehicleYear: z.number().int().min(1900).max(2035).optional(),
  minAgeYears: z.number().int().min(0).max(100).optional(),
});

export function createApiApp(overrides: ApiAppOverrides = {}) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '1mb' }));

  const checkConfigured = overrides.isConfiguredOverride ?? isServerSupabaseConfigured;
  const requireAuth = requireAuthMiddleware(overrides.authPort);
  const optionalAuth = optionalAuthMiddleware(overrides.authPort);
  const requireAdmin = requireRolesMiddleware(ADMIN_ONLY_ROLES, overrides.authPort);
  const requireModeration = requireRolesMiddleware(MODERATION_ROLES, overrides.authPort);

  const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'Muitas requisições em sequência. Aguarde alguns segundos.',
      code: 'RATE_LIMITED',
    },
  });

  const writeLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 35,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'Limite temporário de gravação atingido. Aguarde alguns segundos.',
      code: 'RATE_LIMITED',
    },
  });

  const storageSignLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 80,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: 'Limite temporário de solicitações de mídia atingido.',
      code: 'RATE_LIMITED',
    },
  });

  app.use('/api', apiLimiter);

  // =========================================================================
  // Saúde e Resumo da Plataforma (Preservados)
  // =========================================================================
  app.get('/api/health', async (req, res) => {
    const basePayload = {
      ok: true,
      service: 'BAIXA CULTURA BR',
      supabaseServerConfigured: checkConfigured(),
      supabaseClientConfigured: isClientSupabaseConfigured(),
      timestamp: new Date().toISOString(),
    };

    if (req.query.checkDb !== '1') {
      res.json(basePayload);
      return;
    }

    const admin = getServerSupabaseAdmin();
    if (!admin) {
      res.json({
        ...basePayload,
        databaseCheck: {
          reachable: false,
          migration001Applied: false,
          migration002Applied: false,
          bucketsConfigured: [],
        },
      });
      return;
    }

    try {
      const [profilesRes, vehiclesRes, postSavesRes, vehicleHistoryRes, bucketsRes] =
        await Promise.all([
          admin.from('profiles').select('id').limit(1),
          admin.from('vehicles').select('id, owner_id, is_published, photos').limit(1),
          admin.from('post_saves').select('post_id').limit(1),
          admin.from('vehicle_history').select('id').limit(1),
          admin.storage.listBuckets(),
        ]);

      const m001Ok = !profilesRes.error && !vehiclesRes.error && Array.isArray(profilesRes.data);
      const m002Ok =
        !postSavesRes.error &&
        !vehicleHistoryRes.error &&
        Array.isArray(postSavesRes.data) &&
        Array.isArray(vehicleHistoryRes.data);
      const bucketNames = (bucketsRes.data ?? [])
        .map((b) => `${b.id}:${b.public ? 'public' : 'private'}`)
        .filter((name) => /^(avatars|vehicle-photos|post-media):/.test(name));

      res.json({
        ...basePayload,
        databaseCheck: {
          reachable: (!bucketsRes.error && Array.isArray(bucketsRes.data)) || m001Ok,
          migration001Applied: m001Ok,
          migration002Applied: m002Ok,
          bucketsConfigured: bucketNames,
          errorCodes: {
            profiles: profilesRes.error?.code ?? null,
            vehicles: vehiclesRes.error?.code ?? null,
            postSaves: postSavesRes.error?.code ?? null,
            vehicleHistory: vehicleHistoryRes.error?.code ?? null,
            storage: bucketsRes.error ? 'STORAGE_ERR' : null,
          },
        },
      });
    } catch {
      res.json({
        ...basePayload,
        databaseCheck: {
          reachable: false,
          migration001Applied: false,
          migration002Applied: false,
          bucketsConfigured: [],
        },
      });
    }
  });

  app.get('/api/platform/summary', async (_req, res) => {
    try {
      const overview = await fetchRealPlatformOverview();
      res.json({
        configured: overview.configured,
        clientConfigured: overview.clientConfigured,
        counts: overview.counts,
      });
    } catch (error) {
      sendServiceError(res, error, 'Falha ao consultar resumo da plataforma.');
    }
  });

  // =========================================================================
  // BAIXA CONTROL — Administração, RBAC por módulo e Moderação
  // =========================================================================
  app.get('/api/admin/overview', async (req, res) => {
    try {
      if (!checkConfigured()) {
        res.json({
          configured: false,
          requiresSetup: true,
          counts: null,
          recentAudit: [],
        });
        return;
      }

      const authCheck = await verifyAdminRequest(req.headers.authorization);
      if (!authCheck.authorized) {
        res.status(authCheck.httpStatus).json({ error: authCheck.reason ?? 'Acesso negado.' });
        return;
      }

      const overview = await fetchRealPlatformOverview();
      res.json({
        configured: true,
        requiresSetup: false,
        counts: overview.counts,
        recentAudit: overview.recentAudit,
        operatorRole: authCheck.role,
      });
    } catch (error) {
      sendServiceError(res, error, 'Falha ao carregar indicadores administrativos.');
    }
  });

  app.get('/api/admin/records', async (req, res) => {
    try {
      if (!checkConfigured()) {
        res.json({
          configured: false,
          requiresSetup: true,
          items: [],
          total: 0,
          page: 1,
          pageSize: 10,
          totalPages: 1,
        });
        return;
      }

      const parsed = adminRecordsQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({ error: 'Parâmetros de consulta inválidos.' });
        return;
      }

      // Compatibilidade granular: módulo de moderação aceita moderator/admin/super_admin; demais módulos apenas admin/super_admin
      const allowedRoles =
        parsed.data.module === 'moderacao' ? MODERATION_ROLES : ADMIN_ONLY_ROLES;
      await verifyRoleAuthorization(req.headers.authorization, allowedRoles, overrides.authPort);

      const result = await fetchAdminModuleRecords(parsed.data);
      res.json({ ...result, requiresSetup: false });
    } catch (error) {
      sendServiceError(res, error, 'Falha ao consultar registros do módulo administrativo.');
    }
  });

  app.patch(
    '/api/admin/moderation/:reportId',
    writeLimiter,
    requireModeration,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const result = await resolveModerationReport(
          req.actor!,
          String(req.params.reportId),
          req.body,
          overrides.reportPort,
        );
        res.json(result);
      } catch (error) {
        sendServiceError(res, error, 'Falha ao processar ação de moderação.');
      }
    },
  );

  app.get('/api/admin/arena-config', requireAdmin, async (_req, res) => {
    try {
      const cfg = await getArenaConfigFromServer();
      res.json({ ...cfg, requiresSetup: false });
    } catch (error) {
      sendServiceError(res, error, 'Falha ao consultar configuração da BC ARENA.');
    }
  });

  app.put('/api/admin/arena-config', writeLimiter, async (req, res) => {
    try {
      if (!checkConfigured()) {
        res.status(503).json({
          error: 'Supabase não configurado no servidor. Não é possível persistir alterações.',
        });
        return;
      }

      const authCheck = await verifyAdminRequest(req.headers.authorization);
      if (!authCheck.authorized || !authCheck.userId) {
        res.status(authCheck.httpStatus).json({ error: authCheck.reason ?? 'Acesso negado.' });
        return;
      }

      const parsed = arenaConfigUpdateSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Idade mínima inválida para categoria Antigos.' });
        return;
      }

      await updateArenaConfigOnServer({
        actorId: authCheck.userId,
        antigosMinAgeYears: parsed.data.antigosMinAgeYears,
      });

      res.json({ ok: true, antigosMinAgeYears: parsed.data.antigosMinAgeYears });
    } catch (error) {
      sendServiceError(res, error, 'Falha ao salvar configuração da BC ARENA.');
    }
  });

  app.post('/api/arena/validate-eligibility', (req, res) => {
    const parsed = arenaCheckSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Dados inválidos para validação competitiva.',
        issues: parsed.error.issues,
      });
      return;
    }

    const voteCheck = validateArenaVoteEligibility({
      voterId: parsed.data.voterId,
      isVerified: parsed.data.isVerified,
      challengerId: parsed.data.challengerId,
      opponentId: parsed.data.opponentId,
      alreadyVoted: parsed.data.alreadyVoted,
    });

    const ageCheck =
      parsed.data.vehicleYear !== undefined && parsed.data.minAgeYears !== undefined
        ? validateClassicVehicleAge(parsed.data.vehicleYear, parsed.data.minAgeYears)
        : { eligible: true, ageYears: null, reason: null };

    res.json({
      vote: voteCheck,
      categoryAge: ageCheck,
    });
  });

  // =========================================================================
  // Supabase Storage Seguro (Upload Autorizado, URLs Assinadas e Exclusão)
  // =========================================================================
  app.post(
    '/api/storage/upload-url',
    writeLimiter,
    requireAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const result = await prepareAuthorizedUpload(
          req.actor!,
          req.body,
          overrides.storagePort,
        );
        res.status(201).json(result);
      } catch (error) {
        sendServiceError(res, error, 'Falha ao autorizar upload de arquivo.');
      }
    },
  );

  app.post(
    '/api/storage/signed-url',
    storageSignLimiter,
    optionalAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const result = await resolveAuthorizedSignedUrl(
          req.actor ?? null,
          req.body,
          overrides.storagePort,
        );
        res.json(result);
      } catch (error) {
        sendServiceError(res, error, 'Falha ao gerar URL assinada.');
      }
    },
  );

  app.post(
    '/api/storage/signed-urls',
    storageSignLimiter,
    optionalAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const result = await resolveAuthorizedSignedUrlsBatch(
          req.actor ?? null,
          req.body,
          overrides.storagePort,
        );
        res.json(result);
      } catch (error) {
        sendServiceError(res, error, 'Falha ao assinar URLs de mídia.');
      }
    },
  );

  app.delete(
    '/api/storage/object',
    writeLimiter,
    requireAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const result = await deleteOwnedStorageObject(
          req.actor!,
          req.body,
          overrides.storagePort,
        );
        res.json(result);
      } catch (error) {
        sendServiceError(res, error, 'Falha ao remover arquivo do Storage.');
      }
    },
  );

  // =========================================================================
  // Minha Garagem (Veículos e Histórico)
  // =========================================================================
  app.get(
    '/api/garage/vehicles',
    optionalAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const mineOnly = req.query.mine === '1' || req.query.mine === 'true';
        const ownerId = typeof req.query.ownerId === 'string' ? req.query.ownerId : undefined;
        const page = typeof req.query.page === 'string' ? Number(req.query.page) : undefined;
        const pageSize =
          typeof req.query.pageSize === 'string' ? Number(req.query.pageSize) : undefined;

        const result = await listGarageVehicles(
          req.actor ?? null,
          { ownerId, mineOnly, page, pageSize },
          overrides.vehiclePort,
        );
        res.json(result);
      } catch (error) {
        sendServiceError(res, error, 'Falha ao listar veículos da Garagem.');
      }
    },
  );

  app.get(
    '/api/garage/vehicles/:id',
    optionalAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const result = await getGarageVehicleDetail(
          req.actor ?? null,
          String(req.params.id),
          overrides.vehiclePort,
        );
        res.json(result);
      } catch (error) {
        sendServiceError(res, error, 'Falha ao carregar detalhes do veículo.');
      }
    },
  );

  app.post(
    '/api/garage/vehicles',
    writeLimiter,
    requireAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const vehicle = await createGarageVehicle(req.actor!, req.body, overrides.vehiclePort);
        res.status(201).json({ vehicle });
      } catch (error) {
        sendServiceError(res, error, 'Falha ao cadastrar veículo na Garagem.');
      }
    },
  );

  app.patch(
    '/api/garage/vehicles/:id',
    writeLimiter,
    requireAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const vehicle = await updateGarageVehicle(
          req.actor!,
          String(req.params.id),
          req.body,
          overrides.vehiclePort,
        );
        res.json({ vehicle });
      } catch (error) {
        sendServiceError(res, error, 'Falha ao atualizar veículo.');
      }
    },
  );

  app.delete(
    '/api/garage/vehicles/:id',
    writeLimiter,
    requireAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const result = await deleteGarageVehicle(
          req.actor!,
          String(req.params.id),
          overrides.vehiclePort,
        );
        res.json(result);
      } catch (error) {
        sendServiceError(res, error, 'Falha ao excluir veículo.');
      }
    },
  );

  app.post(
    '/api/garage/vehicles/:id/history',
    writeLimiter,
    requireAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const entry = await createVehicleHistoryEntry(
          req.actor!,
          String(req.params.id),
          req.body,
          overrides.vehiclePort,
        );
        res.status(201).json({ entry });
      } catch (error) {
        sendServiceError(res, error, 'Falha ao registrar histórico do veículo.');
      }
    },
  );

  app.patch(
    '/api/garage/vehicles/:id/history/:entryId',
    writeLimiter,
    requireAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const entry = await updateVehicleHistoryEntry(
          req.actor!,
          String(req.params.id),
          String(req.params.entryId),
          req.body,
          overrides.vehiclePort,
        );
        res.json({ entry });
      } catch (error) {
        sendServiceError(res, error, 'Falha ao atualizar histórico do veículo.');
      }
    },
  );

  app.delete(
    '/api/garage/vehicles/:id/history/:entryId',
    writeLimiter,
    requireAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const result = await deleteVehicleHistoryEntry(
          req.actor!,
          String(req.params.id),
          String(req.params.entryId),
          overrides.vehiclePort,
        );
        res.json(result);
      } catch (error) {
        sendServiceError(res, error, 'Falha ao excluir histórico do veículo.');
      }
    },
  );

  // =========================================================================
  // Comunidade (Publicações, Comentários, Compartilhamentos e Denúncias)
  // =========================================================================
  app.post(
    '/api/community/posts',
    writeLimiter,
    requireAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const post = await createCommunityPost(req.actor!, req.body, overrides.postPort);
        res.status(201).json({ post });
      } catch (error) {
        sendServiceError(res, error, 'Falha ao publicar na comunidade.');
      }
    },
  );

  app.patch(
    '/api/community/posts/:id',
    writeLimiter,
    requireAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const post = await updateCommunityPost(
          req.actor!,
          String(req.params.id),
          req.body,
          overrides.postPort,
        );
        res.json({ post });
      } catch (error) {
        sendServiceError(res, error, 'Falha ao atualizar publicação.');
      }
    },
  );

  app.delete(
    '/api/community/posts/:id',
    writeLimiter,
    requireAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const result = await deleteCommunityPost(
          req.actor!,
          String(req.params.id),
          overrides.postPort,
        );
        res.json(result);
      } catch (error) {
        sendServiceError(res, error, 'Falha ao excluir publicação.');
      }
    },
  );

  app.get(
    '/api/community/posts/:id/comments',
    optionalAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const comments = await listPostComments(
          req.actor ?? null,
          String(req.params.id),
          overrides.commentPort,
        );
        res.json({ items: comments });
      } catch (error) {
        sendServiceError(res, error, 'Falha ao carregar comentários.');
      }
    },
  );

  app.post(
    '/api/community/posts/:id/comments',
    writeLimiter,
    requireAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const comment = await createPostComment(
          req.actor!,
          String(req.params.id),
          req.body,
          overrides.commentPort,
        );
        res.status(201).json({ comment });
      } catch (error) {
        sendServiceError(res, error, 'Falha ao publicar comentário.');
      }
    },
  );

  app.patch(
    '/api/community/comments/:commentId',
    writeLimiter,
    requireAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const comment = await updatePostComment(
          req.actor!,
          String(req.params.commentId),
          req.body,
          overrides.commentPort,
        );
        res.json({ comment });
      } catch (error) {
        sendServiceError(res, error, 'Falha ao atualizar comentário.');
      }
    },
  );

  app.delete(
    '/api/community/comments/:commentId',
    writeLimiter,
    requireAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const result = await deletePostComment(
          req.actor!,
          String(req.params.commentId),
          overrides.commentPort,
        );
        res.json(result);
      } catch (error) {
        sendServiceError(res, error, 'Falha ao excluir comentário.');
      }
    },
  );

  app.post(
    '/api/community/posts/:id/share',
    writeLimiter,
    requireAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const result = await registerCommunityPostShare(
          req.actor!,
          String(req.params.id),
          req.body,
          overrides.sharePort,
        );
        res.json(result);
      } catch (error) {
        sendServiceError(res, error, 'Falha ao registrar compartilhamento.');
      }
    },
  );

  app.post(
    '/api/community/reports',
    writeLimiter,
    requireAuth,
    async (req: AuthenticatedExpressRequest, res) => {
      try {
        const report = await createModerationReport(req.actor!, req.body, overrides.reportPort);
        res.status(201).json({ report });
      } catch (error) {
        sendServiceError(res, error, 'Falha ao registrar denúncia.');
      }
    },
  );

  return app;
}
