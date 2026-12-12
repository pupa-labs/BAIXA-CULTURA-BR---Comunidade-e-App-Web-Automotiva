import type { NextFunction, Request, Response } from 'express';
import { getServerSupabaseAdmin } from '../supabase.ts';
import { ServiceError, sendServiceError } from './errors.ts';

export type MemberRole = 'member' | 'moderator' | 'admin' | 'super_admin';

export interface AuthenticatedActor {
  userId: string;
  role: MemberRole;
  isVerified: boolean;
  isPro: boolean;
  accessToken: string;
}

export interface AuthLookupPort {
  getUserByToken(token: string): Promise<{ id: string } | null>;
  getProfileAuthMeta(userId: string): Promise<{
    role: MemberRole;
    is_verified: boolean;
    is_pro: boolean;
  } | null>;
}

function createSupabaseAuthLookupPort(): AuthLookupPort {
  const admin = getServerSupabaseAdmin();
  if (!admin) {
    throw new ServiceError(
      503,
      'SERVICE_UNAVAILABLE',
      'Supabase não configurado no servidor.',
    );
  }

  return {
    async getUserByToken(token: string) {
      const { data, error } = await admin.auth.getUser(token);
      if (error || !data?.user) return null;
      return { id: data.user.id };
    },
    async getProfileAuthMeta(userId: string) {
      const { data, error } = await admin
        .from('profiles')
        .select('role, is_verified, is_pro')
        .eq('id', userId)
        .maybeSingle();
      if (error || !data) return null;
      return data as {
        role: MemberRole;
        is_verified: boolean;
        is_pro: boolean;
      };
    },
  };
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  return token.length > 0 ? token : null;
}

export function hasModulePermission(
  role: MemberRole,
  allowedRoles: readonly MemberRole[],
): boolean {
  return allowedRoles.includes(role);
}

export async function authenticateBearerToken(
  authHeader: string | undefined,
  lookupPort?: AuthLookupPort,
): Promise<AuthenticatedActor> {
  const token = extractBearerToken(authHeader);
  if (!token) {
    throw new ServiceError(
      401,
      'UNAUTHORIZED',
      'Autenticação obrigatória. Entre na sua conta para continuar.',
    );
  }

  const port = lookupPort ?? createSupabaseAuthLookupPort();
  const user = await port.getUserByToken(token);
  if (!user) {
    throw new ServiceError(401, 'UNAUTHORIZED', 'Sessão inválida ou expirada.');
  }

  const profile = await port.getProfileAuthMeta(user.id);
  if (!profile) {
    throw new ServiceError(
      403,
      'FORBIDDEN',
      'Perfil de membro não encontrado ou indisponível.',
    );
  }

  return {
    userId: user.id,
    role: profile.role,
    isVerified: Boolean(profile.is_verified),
    isPro: Boolean(profile.is_pro),
    accessToken: token,
  };
}

export async function optionalAuthenticateBearerToken(
  authHeader: string | undefined,
  lookupPort?: AuthLookupPort,
): Promise<AuthenticatedActor | null> {
  if (!authHeader) {
    return null;
  }
  return authenticateBearerToken(authHeader, lookupPort);
}

export async function verifyRoleAuthorization(
  authHeader: string | undefined,
  allowedRoles: readonly MemberRole[],
  lookupPort?: AuthLookupPort,
): Promise<AuthenticatedActor> {
  const actor = await authenticateBearerToken(authHeader, lookupPort);
  if (!hasModulePermission(actor.role, allowedRoles)) {
    throw new ServiceError(
      403,
      'FORBIDDEN',
      'Seu perfil não possui permissão para executar esta operação.',
    );
  }
  return actor;
}

export interface AuthenticatedExpressRequest extends Request {
  actor?: AuthenticatedActor | null;
}

export function requireAuthMiddleware(lookupPort?: AuthLookupPort) {
  return async (req: AuthenticatedExpressRequest, res: Response, next: NextFunction) => {
    try {
      req.actor = await authenticateBearerToken(req.headers.authorization, lookupPort);
      next();
    } catch (err) {
      sendServiceError(res, err, 'Falha na autenticação.');
    }
  };
}

export function optionalAuthMiddleware(lookupPort?: AuthLookupPort) {
  return async (req: AuthenticatedExpressRequest, res: Response, next: NextFunction) => {
    try {
      req.actor = await optionalAuthenticateBearerToken(req.headers.authorization, lookupPort);
      next();
    } catch (err) {
      sendServiceError(res, err, 'Falha ao validar sessão.');
    }
  };
}

export function requireRolesMiddleware(
  allowedRoles: readonly MemberRole[],
  lookupPort?: AuthLookupPort,
) {
  return async (req: AuthenticatedExpressRequest, res: Response, next: NextFunction) => {
    try {
      req.actor = await verifyRoleAuthorization(
        req.headers.authorization,
        allowedRoles,
        lookupPort,
      );
      next();
    } catch (err) {
      sendServiceError(res, err, 'Acesso negado.');
    }
  };
}
