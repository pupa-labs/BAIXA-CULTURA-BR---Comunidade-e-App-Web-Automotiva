import {
  checkVehicleBattleMutationGuard,
  isValidUuid,
  normalizePagination,
  validateStoragePathOwnership,
  vehicleHistorySchema,
  vehicleSchema,
  vehicleUpdateSchema,
} from '../../src/lib/domainRules.ts';
import { getServerSupabaseAdmin } from '../supabase.ts';
import type { AuthenticatedActor } from './authService.ts';
import { ServiceError, mapDatabaseError } from './errors.ts';

export interface VehicleRecord {
  id: string;
  owner_id: string;
  brand: string;
  model: string;
  year: number;
  version: string;
  body_style: string;
  engine: string;
  suspension_type: string;
  wheels: string;
  wheel_diameter_inch: number | null;
  modifications: string;
  preparation: string;
  description: string;
  photos: string[];
  is_published: boolean;
  created_at: string;
  updated_at: string;
}

export interface VehicleHistoryRecord {
  id: string;
  vehicle_id: string;
  owner_id: string;
  entry_type: string;
  title: string;
  description: string;
  event_date: string;
  created_at: string;
  updated_at: string;
}

export interface VehicleServicePort {
  listVehicles(params: {
    ownerId?: string;
    publishedOnly: boolean;
    from: number;
    to: number;
  }): Promise<{ items: VehicleRecord[]; total: number }>;
  findVehicleById(vehicleId: string): Promise<VehicleRecord | null>;
  getVehicleBattleFlags(vehicleId: string): Promise<{
    hasActiveBattle: boolean;
    hasAnyBattleHistory: boolean;
  }>;
  insertVehicle(payload: Record<string, unknown>): Promise<VehicleRecord>;
  updateVehicle(vehicleId: string, patch: Record<string, unknown>): Promise<VehicleRecord>;
  deleteVehicle(vehicleId: string): Promise<void>;
  listVehicleHistory(vehicleId: string): Promise<VehicleHistoryRecord[]>;
  findVehicleHistoryById(entryId: string): Promise<VehicleHistoryRecord | null>;
  insertVehicleHistory(payload: Record<string, unknown>): Promise<VehicleHistoryRecord>;
  updateVehicleHistory(entryId: string, patch: Record<string, unknown>): Promise<VehicleHistoryRecord>;
  deleteVehicleHistory(entryId: string): Promise<void>;
}

function normalizePhotos(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((x): x is string => typeof x === 'string');
}

function mapVehicleRow(row: Record<string, unknown>): VehicleRecord {
  return {
    id: String(row.id),
    owner_id: String(row.owner_id),
    brand: String(row.brand ?? ''),
    model: String(row.model ?? ''),
    year: Number(row.year),
    version: String(row.version ?? ''),
    body_style: String(row.body_style ?? ''),
    engine: String(row.engine ?? ''),
    suspension_type: String(row.suspension_type ?? ''),
    wheels: String(row.wheels ?? ''),
    wheel_diameter_inch:
      row.wheel_diameter_inch === null || row.wheel_diameter_inch === undefined
        ? null
        : Number(row.wheel_diameter_inch),
    modifications: String(row.modifications ?? ''),
    preparation: String(row.preparation ?? ''),
    description: String(row.description ?? ''),
    photos: normalizePhotos(row.photos),
    is_published: Boolean(row.is_published),
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
  };
}

export function createSupabaseVehiclePort(): VehicleServicePort {
  const admin = getServerSupabaseAdmin();
  if (!admin) {
    throw new ServiceError(503, 'SERVICE_UNAVAILABLE', 'Supabase não configurado no servidor.');
  }

  return {
    async listVehicles({ ownerId, publishedOnly, from, to }) {
      let query = admin
        .from('vehicles')
        .select('*', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(from, to);

      if (ownerId) {
        query = query.eq('owner_id', ownerId);
      }
      if (publishedOnly) {
        query = query.eq('is_published', true);
      }

      const { data, count, error } = await query;
      if (error) throw mapDatabaseError(error, 'Falha ao listar veículos da Garagem.');
      return {
        items: (data ?? []).map((r) => mapVehicleRow(r as Record<string, unknown>)),
        total: count ?? 0,
      };
    },

    async findVehicleById(vehicleId: string) {
      const { data, error } = await admin
        .from('vehicles')
        .select('*')
        .eq('id', vehicleId)
        .maybeSingle();
      if (error) throw mapDatabaseError(error, 'Falha ao consultar veículo.');
      return data ? mapVehicleRow(data as Record<string, unknown>) : null;
    },

    async getVehicleBattleFlags(vehicleId: string) {
      const { data, error } = await admin
        .from('arena_battles')
        .select('id, status')
        .or(`challenger_vehicle_id.eq.${vehicleId},opponent_vehicle_id.eq.${vehicleId}`);
      if (error) throw mapDatabaseError(error, 'Falha ao verificar batalhas da BC ARENA.');
      const rows = (data ?? []) as Array<{ id: string; status: string }>;
      const hasAnyBattleHistory = rows.length > 0;
      const hasActiveBattle = rows.some((r) =>
        ['pending', 'voting', 'disputed'].includes(r.status),
      );
      return { hasActiveBattle, hasAnyBattleHistory };
    },

    async insertVehicle(payload: Record<string, unknown>) {
      const { data, error } = await admin
        .from('vehicles')
        .insert(payload)
        .select('*')
        .single();
      if (error) throw mapDatabaseError(error, 'Falha ao cadastrar veículo na Garagem.');
      return mapVehicleRow(data as Record<string, unknown>);
    },

    async updateVehicle(vehicleId: string, patch: Record<string, unknown>) {
      const { data, error } = await admin
        .from('vehicles')
        .update(patch)
        .eq('id', vehicleId)
        .select('*')
        .single();
      if (error) throw mapDatabaseError(error, 'Falha ao atualizar veículo.');
      return mapVehicleRow(data as Record<string, unknown>);
    },

    async deleteVehicle(vehicleId: string) {
      const { error } = await admin.from('vehicles').delete().eq('id', vehicleId);
      if (error) throw mapDatabaseError(error, 'Falha ao excluir veículo.');
    },

    async listVehicleHistory(vehicleId: string) {
      const { data, error } = await admin
        .from('vehicle_history')
        .select('*')
        .eq('vehicle_id', vehicleId)
        .order('event_date', { ascending: false })
        .order('created_at', { ascending: false });
      if (error) throw mapDatabaseError(error, 'Falha ao carregar histórico do veículo.');
      return (data ?? []) as VehicleHistoryRecord[];
    },

    async findVehicleHistoryById(entryId: string) {
      const { data, error } = await admin
        .from('vehicle_history')
        .select('*')
        .eq('id', entryId)
        .maybeSingle();
      if (error) throw mapDatabaseError(error, 'Falha ao localizar registro do histórico.');
      return (data as VehicleHistoryRecord | null) ?? null;
    },

    async insertVehicleHistory(payload: Record<string, unknown>) {
      const { data, error } = await admin
        .from('vehicle_history')
        .insert(payload)
        .select('*')
        .single();
      if (error) throw mapDatabaseError(error, 'Falha ao registrar histórico do veículo.');
      return data as VehicleHistoryRecord;
    },

    async updateVehicleHistory(entryId: string, patch: Record<string, unknown>) {
      const { data, error } = await admin
        .from('vehicle_history')
        .update(patch)
        .eq('id', entryId)
        .select('*')
        .single();
      if (error) throw mapDatabaseError(error, 'Falha ao atualizar histórico do veículo.');
      return data as VehicleHistoryRecord;
    },

    async deleteVehicleHistory(entryId: string) {
      const { error } = await admin.from('vehicle_history').delete().eq('id', entryId);
      if (error) throw mapDatabaseError(error, 'Falha ao excluir histórico do veículo.');
    },
  };
}

function validateVehiclePhotosPaths(
  photos: string[],
  ownerId: string,
  vehicleId?: string,
): void {
  for (const photoPath of photos) {
    const check = validateStoragePathOwnership({
      bucket: 'vehicle-photos',
      path: photoPath,
      userId: ownerId,
      vehicleId,
    });
    if (!check.valid) {
      throw new ServiceError(
        403,
        'FORBIDDEN',
        check.reason || 'Foto informada não pertence ao seu veículo.',
      );
    }
  }
}

export async function listGarageVehicles(
  actor: AuthenticatedActor | null,
  params: { ownerId?: string; mineOnly?: boolean; page?: number; pageSize?: number },
  port?: VehicleServicePort,
): Promise<{
  items: VehicleRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}> {
  const { page, pageSize, from, to } = normalizePagination(params.page, params.pageSize);
  const servicePort = port ?? createSupabaseVehiclePort();

  if (params.mineOnly) {
    if (!actor) {
      throw new ServiceError(
        401,
        'UNAUTHORIZED',
        'Entre na sua conta para visualizar todos os seus veículos.',
      );
    }
    const res = await servicePort.listVehicles({
      ownerId: actor.userId,
      publishedOnly: false,
      from,
      to,
    });
    return {
      ...res,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(res.total / pageSize)),
    };
  }

  if (params.ownerId && !isValidUuid(params.ownerId)) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'Identificador de proprietário inválido.');
  }

  const isViewingOwnGarage = Boolean(actor && params.ownerId && actor.userId === params.ownerId);
  const res = await servicePort.listVehicles({
    ownerId: params.ownerId,
    publishedOnly: !isViewingOwnGarage,
    from,
    to,
  });

  return {
    ...res,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(res.total / pageSize)),
  };
}

export async function getGarageVehicleDetail(
  actor: AuthenticatedActor | null,
  vehicleId: string,
  port?: VehicleServicePort,
): Promise<{ vehicle: VehicleRecord; history: VehicleHistoryRecord[] }> {
  if (!isValidUuid(vehicleId)) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'ID do veículo inválido.');
  }
  const servicePort = port ?? createSupabaseVehiclePort();
  const vehicle = await servicePort.findVehicleById(vehicleId);
  if (!vehicle) {
    throw new ServiceError(404, 'NOT_FOUND', 'Veículo não encontrado.');
  }
  if (!vehicle.is_published && (!actor || actor.userId !== vehicle.owner_id)) {
    throw new ServiceError(
      403,
      'FORBIDDEN',
      'Este veículo é privado e acessível apenas pelo proprietário.',
    );
  }
  const history = await servicePort.listVehicleHistory(vehicle.id);
  return { vehicle, history };
}

export async function createGarageVehicle(
  actor: AuthenticatedActor,
  rawInput: unknown,
  port?: VehicleServicePort,
): Promise<VehicleRecord> {
  const rawObj =
    rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {};
  if ('owner_id' in rawObj || 'ownerId' in rawObj) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      'O proprietário do veículo é definido exclusivamente pela sessão autenticada.',
    );
  }

  const parsed = vehicleSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Dados técnicos inválidos para o veículo.',
      parsed.error.issues,
    );
  }

  const photos = parsed.data.photos ?? [];
  if (photos.length > 0) {
    validateVehiclePhotosPaths(photos, actor.userId);
  }

  const servicePort = port ?? createSupabaseVehiclePort();
  return servicePort.insertVehicle({
    owner_id: actor.userId,
    brand: parsed.data.brand,
    model: parsed.data.model,
    year: parsed.data.year,
    version: parsed.data.version ?? '',
    body_style: parsed.data.bodyStyle ?? '',
    engine: parsed.data.engine,
    suspension_type: parsed.data.suspensionType,
    wheels: parsed.data.wheels ?? '',
    wheel_diameter_inch: parsed.data.wheelDiameterInch,
    modifications: parsed.data.modifications ?? '',
    preparation: parsed.data.preparation ?? '',
    description: parsed.data.description ?? '',
    photos,
    is_published: parsed.data.isPublished ?? true,
  });
}

export async function updateGarageVehicle(
  actor: AuthenticatedActor,
  vehicleId: string,
  rawInput: unknown,
  port?: VehicleServicePort,
): Promise<VehicleRecord> {
  if (!isValidUuid(vehicleId)) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'ID do veículo inválido.');
  }

  const rawObj =
    rawInput && typeof rawInput === 'object' ? (rawInput as Record<string, unknown>) : {};
  if ('owner_id' in rawObj || 'ownerId' in rawObj || 'id' in rawObj) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      'Não é permitido alterar identificador ou titularidade do veículo.',
    );
  }

  const parsed = vehicleUpdateSchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Dados inválidos para atualização do veículo.',
      parsed.error.issues,
    );
  }

  const servicePort = port ?? createSupabaseVehiclePort();
  const existing = await servicePort.findVehicleById(vehicleId);
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Veículo não encontrado na Garagem.');
  }

  if (existing.owner_id !== actor.userId) {
    throw new ServiceError(
      403,
      'FORBIDDEN',
      'Você não tem permissão para editar o veículo de outro usuário.',
    );
  }

  if (parsed.data.photos !== undefined) {
    validateVehiclePhotosPaths(parsed.data.photos, actor.userId, vehicleId);
  }

  const battleFlags = await servicePort.getVehicleBattleFlags(vehicleId);
  const guard = checkVehicleBattleMutationGuard({
    operation: 'update',
    hasActiveBattle: battleFlags.hasActiveBattle,
    hasAnyBattleHistory: battleFlags.hasAnyBattleHistory,
    current: existing,
    patch: parsed.data,
  });

  if (!guard.allowed) {
    throw new ServiceError(409, 'CONFLICT', guard.reason ?? 'Alteração bloqueada pela BC ARENA.');
  }

  const patch: Record<string, unknown> = {};
  if (parsed.data.brand !== undefined) patch.brand = parsed.data.brand;
  if (parsed.data.model !== undefined) patch.model = parsed.data.model;
  if (parsed.data.year !== undefined) patch.year = parsed.data.year;
  if (parsed.data.version !== undefined) patch.version = parsed.data.version;
  if (parsed.data.bodyStyle !== undefined) patch.body_style = parsed.data.bodyStyle;
  if (parsed.data.engine !== undefined) patch.engine = parsed.data.engine;
  if (parsed.data.suspensionType !== undefined) patch.suspension_type = parsed.data.suspensionType;
  if (parsed.data.wheels !== undefined) patch.wheels = parsed.data.wheels;
  if (parsed.data.wheelDiameterInch !== undefined) {
    patch.wheel_diameter_inch = parsed.data.wheelDiameterInch;
  }
  if (parsed.data.modifications !== undefined) patch.modifications = parsed.data.modifications;
  if (parsed.data.preparation !== undefined) patch.preparation = parsed.data.preparation;
  if (parsed.data.description !== undefined) patch.description = parsed.data.description;
  if (parsed.data.photos !== undefined) patch.photos = parsed.data.photos;
  if (parsed.data.isPublished !== undefined) patch.is_published = parsed.data.isPublished;

  if (Object.keys(patch).length === 0) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'Nenhum campo válido informado para atualização.');
  }

  return servicePort.updateVehicle(vehicleId, patch);
}

export async function deleteGarageVehicle(
  actor: AuthenticatedActor,
  vehicleId: string,
  port?: VehicleServicePort,
): Promise<{ deleted: true; vehicleId: string }> {
  if (!isValidUuid(vehicleId)) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'ID do veículo inválido.');
  }

  const servicePort = port ?? createSupabaseVehiclePort();
  const existing = await servicePort.findVehicleById(vehicleId);
  if (!existing) {
    throw new ServiceError(404, 'NOT_FOUND', 'Veículo não encontrado na Garagem.');
  }

  if (existing.owner_id !== actor.userId) {
    throw new ServiceError(
      403,
      'FORBIDDEN',
      'Você não tem permissão para excluir o veículo de outro usuário.',
    );
  }

  const battleFlags = await servicePort.getVehicleBattleFlags(vehicleId);
  const guard = checkVehicleBattleMutationGuard({
    operation: 'delete',
    hasActiveBattle: battleFlags.hasActiveBattle,
    hasAnyBattleHistory: battleFlags.hasAnyBattleHistory,
  });

  if (!guard.allowed) {
    throw new ServiceError(409, 'CONFLICT', guard.reason ?? 'Exclusão bloqueada pela BC ARENA.');
  }

  await servicePort.deleteVehicle(vehicleId);
  return { deleted: true, vehicleId };
}

export async function createVehicleHistoryEntry(
  actor: AuthenticatedActor,
  vehicleId: string,
  rawInput: unknown,
  port?: VehicleServicePort,
): Promise<VehicleHistoryRecord> {
  if (!isValidUuid(vehicleId)) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'ID do veículo inválido.');
  }

  const parsed = vehicleHistorySchema.safeParse(rawInput);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Dados inválidos para o histórico do veículo.',
      parsed.error.issues,
    );
  }

  const servicePort = port ?? createSupabaseVehiclePort();
  const vehicle = await servicePort.findVehicleById(vehicleId);
  if (!vehicle) {
    throw new ServiceError(404, 'NOT_FOUND', 'Veículo não encontrado.');
  }
  if (vehicle.owner_id !== actor.userId) {
    throw new ServiceError(
      403,
      'FORBIDDEN',
      'Apenas o proprietário do veículo pode adicionar registros ao histórico.',
    );
  }

  return servicePort.insertVehicleHistory({
    vehicle_id: vehicleId,
    owner_id: actor.userId,
    entry_type: parsed.data.entryType,
    title: parsed.data.title,
    description: parsed.data.description,
    event_date: parsed.data.eventDate ?? new Date().toISOString().slice(0, 10),
  });
}

export async function updateVehicleHistoryEntry(
  actor: AuthenticatedActor,
  vehicleId: string,
  entryId: string,
  rawInput: unknown,
  port?: VehicleServicePort,
): Promise<VehicleHistoryRecord> {
  if (!isValidUuid(vehicleId) || !isValidUuid(entryId)) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'Identificador inválido.');
  }

  const parsed = vehicleHistorySchema.partial().safeParse(rawInput);
  if (!parsed.success) {
    throw new ServiceError(
      400,
      'VALIDATION_ERROR',
      parsed.error.issues[0]?.message || 'Dados inválidos para atualização do histórico.',
      parsed.error.issues,
    );
  }

  const servicePort = port ?? createSupabaseVehiclePort();
  const entry = await servicePort.findVehicleHistoryById(entryId);
  if (!entry || entry.vehicle_id !== vehicleId) {
    throw new ServiceError(404, 'NOT_FOUND', 'Registro de histórico não encontrado.');
  }
  if (entry.owner_id !== actor.userId) {
    throw new ServiceError(
      403,
      'FORBIDDEN',
      'Você não pode editar o histórico de veículo de outro usuário.',
    );
  }

  const patch: Record<string, unknown> = {};
  if (parsed.data.entryType !== undefined) patch.entry_type = parsed.data.entryType;
  if (parsed.data.title !== undefined) patch.title = parsed.data.title;
  if (parsed.data.description !== undefined) patch.description = parsed.data.description;
  if (parsed.data.eventDate !== undefined) patch.event_date = parsed.data.eventDate;

  if (Object.keys(patch).length === 0) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'Nenhum campo informado para atualização.');
  }

  return servicePort.updateVehicleHistory(entryId, patch);
}

export async function deleteVehicleHistoryEntry(
  actor: AuthenticatedActor,
  vehicleId: string,
  entryId: string,
  port?: VehicleServicePort,
): Promise<{ deleted: true; entryId: string }> {
  if (!isValidUuid(vehicleId) || !isValidUuid(entryId)) {
    throw new ServiceError(400, 'VALIDATION_ERROR', 'Identificador inválido.');
  }

  const servicePort = port ?? createSupabaseVehiclePort();
  const entry = await servicePort.findVehicleHistoryById(entryId);
  if (!entry || entry.vehicle_id !== vehicleId) {
    throw new ServiceError(404, 'NOT_FOUND', 'Registro de histórico não encontrado.');
  }
  if (entry.owner_id !== actor.userId) {
    throw new ServiceError(
      403,
      'FORBIDDEN',
      'Você não pode excluir o histórico de veículo de outro usuário.',
    );
  }

  await servicePort.deleteVehicleHistory(entryId);
  return { deleted: true, entryId };
}
