import {
  MODERATION_ROLES,
  type ReportTargetType,
  isValidUuid,
  moderationResolutionSchema,
  reportCreateSchema,
} from '../../src/lib/domainRules.ts';
import { getServerSupabaseAdmin } from '../supabase.ts';
import { type AuthenticatedActor, hasModulePermission } from './authService.ts';
import { ServiceError, mapDatabaseError } from './errors.ts';

export interface ModerationReportRecord {
  id: string;
  reporter_id: string;
  target_type: ReportTargetType;
  target_id: string;
  reason: string;
  status: 'open' | 'reviewing' | 'resolved' | 'dismissed';
  reviewed_by: string | null;
  created_at: string;
}

export interface ReportServicePort {
  targetExists(targetType: ReportTargetType, targetId: string): Promise<boolean>;
  hasOpenDuplicateReport(
    reporterId: string,
    targetType: ReportTargetType,
    targetId: string,
  ): Promise<boolean>;
  insertReport(payload: {
    reporter_id: string;
    target_type: ReportTargetType;
    target_id: string;
    reason: string;
  }): Promise<ModerationReportRecord>;
  findReportById(reportId: string): Promise<ModerationReportRecord | null>;
  updateReportStatus(params: {
    reportId: string;
    status: 'reviewing' | 'resolved' | 'dismissed';
    reviewedBy: string;
  }): Promise<ModerationReportRecord>;
  updatePostModerationStatus(
    postId: string,
    nextStatus: 'active' | 'hidden' | 'removed',
  ): Promise<void>;
  insertAuditLog(payload: {
    actor_id: string;
    action: string;
    target_type: string;
    target_id: string;
    metadata: Record<string, unknown>;
  }): Promise<void>;
}

const TARGET_TABLE_MAP: Record<ReportTargetType, string> = {
  post: 'posts',
  comment: 'post_comments',
  vehicle: 'vehicles',
  profile: 'profiles',
  listing: 'marketplace_listings',
  club: 'clubs',
  event: 'events',
};

export function createSupabaseReportPort(): ReportServicePort {
  const admin = getServerSupabaseAdmin();
  if (!admin) {
    throw new ServiceError(503, 'SERVICE_UNAVAILABLE', 'Supabase não configurado no servidor.');
  }

  return {
    async targetExists(targetType: ReportTargetType, targetId: string) {
      const table = TARGET_TABLE_MAP[targetType];
      const { data, error } = await admin.from(table).select('id').eq('id', targetId).maybeSingle();
      if (error) throw mapDatabaseError(error, 'Falha ao verificar alvo da denúncia.');
      return Boolean(data);
    },
    async hasOpenDuplicateReport(reporterId, targetType, targetId) {
      const { count, error } = await admin
        .from('moderation_reports')
        .select('id', { count: 'exact', head: true })
        .eq('reporter_id', reporterId)
        .eq('target_type', targetType)
        .eq('target_id', targetId)
        .in('status', ['open', 'reviewing']);
      if (error) throw mapDatabaseError(error, 'Falha ao verificar denúncias existentes.');
      return (count ?? 0) > 0;
    },
    async insertReport(payload) {
      const { data, error } = await admin
        .from('moderation_reports')
        .insert({
          ...payload,
          status: 'open',
          reviewed_by: null,
        })
        .select('*')
        .single();
      if (error) throw mapDatabaseError(error, 'Falha ao registrar denúncia.');
      return data as ModerationReportRecord;
    },
    async findReportById(reportId: string) {
      const { data, error } = await admin
        .from('moderation_reports')
        .select('*')
        .eq('id', reportId)
        .maybeSingle();
      if (error) throw mapDatabaseError(error, 'Falha ao consultar denúncia.');
      return (data as ModerationReportRecord | null) ?? null;
    },
    async updateReportStatus({ reportId, status, reviewedBy }) {
      const { data, error } = await admin
        .from('moderation_reports')
        .update({
          status,
          reviewed_by: reviewedBy,
        })
        .eq('id', reportId)
        .select('*')
        .single();
      if (error) throw mapDatabaseError(error, 'Falha ao atualizar status da denúncia.');
      return data as ModerationReportRecord;
    },
    async updatePostModerationStatus(postId, nextStatus) {
      const { error } = await admin
        .from('posts')
        .update({ status: nextStatus })
        .eq('id', postId);
      if (error) throw mapDatabaseError(error, 'Falha ao aplicar ação moderada na publicação.');
    },
    async insertAuditLog(payload) {
      const { error } = await admin.from('audit_logs').insert(payload);
      if (error) throw mapDatabaseError(error, 'Falha ao gravar registro de auditoria.');
    },
  };
}

export async function createModerationReport(
  actor: AuthenticatedActor,
  rawInput: unknown,
  port?: ReportServicePort,
): Promise<ModerationReportRecord> {
  const rawObj =
    rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {};
  if ('reporter_id' in rawObj || 'reporterId' in rawObj || 'status' in rawObj || 'reviewed_by' in rawObj) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      'Campos de controle interno da denúncia não podem ser enviados pelo cliente.',
    );
  }

  const parsed = reportCreateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Dados inválidos para denúncia.',
      parsed.error.issues,
    );
  }

  const servicePort = port ?? createSupabaseReportPort();
  const { targetType, targetId, reason } = parsed.data;

  const exists = await servicePort.targetExists(targetType, targetId);
  if (!exists) {
    throw new ServiceError(404, 'NOT_FOUND', 'Item denunciado não encontrado.');
  }

  const duplicate = await servicePort.hasOpenDuplicateReport(actor.userId, targetType, targetId);
  if (duplicate) {
    throw new ServiceError(
      409,
      'CONFLICT',
      'Você já possui uma denúncia aberta ou em análise para este item.',
    );
  }

  return servicePort.insertReport({
    reporter_id: actor.userId,
    target_type: targetType,
    target_id: targetId,
    reason,
  });
}

export async function resolveModerationReport(
  actor: AuthenticatedActor,
  reportId: string,
  rawInput: unknown,
  port?: ReportServicePort,
): Promise<{ report: ModerationReportRecord; postActionApplied: string }> {
  if (!hasModulePermission(actor.role, MODERATION_ROLES)) {
    throw new ServiceError(
      403,
      'FORBIDDEN',
      'Apenas moderadores ou administradores podem julgar denúncias.',
    );
  }

  if (!isValidUuid(reportId)) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'ID da denúncia inválido.');
  }

  const parsed = moderationResolutionSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Parâmetros de moderação inválidos.',
      parsed.error.issues,
    );
  }

  const servicePort = port ?? createSupabaseReportPort();
  const existing = await servicePort.findReportById(reportId);
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Denúncia não encontrada.');
  }

  let postActionApplied = 'none';
  if (parsed.data.postAction !== 'none') {
    if (existing.target_type !== 'post') {
      throw new ServiceError(
        400,
        'VALIDATION_ERROR',
        'Ações de publicação aplicam-se apenas a denúncias de publicações.',
      );
    }
    const statusMap: Record<'hide' | 'remove' | 'restore', 'hidden' | 'removed' | 'active'> = {
      hide: 'hidden',
      remove: 'removed',
      restore: 'active',
    };
    const nextPostStatus = statusMap[parsed.data.postAction];
    await servicePort.updatePostModerationStatus(existing.target_id, nextPostStatus);
    postActionApplied = parsed.data.postAction;
  }

  const updated = await servicePort.updateReportStatus({
    reportId,
    status: parsed.data.status,
    reviewedBy: actor.userId,
  });

  await servicePort.insertAuditLog({
    actor_id: actor.userId,
    action: `moderation_${parsed.data.status}`,
    target_type: 'moderation_reports',
    target_id: reportId,
    metadata: {
      previous_status: existing.status,
      next_status: parsed.data.status,
      reported_target_type: existing.target_type,
      reported_target_id: existing.target_id,
      post_action: postActionApplied,
      note: parsed.data.note ?? null,
    },
  });

  return { report: updated, postActionApplied };
}
