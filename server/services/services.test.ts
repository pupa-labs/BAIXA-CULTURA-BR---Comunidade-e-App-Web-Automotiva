import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import { createApiApp } from '../app.ts';
import type { AuthLookupPort } from './authService.ts';
import type { CommentRecord, CommentServicePort } from './commentService.ts';
import type { PostRecord, PostServicePort } from './postService.ts';
import type { ModerationReportRecord, ReportServicePort } from './reportService.ts';
import {
  type ShareAdminClientLike,
  type ShareServicePort,
  createSupabaseSharePort,
  parseRegisterPostShareRpcResult,
} from './shareService.ts';
import type { StoragePort } from './storageService.ts';
import type { VehicleHistoryRecord, VehicleRecord, VehicleServicePort } from './vehicleService.ts';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const MOD_USER = '33333333-3333-4333-8333-333333333333';

const VEH_A_PUB = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const VEH_A_PRIV = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const VEH_B_BATTLE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const POST_ACTIVE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const POST_REMOVED = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const POST_HIDDEN = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const COMMENT_B = '99999999-9999-4999-8999-999999999999';
const REPORT_OPEN = '88888888-8888-4888-8888-888888888888';

const PHOTO_PUB = `${USER_A}/${VEH_A_PUB}/classic.jpg`;
const PHOTO_PUB_UNLINKED = `${USER_A}/${VEH_A_PUB}/segredo.jpg`;
const PHOTO_PRIV = `${USER_A}/${VEH_A_PRIV}/garagem_privada.jpg`;
const POST_MEDIA_ACTIVE = `${USER_A}/post1234/encontro.jpg`;
const POST_MEDIA_HIDDEN = `${USER_A}/post5678/oculto.jpg`;

function createTestHarness() {
  let signedUrlCalls = 0;
  let shareCalls = 0;
  const auditLogs: Array<Record<string, unknown>> = [];

  const vehicles = new Map<string, VehicleRecord>([
    [
      VEH_A_PUB,
      {
        id: VEH_A_PUB,
        owner_id: USER_A,
        brand: 'Chevrolet',
        model: 'Classic',
        year: 2012,
        version: 'LS',
        body_style: 'Sedan',
        engine: '1.0 Flex',
        suspension_type: 'Fixa',
        wheels: 'Orbital 17',
        wheel_diameter_inch: 17,
        modifications: 'Longarina retrabalhada',
        preparation: 'Aspirado leve',
        description: 'Projeto de MG',
        photos: [PHOTO_PUB],
        is_published: true,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ],
    [
      VEH_A_PRIV,
      {
        id: VEH_A_PRIV,
        owner_id: USER_A,
        brand: 'Volkswagen',
        model: 'Gol G4',
        year: 2008,
        version: '1.6',
        body_style: 'Hatch',
        engine: 'AP 1.6',
        suspension_type: 'Rosca',
        wheels: 'Surf 17',
        wheel_diameter_inch: 17,
        modifications: '',
        preparation: '',
        description: 'Privado',
        photos: [PHOTO_PRIV],
        is_published: false,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ],
    [
      VEH_B_BATTLE,
      {
        id: VEH_B_BATTLE,
        owner_id: USER_B,
        brand: 'Fiat',
        model: 'Uno',
        year: 1995,
        version: 'CS',
        body_style: 'Hatch',
        engine: '1.5',
        suspension_type: 'Ar',
        wheels: '15',
        wheel_diameter_inch: 15,
        modifications: '',
        preparation: '',
        description: 'Em batalha BC ARENA',
        photos: [],
        is_published: true,
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ],
  ]);

  const historyEntries = new Map<string, VehicleHistoryRecord>();

  const posts = new Map<string, PostRecord>([
    [
      POST_ACTIVE,
      {
        id: POST_ACTIVE,
        author_id: USER_A,
        vehicle_id: VEH_A_PUB,
        club_id: null,
        caption: 'Encontro em MG #BaixaCulturaBR',
        media_urls: [POST_MEDIA_ACTIVE],
        media_type: 'image',
        hashtags: ['#BaixaCulturaBR'],
        likes_count: 5,
        comments_count: 1,
        saves_count: 0,
        shares_count: 2,
        is_featured: false,
        status: 'active',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ],
    [
      POST_REMOVED,
      {
        id: POST_REMOVED,
        author_id: USER_A,
        vehicle_id: null,
        club_id: null,
        caption: 'Removida pela moderação',
        media_urls: [],
        media_type: 'none',
        hashtags: [],
        likes_count: 0,
        comments_count: 0,
        saves_count: 0,
        shares_count: 0,
        is_featured: false,
        status: 'removed',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ],
    [
      POST_HIDDEN,
      {
        id: POST_HIDDEN,
        author_id: USER_A,
        vehicle_id: null,
        club_id: null,
        caption: 'Post oculto',
        media_urls: [POST_MEDIA_HIDDEN],
        media_type: 'image',
        hashtags: [],
        likes_count: 0,
        comments_count: 0,
        saves_count: 0,
        shares_count: 0,
        is_featured: false,
        status: 'hidden',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ],
  ]);

  const comments = new Map<string, CommentRecord>([
    [
      COMMENT_B,
      {
        id: COMMENT_B,
        post_id: POST_ACTIVE,
        author_id: USER_B,
        content: 'Top demais o Classic!',
        created_at: '2026-01-01T00:00:00.000Z',
        updated_at: '2026-01-01T00:00:00.000Z',
      },
    ],
  ]);

  const reports = new Map<string, ModerationReportRecord>([
    [
      REPORT_OPEN,
      {
        id: REPORT_OPEN,
        reporter_id: USER_B,
        target_type: 'post',
        target_id: POST_HIDDEN,
        reason: 'Suspeita de spam',
        status: 'open',
        reviewed_by: null,
        created_at: '2026-01-01T00:00:00.000Z',
      },
    ],
  ]);

  const authPort: AuthLookupPort = {
    async getUserByToken(token: string) {
      if (token === 'token-a') return { id: USER_A };
      if (token === 'token-b') return { id: USER_B };
      if (token === 'token-mod') return { id: MOD_USER };
      return null;
    },
    async getProfileAuthMeta(userId: string) {
      if (userId === USER_A) return { role: 'member', is_verified: true, is_pro: false };
      if (userId === USER_B) return { role: 'member', is_verified: false, is_pro: false };
      if (userId === MOD_USER) return { role: 'moderator', is_verified: true, is_pro: true };
      return null;
    },
  };

  const storagePort: StoragePort = {
    async findVehicleOwnerAndPhotos(vehicleId: string) {
      const v = vehicles.get(vehicleId);
      if (!v) return null;
      return {
        id: v.id,
        owner_id: v.owner_id,
        is_published: v.is_published,
        photos: v.photos,
      };
    },
    async findPostsByAuthorForMedia(authorId: string) {
      return Array.from(posts.values())
        .filter((p) => p.author_id === authorId)
        .map((p) => ({
          id: p.id,
          author_id: p.author_id,
          status: p.status,
          media_urls: p.media_urls,
        }));
    },
    async hasOpenReportForPost(postId: string) {
      return Array.from(reports.values()).some(
        (r) =>
          r.target_type === 'post' &&
          r.target_id === postId &&
          (r.status === 'open' || r.status === 'reviewing'),
      );
    },
    async createSignedUploadUrl(bucket, path) {
      return {
        signedUrl: `https://storage.local/upload/${bucket}/${path}?token=up-tok`,
        token: 'up-tok',
        path,
      };
    },
    async createSignedUrl(bucket, path, expiresInSeconds) {
      signedUrlCalls += 1;
      return `https://storage.local/sign/${bucket}/${path}?exp=${expiresInSeconds}`;
    },
    getPublicUrl(bucket, path) {
      return `https://storage.local/public/${bucket}/${path}`;
    },
    async removeObjects() {
      return;
    },
  };

  const vehiclePort: VehicleServicePort = {
    async listVehicles({ ownerId, publishedOnly, from, to }) {
      const filtered = Array.from(vehicles.values()).filter((v) => {
        if (ownerId && v.owner_id !== ownerId) return false;
        if (publishedOnly && !v.is_published) return false;
        return true;
      });
      return { items: filtered.slice(from, to + 1), total: filtered.length };
    },
    async findVehicleById(vehicleId) {
      return vehicles.get(vehicleId) ?? null;
    },
    async getVehicleBattleFlags(vehicleId) {
      if (vehicleId === VEH_B_BATTLE) {
        return { hasActiveBattle: true, hasAnyBattleHistory: true };
      }
      return { hasActiveBattle: false, hasAnyBattleHistory: false };
    },
    async insertVehicle(payload) {
      const id = '12121212-1212-4121-8121-121212121212';
      const rec: VehicleRecord = {
        id,
        owner_id: String(payload.owner_id),
        brand: String(payload.brand),
        model: String(payload.model),
        year: Number(payload.year),
        version: String(payload.version ?? ''),
        body_style: String(payload.body_style ?? ''),
        engine: String(payload.engine ?? ''),
        suspension_type: String(payload.suspension_type ?? ''),
        wheels: String(payload.wheels ?? ''),
        wheel_diameter_inch: Number(payload.wheel_diameter_inch),
        modifications: String(payload.modifications ?? ''),
        preparation: String(payload.preparation ?? ''),
        description: String(payload.description ?? ''),
        photos: (payload.photos as string[]) ?? [],
        is_published: Boolean(payload.is_published),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      vehicles.set(id, rec);
      return rec;
    },
    async updateVehicle(vehicleId, patch) {
      const current = vehicles.get(vehicleId)!;
      const next = { ...current, ...patch, updated_at: new Date().toISOString() } as VehicleRecord;
      vehicles.set(vehicleId, next);
      return next;
    },
    async deleteVehicle(vehicleId) {
      vehicles.delete(vehicleId);
    },
    async listVehicleHistory(vehicleId) {
      return Array.from(historyEntries.values()).filter((h) => h.vehicle_id === vehicleId);
    },
    async findVehicleHistoryById(entryId) {
      return historyEntries.get(entryId) ?? null;
    },
    async insertVehicleHistory(payload) {
      const id = '34343434-3434-4343-8343-343434343434';
      const rec: VehicleHistoryRecord = {
        id,
        vehicle_id: String(payload.vehicle_id),
        owner_id: String(payload.owner_id),
        entry_type: String(payload.entry_type),
        title: String(payload.title),
        description: String(payload.description ?? ''),
        event_date: String(payload.event_date),
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      historyEntries.set(id, rec);
      return rec;
    },
    async updateVehicleHistory(entryId, patch) {
      const cur = historyEntries.get(entryId)!;
      const next = { ...cur, ...patch } as VehicleHistoryRecord;
      historyEntries.set(entryId, next);
      return next;
    },
    async deleteVehicleHistory(entryId) {
      historyEntries.delete(entryId);
    },
  };

  const postPort: PostServicePort = {
    async findVehicleOwner(vehicleId) {
      const v = vehicles.get(vehicleId);
      return v ? { id: v.id, owner_id: v.owner_id } : null;
    },
    async findPostById(postId) {
      return posts.get(postId) ?? null;
    },
    async insertPost(payload) {
      const id = '56565656-5656-4565-8565-565656565656';
      const rec: PostRecord = {
        id,
        author_id: String(payload.author_id),
        vehicle_id: (payload.vehicle_id as string | null) ?? null,
        club_id: (payload.club_id as string | null) ?? null,
        caption: String(payload.caption ?? ''),
        media_urls: (payload.media_urls as string[]) ?? [],
        media_type: payload.media_type as PostRecord['media_type'],
        hashtags: (payload.hashtags as string[]) ?? [],
        likes_count: 0,
        comments_count: 0,
        saves_count: 0,
        shares_count: 0,
        is_featured: false,
        status: 'active',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      posts.set(id, rec);
      return rec;
    },
    async updatePost(postId, patch) {
      const cur = posts.get(postId)!;
      const next = { ...cur, ...patch, updated_at: new Date().toISOString() } as PostRecord;
      posts.set(postId, next);
      return next;
    },
    async deletePost(postId) {
      posts.delete(postId);
    },
  };

  const commentPort: CommentServicePort = {
    async findPostMeta(postId) {
      const p = posts.get(postId);
      return p ? { id: p.id, author_id: p.author_id, status: p.status } : null;
    },
    async listComments(postId) {
      return Array.from(comments.values()).filter((c) => c.post_id === postId);
    },
    async findCommentById(commentId) {
      return comments.get(commentId) ?? null;
    },
    async insertComment(payload) {
      const id = '78787878-7878-4787-8787-787878787878';
      const rec: CommentRecord = {
        id,
        post_id: payload.post_id,
        author_id: payload.author_id,
        content: payload.content,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      comments.set(id, rec);
      return rec;
    },
    async updateComment(commentId, content) {
      const cur = comments.get(commentId)!;
      const next = { ...cur, content, updated_at: new Date().toISOString() };
      comments.set(commentId, next);
      return next;
    },
    async deleteComment(commentId) {
      comments.delete(commentId);
    },
  };

  const reportPort: ReportServicePort = {
    async targetExists(targetType, targetId) {
      if (targetType === 'post') return posts.has(targetId);
      if (targetType === 'vehicle') return vehicles.has(targetId);
      if (targetType === 'comment') return comments.has(targetId);
      return false;
    },
    async hasOpenDuplicateReport(reporterId, targetType, targetId) {
      return Array.from(reports.values()).some(
        (r) =>
          r.reporter_id === reporterId &&
          r.target_type === targetType &&
          r.target_id === targetId &&
          (r.status === 'open' || r.status === 'reviewing'),
      );
    },
    async insertReport(payload) {
      const id = 'abababab-abab-4bab-8bab-abababababab';
      const rec: ModerationReportRecord = {
        id,
        reporter_id: payload.reporter_id,
        target_type: payload.target_type,
        target_id: payload.target_id,
        reason: payload.reason,
        status: 'open',
        reviewed_by: null,
        created_at: new Date().toISOString(),
      };
      reports.set(id, rec);
      return rec;
    },
    async findReportById(reportId) {
      return reports.get(reportId) ?? null;
    },
    async updateReportStatus({ reportId, status, reviewedBy }) {
      const cur = reports.get(reportId)!;
      const next = { ...cur, status, reviewed_by: reviewedBy };
      reports.set(reportId, next);
      return next;
    },
    async updatePostModerationStatus(postId, nextStatus) {
      const p = posts.get(postId);
      if (p) posts.set(postId, { ...p, status: nextStatus });
    },
    async insertAuditLog(payload) {
      auditLogs.push(payload);
    },
  };

  const recordedShareKeys = new Set<string>();
  const sharePort: ShareServicePort = {
    async findActivePost(postId) {
      const p = posts.get(postId);
      return p ? { id: p.id, status: p.status, shares_count: p.shares_count } : null;
    },
    async executeRegisterPostShare({ postId, userId }) {
      shareCalls += 1;
      const key = `${postId}:${userId}`;
      const p = posts.get(postId)!;
      if (recordedShareKeys.has(key)) {
        return { sharesCount: p.shares_count, recorded: false };
      }
      recordedShareKeys.add(key);
      p.shares_count += 1;
      return { sharesCount: p.shares_count, recorded: true };
    },
  };

  const app = createApiApp({
    authPort,
    storagePort,
    vehiclePort,
    postPort,
    commentPort,
    reportPort,
    sharePort,
    isConfiguredOverride: () => true,
  });

  return {
    app,
    getSignedUrlCalls: () => signedUrlCalls,
    getShareCalls: () => shareCalls,
    getAuditLogs: () => auditLogs,
  };
}

async function withServer(
  run: (baseUrl: string, harness: ReturnType<typeof createTestHarness>) => Promise<void>,
) {
  const harness = createTestHarness();
  const server = harness.app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    await run(`http://127.0.0.1:${port}`, harness);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
}

test('1. Usuário não autenticado é bloqueado em recursos privados (401)', async () => {
  await withServer(async (baseUrl) => {
    const r1 = await fetch(`${baseUrl}/api/garage/vehicles?mine=1`);
    assert.equal(r1.status, 401);

    const r2 = await fetch(`${baseUrl}/api/garage/vehicles/${VEH_A_PRIV}`);
    assert.equal(r2.status, 403);

    const r3 = await fetch(`${baseUrl}/api/community/posts`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ caption: 'Teste sem sessão' }),
    });
    assert.equal(r3.status, 401);

    const r4 = await fetch(`${baseUrl}/api/storage/upload-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bucket: 'avatars',
        filename: 'avatar.jpg',
        mimeType: 'image/jpeg',
        fileSizeBytes: 1024,
      }),
    });
    assert.equal(r4.status, 401);
  });
});

test('2 e 4. Bloqueio de acesso a arquivo de outro usuário e URL assinada não autorizada', async () => {
  await withServer(async (baseUrl, harness) => {
    // Usuário B tentando acessar foto de veículo privado de Usuário A
    const privRes = await fetch(`${baseUrl}/api/storage/signed-url`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-b',
      },
      body: JSON.stringify({ bucket: 'vehicle-photos', path: PHOTO_PRIV }),
    });
    assert.equal(privRes.status, 403);

    // Usuário anônimo tentando assinar arquivo não vinculado dentro de pasta de veículo publicado
    const unlinkedRes = await fetch(`${baseUrl}/api/storage/signed-url`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bucket: 'vehicle-photos', path: PHOTO_PUB_UNLINKED }),
    });
    assert.equal(unlinkedRes.status, 403);

    // Usuário B tentando assinar mídia de post oculto do Usuário A
    const hiddenPostRes = await fetch(`${baseUrl}/api/storage/signed-url`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-b',
      },
      body: JSON.stringify({ bucket: 'post-media', path: POST_MEDIA_HIDDEN }),
    });
    assert.equal(hiddenPostRes.status, 403);

    // Usuário B tentando preparar upload para veículo de Usuário A
    const hijackUpload = await fetch(`${baseUrl}/api/storage/upload-url`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-b',
      },
      body: JSON.stringify({
        bucket: 'vehicle-photos',
        filename: 'hack.jpg',
        mimeType: 'image/jpeg',
        fileSizeBytes: 5000,
        vehicleId: VEH_A_PUB,
      }),
    });
    assert.equal(hijackUpload.status, 403);

    // Usuário B tentando excluir foto de Usuário A
    const delOther = await fetch(`${baseUrl}/api/storage/object`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-b',
      },
      body: JSON.stringify({ bucket: 'vehicle-photos', path: PHOTO_PUB }),
    });
    assert.equal(delOther.status, 403);

    assert.equal(harness.getSignedUrlCalls(), 0);
  });
});

test('3. Geração de URL assinada para arquivo autorizado e lote misto', async () => {
  await withServer(async (baseUrl, harness) => {
    // Dono assina foto privada com validade configurável
    const ownerPriv = await fetch(`${baseUrl}/api/storage/signed-url`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-a',
      },
      body: JSON.stringify({
        bucket: 'vehicle-photos',
        path: PHOTO_PRIV,
        expiresInSeconds: 600,
      }),
    });
    assert.equal(ownerPriv.status, 200);
    const ownerBody = (await ownerPriv.json()) as { signedUrl: string; expiresInSeconds: number };
    assert.equal(ownerBody.expiresInSeconds, 600);
    assert.match(ownerBody.signedUrl, /exp=600/);

    // Visitante anônimo assina foto publicada e mídia de post ativo
    const batch = await fetch(`${baseUrl}/api/storage/signed-urls`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [
          { bucket: 'vehicle-photos', path: PHOTO_PUB },
          { bucket: 'vehicle-photos', path: PHOTO_PRIV },
          { bucket: 'post-media', path: POST_MEDIA_ACTIVE },
        ],
      }),
    });
    assert.equal(batch.status, 200);
    const batchBody = (await batch.json()) as {
      results: Array<{ path: string; authorized: boolean; signedUrl: string | null }>;
    };
    assert.equal(batchBody.results[0].authorized, true);
    assert.ok(batchBody.results[0].signedUrl);
    assert.equal(batchBody.results[1].authorized, false);
    assert.equal(batchBody.results[1].signedUrl, null);
    assert.equal(batchBody.results[2].authorized, true);
    assert.equal(harness.getSignedUrlCalls(), 3);
  });
});

test('5 e 6. Storage rejeita MIME type inválido e arquivo acima do limite', async () => {
  await withServer(async (baseUrl) => {
    const badMime = await fetch(`${baseUrl}/api/storage/upload-url`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-a',
      },
      body: JSON.stringify({
        bucket: 'vehicle-photos',
        filename: 'payload.svg',
        mimeType: 'image/svg+xml',
        fileSizeBytes: 1200,
        vehicleId: VEH_A_PUB,
      }),
    });
    assert.equal(badMime.status, 400);

    const oversized = await fetch(`${baseUrl}/api/storage/upload-url`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-a',
      },
      body: JSON.stringify({
        bucket: 'vehicle-photos',
        filename: 'enorme.jpg',
        mimeType: 'image/jpeg',
        fileSizeBytes: 11 * 1024 * 1024,
        vehicleId: VEH_A_PUB,
      }),
    });
    assert.equal(oversized.status, 400);
  });
});

test('7. Bloqueia edição/exclusão de veículo de outro usuário e respeita trava BC ARENA', async () => {
  await withServer(async (baseUrl) => {
    // Usuário B tentando editar veículo de Usuário A
    const otherEdit = await fetch(`${baseUrl}/api/garage/vehicles/${VEH_A_PUB}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-b',
      },
      body: JSON.stringify({ engine: '2.0 Turbo' }),
    });
    assert.equal(otherEdit.status, 403);

    // Usuário B tentando alterar ano do próprio veículo durante batalha ativa da BC ARENA
    const battleEdit = await fetch(`${baseUrl}/api/garage/vehicles/${VEH_B_BATTLE}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-b',
      },
      body: JSON.stringify({ year: 1990 }),
    });
    assert.equal(battleEdit.status, 409);

    // Usuário B tentando excluir veículo em batalha ativa da BC ARENA
    const battleDelete = await fetch(`${baseUrl}/api/garage/vehicles/${VEH_B_BATTLE}`, {
      method: 'DELETE',
      headers: { Authorization: 'Bearer token-b' },
    });
    assert.equal(battleDelete.status, 409);

    // Usuário A tentando vincular veículo de Usuário B ao criar post
    const hijackVehiclePost = await fetch(`${baseUrl}/api/community/posts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-a',
      },
      body: JSON.stringify({
        caption: 'Tentando vincular carro alheio',
        vehicleId: VEH_B_BATTLE,
      }),
    });
    assert.equal(hijackVehiclePost.status, 403);
  });
});

test('8. Bloqueia comentários em publicação removida e protege autoria/post_id', async () => {
  await withServer(async (baseUrl) => {
    const onRemoved = await fetch(`${baseUrl}/api/community/posts/${POST_REMOVED}/comments`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-a',
      },
      body: JSON.stringify({ content: 'Comentando em post removido' }),
    });
    assert.equal(onRemoved.status, 409);

    const tamperComment = await fetch(`${baseUrl}/api/community/comments/${COMMENT_B}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-b',
      },
      body: JSON.stringify({ content: 'Editado', author_id: USER_A }),
    });
    assert.equal(tamperComment.status, 400);
  });
});

test('9. Bloqueia manipulação de contadores, reativação de post removido e garante compartilhamento idempotente', async () => {
  await withServer(async (baseUrl, harness) => {
    const fakeCounters = await fetch(`${baseUrl}/api/community/posts`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-a',
      },
      body: JSON.stringify({ caption: 'Post normal', likes_count: 999 }),
    });
    assert.equal(fakeCounters.status, 400);

    const reactivateRemoved = await fetch(`${baseUrl}/api/community/posts/${POST_REMOVED}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-a',
      },
      body: JSON.stringify({ status: 'active' }),
    });
    assert.equal(reactivateRemoved.status, 403);

    const tamperShare = await fetch(`${baseUrl}/api/community/posts/${POST_ACTIVE}/share`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-b',
      },
      body: JSON.stringify({ shares_count: 500 }),
    });
    assert.equal(tamperShare.status, 400);

    const share1 = await fetch(`${baseUrl}/api/community/posts/${POST_ACTIVE}/share`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-b',
      },
      body: JSON.stringify({ channel: 'link' }),
    });
    assert.equal(share1.status, 200);
    const s1Body = (await share1.json()) as { sharesCount: number; recorded: boolean };
    assert.equal(s1Body.sharesCount, 3);
    assert.equal(s1Body.recorded, true);

    const share2 = await fetch(`${baseUrl}/api/community/posts/${POST_ACTIVE}/share`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-b',
      },
      body: JSON.stringify({ channel: 'link' }),
    });
    assert.equal(share2.status, 200);
    const s2Body = (await share2.json()) as { sharesCount: number; recorded: boolean };
    assert.equal(s2Body.sharesCount, 3);
    assert.equal(s2Body.recorded, false);
    assert.equal(harness.getShareCalls(), 2);
  });
});

test('10. Validação de entradas inválidas, denúncia duplicada e moderação RBAC', async () => {
  await withServer(async (baseUrl, harness) => {
    const invalidVehicle = await fetch(`${baseUrl}/api/garage/vehicles`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-a',
      },
      body: JSON.stringify({ brand: 'X', year: 1700 }),
    });
    assert.equal(invalidVehicle.status, 400);

    const dupReport = await fetch(`${baseUrl}/api/community/reports`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-b',
      },
      body: JSON.stringify({
        targetType: 'post',
        targetId: POST_HIDDEN,
        reason: 'Denúncia duplicada',
      }),
    });
    assert.equal(dupReport.status, 409);

    // Membro comum tentando moderar denúncia
    const memberModerate = await fetch(`${baseUrl}/api/admin/moderation/${REPORT_OPEN}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-a',
      },
      body: JSON.stringify({ status: 'resolved', postAction: 'remove' }),
    });
    assert.equal(memberModerate.status, 403);

    // Moderador resolvendo denúncia e gravando auditoria
    const modResolve = await fetch(`${baseUrl}/api/admin/moderation/${REPORT_OPEN}`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-mod',
      },
      body: JSON.stringify({
        status: 'resolved',
        postAction: 'remove',
        note: 'Removido após análise',
      }),
    });
    assert.equal(modResolve.status, 200);
    assert.equal(harness.getAuditLogs().length, 1);
    assert.equal(harness.getAuditLogs()[0]?.action, 'moderation_resolved');
  });
});

test('11. Compartilhamento via createSupabaseSharePort usa exclusivamente RPC do usuário e bloqueia qualquer fallback service_role', async () => {
  const shareSet = new Set<string>();
  let totalShares = 2;
  let adminPostSharesAccessCount = 0;
  let rpcCalls = 0;
  let lastTokenSeen: string | null = null;
  let nextRpcResponse:
    | { data: unknown; error: unknown }
    | ((args: { target_post_id: string; target_channel: string }) => {
        data: unknown;
        error: unknown;
      }) = ({ target_post_id }) => {
    const key = `${target_post_id}:${lastTokenSeen}`;
    if (shareSet.has(key)) {
      return { data: [{ shares_count: totalShares, recorded: false }], error: null };
    }
    shareSet.add(key);
    totalShares += 1;
    return { data: [{ shares_count: totalShares, recorded: true }], error: null };
  };
  let userClientAvailable = true;

  const adminClient: ShareAdminClientLike = {
    from(table: string) {
      if (table === 'post_shares') {
        adminPostSharesAccessCount += 1;
        throw new Error('service_role não deve acessar post_shares diretamente');
      }
      return {
        select() {
          return {
            eq(_col: string, id: string) {
              return {
                async maybeSingle() {
                  if (id === POST_ACTIVE) {
                    return {
                      data: { id: POST_ACTIVE, status: 'active', shares_count: totalShares },
                      error: null,
                    };
                  }
                  if (id === POST_REMOVED) {
                    return {
                      data: { id: POST_REMOVED, status: 'removed', shares_count: 0 },
                      error: null,
                    };
                  }
                  return { data: null, error: null };
                },
              };
            },
          };
        },
      };
    },
  };

  const realSharePort = createSupabaseSharePort({
    getAdminClient: () => adminClient,
    createUserClient: (token: string) => {
      if (!userClientAvailable) return null;
      lastTokenSeen = token;
      return {
        async rpc(fn: string, args: { target_post_id: string; target_channel: string }) {
          assert.equal(fn, 'register_post_share');
          rpcCalls += 1;
          return typeof nextRpcResponse === 'function' ? nextRpcResponse(args) : nextRpcResponse;
        },
      };
    },
  });

  const authPort: AuthLookupPort = {
    async getUserByToken(token: string) {
      if (token === 'token-a') return { id: USER_A };
      if (token === 'token-b') return { id: USER_B };
      return null;
    },
    async getProfileAuthMeta(userId: string) {
      return { role: 'member', is_verified: userId === USER_A, is_pro: false };
    },
  };

  const app = createApiApp({
    authPort,
    sharePort: realSharePort,
    isConfiguredOverride: () => true,
  });

  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', () => resolve()));
  const { port } = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Usuário não autenticado e token inválido rejeitados (401) sem chamar RPC
    const noAuth = await fetch(`${baseUrl}/api/community/posts/${POST_ACTIVE}/share`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ channel: 'link' }),
    });
    assert.equal(noAuth.status, 401);

    const invalidToken = await fetch(`${baseUrl}/api/community/posts/${POST_ACTIVE}/share`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-invalido',
      },
      body: JSON.stringify({ channel: 'link' }),
    });
    assert.equal(invalidToken.status, 401);
    assert.equal(rpcCalls, 0);

    // 2. Bloqueia envio de profile_id / recorded / shares_count pelo cliente
    const tamperProfile = await fetch(`${baseUrl}/api/community/posts/${POST_ACTIVE}/share`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-b',
      },
      body: JSON.stringify({ channel: 'link', profile_id: USER_A }),
    });
    assert.equal(tamperProfile.status, 400);
    assert.equal(rpcCalls, 0);

    // 3. Usuário autenticado registra compartilhamento via RPC e duplicado respeita idempotência
    const first = await fetch(`${baseUrl}/api/community/posts/${POST_ACTIVE}/share`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-b',
      },
      body: JSON.stringify({ channel: 'native' }),
    });
    assert.equal(first.status, 200);
    assert.equal(lastTokenSeen, 'token-b');
    assert.deepEqual(await first.json(), {
      postId: POST_ACTIVE,
      sharesCount: 3,
      recorded: true,
    });

    const dup = await fetch(`${baseUrl}/api/community/posts/${POST_ACTIVE}/share`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-b',
      },
      body: JSON.stringify({ channel: 'native' }),
    });
    assert.equal(dup.status, 200);
    assert.deepEqual(await dup.json(), {
      postId: POST_ACTIVE,
      sharesCount: 3,
      recorded: false,
    });
    assert.equal(rpcCalls, 2);

    // 4. Erro da RPC usa mapDatabaseError e não aciona fallback administrativo
    nextRpcResponse = {
      data: null,
      error: { code: '42501', message: 'permission denied for function register_post_share' },
    };
    const rpcPermErr = await fetch(`${baseUrl}/api/community/posts/${POST_ACTIVE}/share`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-a',
      },
      body: JSON.stringify({ channel: 'link' }),
    });
    assert.equal(rpcPermErr.status, 403);
    assert.equal(rpcCalls, 3);

    // 5. Rate limit da trigger no banco (P0001) é preservado via mapDatabaseError sem fallback
    nextRpcResponse = {
      data: null,
      error: {
        code: 'P0001',
        message: 'Limite temporário de compartilhamentos atingido. Aguarde alguns minutos.',
      },
    };
    const rpcRateLimit = await fetch(`${baseUrl}/api/community/posts/${POST_ACTIVE}/share`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-a',
      },
      body: JSON.stringify({ channel: 'link' }),
    });
    assert.equal(rpcRateLimit.status, 409);
    const rateBody = (await rpcRateLimit.json()) as { code: string; error: string };
    assert.equal(rateBody.code, 'CONFLICT');
    assert.match(rateBody.error, /Limite temporário/);
    assert.equal(rpcCalls, 4);

    // 6. Respostas inválidas da RPC retornam erro de integração controlado (502) sem retentativa ou fallback
    const malformedPayloads: unknown[] = [
      null,
      [],
      [{ shares_count: 1, recorded: true }, { shares_count: 2, recorded: false }],
      [{ shares_count: -1, recorded: true }],
      [{ shares_count: 1.5, recorded: true }],
      [{ shares_count: '3', recorded: true }],
      [{ shares_count: 3, recorded: 'true' }],
      [{ shares_count: 3 }],
      [{ recorded: true }],
    ];
    for (const badPayload of malformedPayloads) {
      assert.throws(() => parseRegisterPostShareRpcResult(badPayload), {
        statusCode: 502,
        code: 'INTERNAL_ERROR',
      });
    }

    nextRpcResponse = { data: [{ shares_count: 'invalido', recorded: true }], error: null };
    const badRpcHttp = await fetch(`${baseUrl}/api/community/posts/${POST_ACTIVE}/share`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-a',
      },
      body: JSON.stringify({ channel: 'link' }),
    });
    assert.equal(badRpcHttp.status, 502);
    assert.equal(rpcCalls, 5);

    // 7. Cliente Supabase do usuário indisponível retorna 503 controlado sem fallback
    userClientAvailable = false;
    const noClientHttp = await fetch(`${baseUrl}/api/community/posts/${POST_ACTIVE}/share`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer token-a',
      },
      body: JSON.stringify({ channel: 'link' }),
    });
    assert.equal(noClientHttp.status, 503);
    const noClientBody = (await noClientHttp.json()) as { code: string };
    assert.equal(noClientBody.code, 'SERVICE_UNAVAILABLE');
    assert.equal(rpcCalls, 5);

    // Garante que nenhuma consulta ou escrita direta em post_shares ocorreu via service_role
    assert.equal(adminPostSharesAccessCount, 0);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  }
});

test('12. Rate limit HTTP da rota de compartilhamento retorna 429 RATE_LIMITED ao exceder janela', async () => {
  await withServer(async (baseUrl) => {
    let lastStatus = 0;
    let lastCode = '';
    for (let i = 0; i < 36; i += 1) {
      const res = await fetch(`${baseUrl}/api/community/posts/${POST_ACTIVE}/share`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer token-b',
        },
        body: JSON.stringify({ channel: 'link' }),
      });
      lastStatus = res.status;
      if (res.status === 429) {
        const body = (await res.json()) as { code: string };
        lastCode = body.code;
        break;
      }
    }
    assert.equal(lastStatus, 429);
    assert.equal(lastCode, 'RATE_LIMITED');
  });
});

