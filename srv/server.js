// Middlewares do Express antes dos serviços CAP (issue #5; seção 3.2 da especificação):
// helmet, rate limit no AuthService, GET /auth/me e o admin de desenvolvimento.
import cds from '@sap/cds';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import auth from './lib/auth.js';
import { hashPassword } from './lib/password.js';

const { SELECT, INSERT } = cds.ql;
const LOG = cds.log('server');

// Valores padrão do rate limit, por IP. Só contam as tentativas que falharam
// (skipSuccessfulRequests): o grupo inteiro logando do Wi-Fi do campo não se
// bloqueia, e força bruta contra uma conta já esbarra no bloqueio por conta.
export function rateLimitConfig() {
  return { windowMinutes: 15, maxFailures: 20 };
}

// Prefixo inteiro, e não só /login, para o $batch não servir de atalho.
const AUTH_PATHS = ['/odata/v4/auth', '/odata/v2/auth'];

const isLoopback = (ip = '') => ip === '::1' || ip.startsWith('127.') || ip.startsWith('::ffff:127.');

// O adapter V2 repassa cada request para o V4 por HTTP, saindo de localhost com
// esse header. Ela já foi contada na rota V2, então não conta de novo (e não
// mistura todo mundo num contador só, o de 127.0.0.1).
const isAdapterHop = (req) =>
  req.headers['x-cds-odata-version'] === 'v2' && isLoopback(req.socket.remoteAddress);

function securityHeaders() {
  return helmet({
    contentSecurityPolicy: {
      // Em dev só avisa no console, para não quebrar a página de boas-vindas do CAP.
      reportOnly: !cds.env.production,
      directives: {
        // UI5 vem do CDN (seção 3.1). A #8 confere estas regras com os apps de verdade.
        scriptSrc: ["'self'", 'https://ui5.sap.com'],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://ui5.sap.com'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https://ui5.sap.com'],
        fontSrc: ["'self'", 'data:', 'https://ui5.sap.com'],
        connectSrc: ["'self'", 'https://ui5.sap.com'],
        upgradeInsecureRequests: cds.env.production ? [] : null,
      },
    },
  });
}

function authRateLimit() {
  const { windowMinutes, maxFailures } = rateLimitConfig();
  return rateLimit({
    windowMs: windowMinutes * 60_000,
    limit: maxFailures,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: (req) => req.method !== 'POST' || isAdapterHop(req),
    handler: (_req, res, _next, options) =>
      res.status(options.statusCode).json({
        error: { code: '429', message: 'Muitas tentativas. Tente de novo em alguns minutos' },
      }),
  });
}

/** GET /auth/me: quem está logado, para o guard de rotas dos apps (#8). */
async function me(req, res) {
  res.set('Cache-Control', 'no-store');
  if (!req.user) return res.status(401).json({ error: { code: '401', message: 'Unauthorized' } });
  const p = await cds.db.run(
    SELECT.one
      .from('futebol.Players', req.user.id)
      .columns('ID', 'fullName', 'nickname', 'isAdmin', 'mustChangePassword'),
  );
  res.json({
    id: p.ID,
    fullName: p.fullName,
    nickname: p.nickname,
    isAdmin: !!p.isAdmin,
    mustChangePassword: !!p.mustChangePassword,
  });
}

// prependListener, e não cds.on: o plugin do adapter V2 registra o app.use dele
// no bootstrap antes deste arquivo carregar, e ele não passa adiante as
// requests de /odata/v2. Assim estes middlewares rodam primeiro.
cds.prependListener('bootstrap', (app) => {
  if (cds.env.production) app.set('trust proxy', 1); // Render: um proxy na frente, req.ip = IP do cliente
  app.use(securityHeaders());
  app.use(AUTH_PATHS, authRateLimit());
  app.get('/auth/me', auth, (req, res, next) => me(req, res).catch(next));
});

// Admin de desenvolvimento com senha conhecida (issue #5). Só local: precisa de
// DEV_ADMIN_EMAIL e DEV_ADMIN_PASSWORD no .env, e nunca roda em produção nem nos testes.
cds.on('served', async () => {
  const { DEV_ADMIN_EMAIL: email, DEV_ADMIN_PASSWORD: password } = process.env;
  if (!email || !password || cds.env.production || cds.env.profiles.includes('test')) return;

  const exists = await cds.db.run(SELECT.one.from('futebol.Players').columns('ID').where({ email }));
  if (exists) return;
  await cds.db.run(
    INSERT.into('futebol.Players').entries({
      fullName: 'Admin (dev)',
      email,
      cpf: '00000000000',
      birthDate: '1990-01-01',
      status: 'ACTIVE',
      isAdmin: true,
      passwordHash: await hashPassword(password),
    }),
  );
  LOG.info('admin de desenvolvimento criado:', email);
});
