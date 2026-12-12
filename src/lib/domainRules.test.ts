import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ARENA_CATEGORIES,
  MARKETPLACE_CATEGORIES,
  calculateArenaPoints,
  normalizePagination,
  validateArenaVoteEligibility,
  validateClassicVehicleAge,
  vehicleSchema,
} from './domainRules';

test('BC ARENA: bloqueia voto de conta não verificada', () => {
  const result = validateArenaVoteEligibility({
    voterId: 'user-1',
    isVerified: false,
    challengerId: 'user-2',
    opponentId: 'user-3',
    alreadyVoted: false,
  });
  assert.equal(result.allowed, false);
  assert.match(result.reason ?? '', /verificados/i);
});

test('BC ARENA: bloqueia auto-voto de participante na própria batalha', () => {
  const result = validateArenaVoteEligibility({
    voterId: 'user-2',
    isVerified: true,
    challengerId: 'user-2',
    opponentId: 'user-3',
    alreadyVoted: false,
  });
  assert.equal(result.allowed, false);
  assert.match(result.reason ?? '', /própria batalha/i);
});

test('BC ARENA: bloqueia voto duplicado e permite voto válido', () => {
  const dup = validateArenaVoteEligibility({
    voterId: 'user-1',
    isVerified: true,
    challengerId: 'user-2',
    opponentId: 'user-3',
    alreadyVoted: true,
  });
  assert.equal(dup.allowed, false);

  const ok = validateArenaVoteEligibility({
    voterId: 'user-1',
    isVerified: true,
    challengerId: 'user-2',
    opponentId: 'user-3',
    alreadyVoted: false,
  });
  assert.equal(ok.allowed, true);
  assert.equal(ok.reason, null);
});

test('BC ARENA: PRO não aumenta pontuação e categoria Antigos respeita idade mínima', () => {
  assert.equal(calculateArenaPoints(100, false), 100);
  assert.equal(calculateArenaPoints(100, true), 100);

  const tooNew = validateClassicVehicleAge(2012, 20, 2026);
  assert.equal(tooNew.eligible, false);
  assert.equal(tooNew.ageYears, 14);

  const classic = validateClassicVehicleAge(1998, 20, 2026);
  assert.equal(classic.eligible, true);
  assert.equal(classic.ageYears, 28);
});

test('Taxonomias oficiais e schema de veículo validam corretamente', () => {
  assert.equal(MARKETPLACE_CATEGORIES.length, 10);
  assert.ok(ARENA_CATEGORIES.includes('Fixa sem mola'));
  assert.ok(ARENA_CATEGORIES.includes('0,0'));

  const parsed = vehicleSchema.safeParse({
    brand: 'Chevrolet',
    model: 'Classic',
    year: 2012,
    engine: '1.0 Flex',
    suspensionType: 'Rebaixado',
    wheelDiameterInch: 17,
  });
  assert.equal(parsed.success, true);
});

test('Paginação normaliza limites e deslocamentos com segurança', () => {
  assert.deepEqual(normalizePagination(undefined, undefined), {
    page: 1,
    pageSize: 10,
    from: 0,
    to: 9,
  });
  assert.deepEqual(normalizePagination(-3, 500), {
    page: 1,
    pageSize: 50,
    from: 0,
    to: 49,
  });
  assert.deepEqual(normalizePagination(3, 15), {
    page: 3,
    pageSize: 15,
    from: 30,
    to: 44,
  });
});
