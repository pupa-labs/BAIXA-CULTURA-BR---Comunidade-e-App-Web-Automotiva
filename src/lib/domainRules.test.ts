import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ARENA_CATEGORIES,
  MARKETPLACE_CATEGORIES,
  buildOwnedStoragePath,
  calculateArenaPoints,
  checkPostMutationGuard,
  checkVehicleBattleMutationGuard,
  commentCreateSchema,
  extractHashtags,
  inferPostMediaType,
  isSafeStoragePath,
  normalizePagination,
  normalizeSignedUrlTtl,
  postCreateSchema,
  reportCreateSchema,
  validateArenaVoteEligibility,
  validateClassicVehicleAge,
  validateStorageFileMeta,
  validateStoragePathOwnership,
  vehicleHistorySchema,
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

test('Storage: valida MIME types, limites de tamanho e caminhos seguros', () => {
  assert.equal(
    validateStorageFileMeta({
      bucket: 'avatars',
      mimeType: 'image/webp',
      fileSizeBytes: 1024 * 1024,
    }).valid,
    true,
  );
  assert.equal(
    validateStorageFileMeta({
      bucket: 'vehicle-photos',
      mimeType: 'video/mp4',
      fileSizeBytes: 1024 * 1024,
    }).valid,
    false,
  );
  assert.equal(
    validateStorageFileMeta({
      bucket: 'avatars',
      mimeType: 'image/png',
      fileSizeBytes: 6 * 1024 * 1024,
    }).valid,
    false,
  );
  assert.equal(
    validateStorageFileMeta({
      bucket: 'post-media',
      mimeType: 'video/mp4',
      fileSizeBytes: 51 * 1024 * 1024,
    }).valid,
    false,
  );

  assert.equal(isSafeStoragePath('../segredo.png'), false);
  assert.equal(isSafeStoragePath('https://externo.com/foto.jpg'), false);
  assert.equal(
    isSafeStoragePath('11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/foto.jpg'),
    true,
  );

  const built = buildOwnedStoragePath({
    bucket: 'vehicle-photos',
    userId: '11111111-1111-4111-8111-111111111111',
    vehicleId: '22222222-2222-4222-8222-222222222222',
    filename: 'Minha Foto Top!!.jpg',
  });
  assert.equal(
    built,
    '11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/Minha_Foto_Top_.jpg',
  );

  assert.equal(
    validateStoragePathOwnership({
      bucket: 'vehicle-photos',
      path: built,
      userId: '33333333-3333-4333-8333-333333333333',
    }).valid,
    false,
  );

  assert.equal(normalizeSignedUrlTtl(10), 60);
  assert.equal(normalizeSignedUrlTtl(99999), 3600);
  assert.equal(normalizeSignedUrlTtl(undefined), 300);
});

test('Comunidade & Garagem: extração de hashtags, tipo de mídia e guardas de domínio', () => {
  assert.deepEqual(extractHashtags('Projeto novo #Fixa #fixa #BaixaCulturaBR #MG'), [
    '#Fixa',
    '#BaixaCulturaBR',
    '#MG',
  ]);
  assert.equal(inferPostMediaType([]), 'none');
  assert.equal(inferPostMediaType(['u/p/foto.jpg']), 'image');
  assert.equal(inferPostMediaType(['u/p/video.mp4']), 'video');
  assert.equal(inferPostMediaType(['u/p/foto.jpg', 'u/p/video.webm']), 'mixed');

  assert.equal(
    checkVehicleBattleMutationGuard({
      operation: 'delete',
      hasActiveBattle: true,
      hasAnyBattleHistory: true,
    }).allowed,
    false,
  );

  assert.equal(
    checkPostMutationGuard({
      actorId: 'u1',
      postAuthorId: 'u1',
      currentStatus: 'active',
      rawPayload: { likes_count: 999 },
    }).allowed,
    false,
  );
  assert.equal(
    checkPostMutationGuard({
      actorId: 'u1',
      postAuthorId: 'u1',
      currentStatus: 'removed',
      requestedStatus: 'active',
    }).allowed,
    false,
  );

  assert.equal(postCreateSchema.safeParse({ caption: '', mediaUrls: [] }).success, false);
  assert.equal(commentCreateSchema.safeParse({ content: '   ' }).success, false);
  assert.equal(
    reportCreateSchema.safeParse({
      targetType: 'post',
      targetId: '11111111-1111-4111-8111-111111111111',
      reason: 'Conteúdo ofensivo',
    }).success,
    true,
  );
  assert.equal(
    vehicleHistorySchema.safeParse({
      entryType: 'upgrade',
      title: 'Suspensão a ar instalada',
      eventDate: '2026-10-15',
    }).success,
    true,
  );
});
