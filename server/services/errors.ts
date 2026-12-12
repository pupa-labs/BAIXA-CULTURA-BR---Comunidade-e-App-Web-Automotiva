import type { Response } from 'express';

export type ServiceErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'VALIDATION_ERROR'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'SERVICE_UNAVAILABLE'
  | 'STORAGE_ERROR'
  | 'INTERNAL_ERROR';

export class ServiceError extends Error {
  public readonly statusCode: number;
  public readonly code: ServiceErrorCode;
  public readonly details?: unknown;

  constructor(
    statusCode: number,
    code: ServiceErrorCode,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = 'ServiceError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export function isServiceError(err: unknown): err is ServiceError {
  return err instanceof ServiceError;
}

export function mapDatabaseError(err: unknown, fallbackMessage: string): ServiceError {
  if (isServiceError(err)) {
    return err;
  }

  const pgErr = err as { code?: string; message?: string } | null;
  const code = pgErr?.code ?? '';
  const msg = (pgErr?.message ?? '').trim();

  if (code === '23505') {
    if (/moderation_reports|unique_open/i.test(msg)) {
      return new ServiceError(
        409,
        'CONFLICT',
        'Você já possui uma denúncia aberta ou em análise para este item.',
      );
    }
    return new ServiceError(409, 'CONFLICT', 'Registro duplicado já existente.');
  }

  if (code === '23503') {
    return new ServiceError(
      400,
      'VALIDATION_ERROR',
      'Referência inválida ou inexistente para esta operação.',
    );
  }

  if (code === '42501') {
    return new ServiceError(
      403,
      'FORBIDDEN',
      'Permissão insuficiente para executar esta operação.',
    );
  }

  if (
    code === '42P01' ||
    code === 'PGRST205' ||
    code === '42703' ||
    code === '42883' ||
    /could not find the table|relation .* does not exist/i.test(msg)
  ) {
    return new ServiceError(
      503,
      'SERVICE_UNAVAILABLE',
      'Estrutura do banco Supabase pendente de aplicação das migrações 001/002.',
    );
  }

  if (
    /fetch failed|enotfound|econnrefused|invalid api key|invalid jwt/i.test(msg)
  ) {
    return new ServiceError(
      503,
      'SERVICE_UNAVAILABLE',
      'Conexão com o Supabase indisponível ou credenciais do ambiente inválidas.',
    );
  }

  if (
    code === 'P0001' &&
    msg &&
    !/(postgres|select |insert |update |delete |schema|supabase_service_role|jwt)/i.test(msg)
  ) {
    // Mensagens controladas disparadas por triggers da migração 002 em português
    const isConflict = /(batalha|histórico oficial|Limite temporário)/i.test(msg);
    return new ServiceError(isConflict ? 409 : 400, isConflict ? 'CONFLICT' : 'VALIDATION_ERROR', msg);
  }

  return new ServiceError(500, 'INTERNAL_ERROR', fallbackMessage);
}

export function sendServiceError(res: Response, err: unknown, fallbackMessage = 'Erro interno no servidor.'): void {
  const safeErr = mapDatabaseError(err, fallbackMessage);

  if (safeErr.statusCode >= 500) {
    console.error('[BAIXA CULTURA BR][ServiceError]', safeErr.code, safeErr.message);
  }

  const body: { error: string; code: ServiceErrorCode; details?: unknown } = {
    error: safeErr.message,
    code: safeErr.code,
  };

  if (safeErr.statusCode < 500 && safeErr.details !== undefined) {
    body.details = safeErr.details;
  }

  res.status(safeErr.statusCode).json(body);
}
