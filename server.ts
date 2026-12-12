import 'dotenv/config';
import express from 'express';
import rateLimit from 'express-rate-limit';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { z } from 'zod';
import {
  fetchAdminModuleRecords,
  fetchRealPlatformOverview,
  getArenaConfigFromServer,
  isClientSupabaseConfigured,
  isServerSupabaseConfigured,
  updateArenaConfigOnServer,
  verifyAdminRequest,
} from './server/supabase.ts';
import { validateArenaVoteEligibility, validateClassicVehicleAge } from './src/lib/domainRules.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = 3000;

app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Muitas requisições em sequência. Aguarde alguns segundos.' },
});

app.use('/api', apiLimiter);

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'BAIXA CULTURA BR',
    supabaseServerConfigured: isServerSupabaseConfigured(),
    supabaseClientConfigured: isClientSupabaseConfigured(),
    timestamp: new Date().toISOString(),
  });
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
    console.error('Erro ao consultar resumo da plataforma:', error);
    res.status(500).json({ error: 'Falha ao consultar resumo da plataforma.' });
  }
});

app.get('/api/admin/overview', async (req, res) => {
  try {
    if (!isServerSupabaseConfigured()) {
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
    console.error('Erro ao carregar BAIXA CONTROL:', error);
    res.status(500).json({ error: 'Falha ao carregar indicadores administrativos.' });
  }
});

const adminRecordsQuerySchema = z.object({
  module: z.string().min(1).max(40).default('auditoria'),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(10),
  search: z.string().max(100).optional(),
});

app.get('/api/admin/records', async (req, res) => {
  try {
    if (!isServerSupabaseConfigured()) {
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

    const authCheck = await verifyAdminRequest(req.headers.authorization);
    if (!authCheck.authorized) {
      res.status(authCheck.httpStatus).json({ error: authCheck.reason ?? 'Acesso negado.' });
      return;
    }

    const parsed = adminRecordsQuerySchema.safeParse(req.query);
    if (!parsed.success) {
      res.status(400).json({ error: 'Parâmetros de consulta inválidos.' });
      return;
    }

    const result = await fetchAdminModuleRecords(parsed.data);
    res.json({ ...result, requiresSetup: false });
  } catch (error) {
    console.error('Erro ao listar registros administrativos:', error);
    res.status(500).json({ error: 'Falha ao consultar registros do módulo administrativo.' });
  }
});

app.get('/api/admin/arena-config', async (req, res) => {
  try {
    if (!isServerSupabaseConfigured()) {
      res.json({ configured: false, requiresSetup: true, antigosMinAgeYears: 20 });
      return;
    }
    const authCheck = await verifyAdminRequest(req.headers.authorization);
    if (!authCheck.authorized) {
      res.status(authCheck.httpStatus).json({ error: authCheck.reason ?? 'Acesso negado.' });
      return;
    }
    const cfg = await getArenaConfigFromServer();
    res.json({ ...cfg, requiresSetup: false });
  } catch (error) {
    console.error('Erro ao ler configuração da BC ARENA:', error);
    res.status(500).json({ error: 'Falha ao consultar configuração da BC ARENA.' });
  }
});

const arenaConfigUpdateSchema = z.object({
  antigosMinAgeYears: z.number().int().min(1).max(100),
});

app.put('/api/admin/arena-config', async (req, res) => {
  try {
    if (!isServerSupabaseConfigured()) {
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
    console.error('Erro ao atualizar configuração da BC ARENA:', error);
    res.status(500).json({ error: 'Falha ao salvar configuração da BC ARENA.' });
  }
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

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build de produção não encontrado. Execute npm run build.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BAIXA CULTURA BR server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Erro fatal ao iniciar servidor:', err);
  process.exit(1);
});
