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

export const vehicleSchema = z.object({
  brand: z.string().min(2, 'Informe a marca do veículo.'),
  model: z.string().min(1, 'Informe o modelo do veículo.'),
  year: z.coerce.number().int().min(1900, 'Ano inválido.').max(2035, 'Ano inválido.'),
  version: z.string().optional(),
  bodyStyle: z.string().optional(),
  engine: z.string().min(2, 'Informe o motor.'),
  suspensionType: z.string().min(2, 'Selecione o tipo de suspensão.'),
  wheels: z.string().optional(),
  wheelDiameterInch: z.coerce.number().int().min(12).max(26),
  description: z.string().max(600, 'Máximo de 600 caracteres.').optional(),
});

export type LoginFormValues = z.infer<typeof loginSchema>;
export type RegisterFormValues = z.infer<typeof registerSchema>;
export type VehicleFormValues = z.infer<typeof vehicleSchema>;
