// Avisos aos jogadores (issue #23; seção 3.4).
//
// Todo aviso passa por notify(): a regra do tipo (NotificationRules) diz se ele
// vai para o sino do app (Notifications), por e-mail, ou para os dois. O e-mail
// não sai na hora: entra na fila (EmailOutbox), que é enviada depois que a
// transação da ação termina. Assim:
//   - a ação não fica esperando o provedor de e-mail (um jogo novo = 1 e-mail
//     por jogador), e uma falha no envio não desfaz a ação;
//   - se a ação falhar, a fila é desfeita junto e ninguém recebe aviso falso;
//   - dentro do horário silencioso (Settings.quietHours*), o e-mail espera o fim
//     dele (sendAfter); o aviso no app aparece na hora;
//   - se o provedor recusar, tenta de novo mais tarde (até MAX_ATTEMPTS vezes).
// Quem esvazia a fila: o fim de cada ação que avisou, um timer a cada 5 min
// (server.js) e, quando existir, o job de hora em hora (#36).
import cds from '@sap/cds';
import * as settings from './settings.js';
import { send } from './mailer.js';
import { render, loadTemplate, DEFAULT_TEMPLATES } from './mail-templates.js';
import { appBaseUrl } from './tokens.js';
import { localDate, addDays, zonedToUtc } from './time.js';

const { SELECT, INSERT, UPDATE, DELETE } = cds.ql;
const LOG = cds.log('notify');

const RULES = 'futebol.NotificationRules';
const OUTBOX = 'futebol.EmailOutbox';

export const MAX_ATTEMPTS = 5;
const RETRY_MINUTES = 15; // 15, 30, 45... minutos depois de cada falha
const KEEP_SENT_DAYS = 30;

// Convite e senha são sempre por e-mail e na hora (o link tem prazo): não entram na matriz.
const ALWAYS_EMAIL = ['INVITATION', 'PASSWORD_RESET'];
/** Tipos da matriz tipo x canal, na ordem da tela. */
export const RULE_TYPES = Object.keys(DEFAULT_TEMPLATES).filter((t) => !ALWAYS_EMAIL.includes(t));
/** Padrão da seção 7.0: tudo no app; e-mail para novo jogo, cobrança e aprovação (ou rejeição). */
export const EMAIL_BY_DEFAULT = ['NEW_EVENT', 'CHARGE', 'PAYMENT_APPROVED', 'PAYMENT_REJECTED', 'CONFIRMATION_REMINDER', 'PAYMENT_REMINDER', 'DB_EXPIRING'];

export function defaultRule(type) {
  return { notificationType: type, inApp: true, email: EMAIL_BY_DEFAULT.includes(type) };
}

async function ruleFor(type) {
  const row = await SELECT.one.from(RULES).columns('inApp', 'email').where({ notificationType: type });
  return row ?? defaultRule(type);
}

/** Link interno do app ("#/agenda/1", "/admin/#/...") como endereço completo, para o e-mail. */
export function absoluteLink(link) {
  if (!link) return null;
  if (/^https?:\/\//.test(link)) return link;
  if (link.startsWith('#')) return `${appBaseUrl()}/player/${link}`;
  return `${appBaseUrl()}${link.startsWith('/') ? '' : '/'}${link}`;
}

const hms = (time) => {
  const [h = '00', m = '00', s = '00'] = String(time).split(':');
  return [h, m, s].map((part) => part.padStart(2, '0')).join(':');
};

const clockAt = (instant, timeZone) =>
  new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(
    instant,
  );

/**
 * Fim do horário silencioso, se `now` estiver dentro dele; senão null.
 * O intervalo pode virar a meia-noite (23:00 → 07:00). Início igual ao fim = sem horário silencioso.
 * @returns {Date|null}
 */
export function quietUntil(now, start, end, timeZone) {
  if (!start || !end) return null;
  const [from, to] = [hms(start), hms(end)];
  if (from === to) return null;
  const clock = clockAt(now, timeZone);
  const quiet = from < to ? clock >= from && clock < to : clock >= from || clock < to;
  if (!quiet) return null;
  const today = localDate(now, timeZone);
  // Antes da meia-noite (23:30), o fim é amanhã; depois dela (01:00), é hoje.
  return zonedToUtc(clock >= to ? addDays(today, 1) : today, to, timeZone);
}

/**
 * Avisa jogadores conforme a regra do tipo.
 * @param players ID ou lista de IDs (repetidos e vazios são ignorados)
 * @param type um dos NotificationTypes (NEW_EVENT, CHARGE...)
 * @param message.title / message.text aviso no app (o e-mail usa o modelo do tipo)
 * @param message.link rota do app ("#/agenda/<id>"); vira o botão do e-mail
 * @param message.vars variáveis do modelo de e-mail ({ titulo, data, valor... }); nome e grupo vêm sozinhos
 * @returns {Promise<{ inApp: number, emails: number }>}
 */
export async function notify(players, type, { title, text, link, vars = {} }) {
  const ids = [...new Set([players].flat().filter(Boolean))];
  if (!ids.length) return { inApp: 0, emails: 0 };
  const rule = await ruleFor(type);

  if (rule.inApp) {
    await INSERT.into('futebol.Notifications').entries(
      ids.map((id) => ({
        player_ID: id,
        type,
        title: String(title ?? '').slice(0, 80),
        text: String(text ?? '').slice(0, 300),
        link: link ?? null,
      })),
    );
  }
  const emails = rule.email ? await enqueue(ids, type, link, vars, rule) : 0;
  return { inApp: rule.inApp ? ids.length : 0, emails };
}

async function enqueue(ids, type, link, vars, rule) {
  // Só quem está ativo recebe e-mail de aviso (convidado ainda não entrou; inativo saiu do grupo).
  const players = await SELECT.from('futebol.Players')
    .columns('email', 'fullName', 'nickname')
    .where({ ID: { in: ids }, status: 'ACTIVE' });
  const recipients = players.filter((p) => p.email);
  if (!recipients.length) return 0;

  const s = await settings.getAll();
  const template = await loadTemplate(type);
  const now = new Date();
  const sendAfter = (quietUntil(now, s.quietHoursStart, s.quietHoursEnd, s.timeZone) ?? now).toISOString();
  const footer = rule.inApp ? 'Este aviso também está no app, em Notificações.' : undefined;
  const common = { ...vars, link: absoluteLink(link) };
  if (s.groupName) common.grupo = s.groupName;

  await INSERT.into(OUTBOX).entries(
    recipients.map((p) => {
      const { subject, html } = render(template, { ...common, nome: p.nickname || p.fullName }, { footer });
      return { notificationType: type, recipient: p.email, subject, html, sendAfter };
    }),
  );
  flushAfterCommit();
  return recipients.length;
}

// Um envio por ação, mesmo que ela avise várias vezes (ex.: mensalidades do mês).
const scheduled = new WeakSet();

function flushAfterCommit() {
  const ctx = cds.context;
  const run = () =>
    setImmediate(() => flushOutbox().catch((err) => LOG.error('Falha ao enviar a fila de e-mails:', err.message)));
  if (!ctx?.on) return run();
  const root = ctx.context ?? ctx;
  if (scheduled.has(root)) return;
  scheduled.add(root);
  ctx.on('succeeded', run);
}

// Uma passada por vez neste processo: quem chama durante uma passada espera ela
// e roda a sua em seguida (pega o que entrou na fila enquanto isso).
let queue = Promise.resolve();

/**
 * Envia os e-mails da fila que já podem sair. Cada linha é gravada na sua
 * própria transação: uma falha no meio não reenvia os que já saíram.
 * @returns {Promise<{ sent: number, failed: number }>}
 */
export function flushOutbox(options) {
  const next = queue.then(() => sendDue(options));
  queue = next.catch(() => {});
  return next;
}

async function sendDue({ limit = 50 } = {}) {
  const now = new Date();
  const due = await cds.tx((tx) =>
    tx.run(
      SELECT.from(OUTBOX)
        .columns('ID', 'recipient', 'subject', 'html', 'attempts')
        .where({ sentAt: null, attempts: { '<': MAX_ATTEMPTS }, sendAfter: { '<=': now.toISOString() } })
        .orderBy('sendAfter')
        .limit(limit),
    ),
  );

  let sent = 0;
  let failed = 0;
  for (const row of due) {
    try {
      await send({ to: row.recipient, subject: row.subject, html: row.html });
      await cds.tx((tx) => tx.run(UPDATE(OUTBOX, row.ID).set({ sentAt: new Date().toISOString(), lastError: null })));
      sent++;
    } catch (err) {
      failed++;
      const attempts = (row.attempts ?? 0) + 1;
      const retryAt = new Date(Date.now() + attempts * RETRY_MINUTES * 60_000).toISOString();
      await cds.tx((tx) =>
        tx.run(UPDATE(OUTBOX, row.ID).set({ attempts, sendAfter: retryAt, lastError: String(err.message).slice(0, 300) })),
      );
      const last = attempts >= MAX_ATTEMPTS ? ' (desistiu: última tentativa)' : '';
      LOG.error(`E-mail não enviado (tentativa ${attempts})${last}: ${row.subject}:`, err.message);
    }
  }

  // Limpeza: os enviados ficam um mês (para conferir um "não recebi") e saem.
  const old = new Date(now.getTime() - KEEP_SENT_DAYS * 24 * 3600_000).toISOString();
  await cds.tx((tx) => tx.run(DELETE.from(OUTBOX).where({ sentAt: { '<': old } })));
  return { sent, failed };
}
