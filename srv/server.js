// Middlewares do Express antes dos serviços CAP (issue #5; seção 3.2 da especificação):
// helmet, rate limit no AuthService, GET /auth/me, os apps UI5 (#8), o QR Code do PIX (#17), o comprovante (#19)
// e o admin de desenvolvimento.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import cds from '@sap/cds';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import auth from './lib/auth.js';
import { hashPassword } from './lib/password.js';
import { qrCodeHandler } from './lib/pix.js';
import { uploadReceipt, downloadReceipt, rawBody } from './lib/receipts.js';
import { uploadAttachment, downloadAttachment } from './lib/cashflow.js';
import { uploadCover, deleteCover, downloadCover } from './lib/event-cover.js';
import { deletePhoto, downloadPhoto, uploadPhoto } from './lib/profile.js';
import { branding, uploadLogo, deleteLogo, downloadLogo } from './lib/branding.js';
import { tickHandler } from './lib/jobs.js';
import { seedGroups, DEV_GROUP } from './lib/seed.js';
import { insertMember } from './lib/accounts.js';
import { enable as enableGroupScope, forGroup } from './lib/group-scope.js';
import { flushOutbox } from './lib/notify.js';
import { watch } from './lib/settings.js';

const { SELECT } = cds.ql;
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
        // "Exportar para Excel" (sap.ui.export, #12) monta a planilha num Web
        // Worker criado a partir de um blob:. Só workers; scripts seguem sem blob:.
        workerSrc: ["'self'", 'blob:'],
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

/**
 * GET /health (issue #10): healthCheckPath do Render e alvo do keep-alive
 * (ping a cada 14 min, seção 3.6). Testa o banco: se ele cair ou expirar
 * (Postgres free, 30 dias), o Render vê o serviço como não saudável.
 */
async function health(_req, res) {
  res.set('Cache-Control', 'no-store');
  try {
    await cds.db.run(SELECT.one.from('futebol.SystemInfo').columns('ID'));
    res.json({ status: 'ok' });
  } catch (err) {
    LOG.error('health: banco indisponível:', err.message);
    res.status(503).json({ status: 'error', db: 'unavailable' });
  }
}

/**
 * GET /auth/me: quem está logado, para o guard de rotas dos apps (#8). Com o
 * multi-grupo (#49), diz também a conta e o grupo atual; conta sem grupo vem
 * com hasGroup = false e sem os dados do membro.
 */
async function me(req, res) {
  res.set('Cache-Control', 'no-store');
  if (!req.user) return res.status(401).json({ error: { code: '401', message: 'Unauthorized' } });
  const { account: accountId, group } = req.user.attr;
  const account = await cds.db.run(
    SELECT.one.from('futebol.Accounts', accountId).columns('ID', 'fullName', 'nickname', 'mustChangePassword'),
  );
  const base = { accountId, mustChangePassword: !!account.mustChangePassword };
  if (!group) {
    return res.json({ ...base, id: null, fullName: account.fullName, nickname: account.nickname, photoUrl: null, isAdmin: false, hasGroup: false, groupId: null, groupName: null });
  }
  const p = await cds.db.run(SELECT.one.from('futebol.Players', req.user.id).columns('ID', 'fullName', 'nickname', 'photoUrl', 'isAdmin', 'group.name as groupName'));
  res.json({
    ...base,
    id: p.ID,
    fullName: p.fullName,
    nickname: p.nickname,
    photoUrl: p.photoUrl,
    isAdmin: !!p.isAdmin,
    hasGroup: true,
    groupId: group,
    groupName: p.groupName,
  });
}

// prependListener, e não cds.on: o plugin do adapter V2 registra o app.use dele
// no bootstrap antes deste arquivo carregar, e ele não passa adiante as
// requests de /odata/v2. Assim estes middlewares rodam primeiro.
cds.prependListener('bootstrap', (app) => {
  if (cds.env.production) app.set('trust proxy', 1); // Render: um proxy na frente, req.ip = IP do cliente
  // Contexto em toda request, também nas rotas do Express fora dos serviços CAP:
  // o filtro de grupo sabe que é uma request (srv/lib/group-scope.js), e o
  // auth.js põe nele o usuário e o grupo.
  app.use((req, res, next) => {
    cds.context = { http: { req, res } };
    next();
  });
  app.use(securityHeaders());
  app.use(AUTH_PATHS, authRateLimit());
  app.use('/odata/v2', dropWildcardLanguage);
  app.use('/odata/v2/auth', rejectSecretsInUrl);
  app.get('/auth/me', auth, (req, res, next) => me(req, res).catch(next));
  app.get('/health', health);
  // QR Code do PIX de uma cobrança (#17): só o dono ou um admin (checado no handler).
  app.get('/pix/qrcode/:chargeId.png', auth, (req, res, next) => qrCodeHandler(req, res).catch(next));
  // Comprovante da cobrança (#19): o dono envia; o dono e os admins veem.
  app.put('/charges/:chargeId/receipt', auth, rawBody(), (req, res, next) => uploadReceipt(req, res).catch(next));
  app.get('/charges/:chargeId/receipt', auth, (req, res, next) => downloadReceipt(req, res).catch(next));
  // Nota ou recibo da despesa do caixa (#21): só admins (checado no handler).
  app.put('/expenses/:expenseId/attachment', auth, rawBody(), (req, res, next) => uploadAttachment(req, res).catch(next));
  app.get('/expenses/:expenseId/attachment', auth, (req, res, next) => downloadAttachment(req, res).catch(next));
  // Capa do evento (#25): admins enviam e tiram; quem está logado vê.
  app.put('/events/:eventId/cover', auth, rawBody(), (req, res, next) => uploadCover(req, res).catch(next));
  app.delete('/events/:eventId/cover', auth, (req, res, next) => deleteCover(req, res).catch(next));
  app.get('/events/:eventId/cover', auth, (req, res, next) => downloadCover(req, res).catch(next));
  // Foto do perfil (#45): cada um muda a sua; quem está logado vê a de todos.
  app.put('/me/photo', auth, rawBody(), (req, res, next) => uploadPhoto(req, res).catch(next));
  app.delete('/me/photo', auth, (req, res, next) => deletePhoto(req, res).catch(next));
  app.get('/players/:playerId/photo', auth, (req, res, next) => downloadPhoto(req, res).catch(next));
  // Jobs (#36): o GitHub Actions chama de hora em hora, com o segredo.
  app.post('/jobs/tick', (req, res, next) => tickHandler(req, res).catch(next));
  // Nome, cor e logo do grupo (#34). Leitura aberta: a tela de login também usa.
  // Com sessão, a marca do grupo; sem, a do app (#50). O auth não barra ninguém aqui.
  app.get('/branding', auth, (req, res, next) => branding(req, res).catch(next));
  app.get('/branding/logo', auth, (req, res, next) => downloadLogo(req, res).catch(next));
  app.put('/branding/logo', auth, rawBody(), (req, res, next) => uploadLogo(req, res).catch(next));
  app.delete('/branding/logo', auth, (req, res, next) => deleteLogo(req, res).catch(next));
  serveApps(app);
});

// "Accept-Language: *" (o padrão do fetch do Node) quebra o $metadata do adapter
// V2 no CAP 10: com "*" o cds.localize devolve todos os idiomas, e o adapter
// tenta enviar isso como texto (500). Sem o cabeçalho, ele usa o idioma padrão.
// Navegadores mandam o idioma de verdade (pt-BR) e não passam por aqui.
function dropWildcardLanguage(req, _res, next) {
  if (req.headers['accept-language']?.trim() === '*') delete req.headers['accept-language'];
  next();
}

// No OData V2, parâmetros de action vão na URL (?password=...), e a URL vai
// para os logs (o adapter registra cada uma; o Render guarda). Os apps mandam
// senha só no corpo, pela action V4 (#9). Isto barra, antes de qualquer log,
// quem tentar pela URL: o erro aparece na hora em vez de vazar em silêncio.
const SECRET_PARAMS = ['password', 'newPassword', 'currentPassword', 'token'];

function rejectSecretsInUrl(req, res, next) {
  if (SECRET_PARAMS.some((name) => name in req.query)) {
    return res.status(400).json({ error: { code: '400', message: 'Envie senha e token no corpo da requisição, não na URL' } });
  }
  next();
}

// Apps UI5 (issue #8; seção 3.1): /player e /admin, mais o código comum em /common.
// O CAP já serviria a pasta app/ inteira, mas em /player/webapp/; aqui os
// endereços ficam curtos e iguais aos dos links dos e-mails (/player/#/convite/...).
// Em produção, se o ui5 build rodou (npm run build:ui no Render), serve o dist/:
// código minificado e Component-preload.js (menos requests no celular). Em dev,
// sempre o webapp/, para nunca servir um dist/ esquecido e desatualizado.
const appDir = (app) => {
  const dist = `app/${app}/dist`;
  return cds.env.production && existsSync(join(cds.root, dist)) ? dist : `app/${app}/webapp`;
};
const APPS = { '/player': appDir('player'), '/admin': appDir('admin'), '/common': 'app/common' };

function staticHeaders(res, path) {
  // HTML sempre revalidado: depois de um deploy, ninguém fica preso na versão antiga.
  if (path.endsWith('.html')) res.set('Cache-Control', 'no-cache');
  // Os textos (i18n) estão em UTF-8; sem o charset, acento pode virar lixo.
  if (path.endsWith('.properties')) res.set('Content-Type', 'text/plain; charset=utf-8');
}

function serveApps(app) {
  for (const [path, dir] of Object.entries(APPS)) {
    app.use(path, express.static(join(cds.root, dir), { setHeaders: staticHeaders }));
  }
  // Política de privacidade pública, sem login: link do aceite da LGPD e da tela
  // de consentimento do Google (#7). Endereço curto, igual em dev e produção.
  app.get('/privacidade', (_req, res) => {
    res.set('Cache-Control', 'no-cache');
    res.sendFile(join(cds.root, 'app/common/privacidade.html'));
  });
  // Em produção a raiz abre o app do jogador. Em dev fica a página do CAP, que lista os serviços.
  if (cds.env.production) app.get('/', (_req, res) => res.redirect('/player/'));
}

// Filtro por grupo no banco (multi-grupo, #48; seção 11.3), seed de cada grupo
// (issue #11; seção 4.0) e cache do Settings limpo a cada gravação. Roda em todo
// ambiente: dev e testes também precisam de um grupo com as configurações.
cds.on('served', async () => {
  enableGroupScope(cds.db);
  watch(cds.db);
  await seedGroups(cds.db);
});

// Fila de e-mails dos avisos (#23): além do envio ao fim de cada ação, uma
// passada a cada 5 min pega o que esperou o horário silencioso ou falhou.
// unref(): o timer não segura o processo (testes, desligamento). Nos testes
// não roda: eles chamam flushOutbox() quando precisam.
cds.on('served', () => {
  if (cds.env.profiles.includes('test')) return;
  const tick = () => flushOutbox().catch((err) => cds.log('notify').error('Falha na fila de e-mails:', err.message));
  setInterval(tick, 5 * 60_000).unref();
  tick();
});

// Admin de desenvolvimento com senha conhecida (issue #5). Só local: precisa de
// DEV_ADMIN_EMAIL e DEV_ADMIN_PASSWORD no .env, e nunca roda em produção nem nos testes.
cds.on('served', async () => {
  const { DEV_ADMIN_EMAIL: email, DEV_ADMIN_PASSWORD: password } = process.env;
  if (!email || !password || cds.env.production || cds.env.profiles.includes('test')) return;

  await forGroup(DEV_GROUP, async () => {
  const exists = await cds.db.run(SELECT.one.from('futebol.Players').columns('ID').where({ email }));
  if (exists) return;
  await insertMember({
    fullName: 'Admin (dev)',
    email,
    cpf: '00000000000',
    birthDate: '1990-01-01',
    status: 'ACTIVE',
    isAdmin: true,
    passwordHash: await hashPassword(password),
  });
  LOG.info('admin de desenvolvimento criado:', email);
  });
});
