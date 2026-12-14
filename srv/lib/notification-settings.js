// Central de Configurações → Notificações (issue #23; seção 7.0): a matriz
// tipo de aviso x canal (NotificationRules) e os modelos de e-mail (EmailTemplates).
// As linhas vêm do seed (uma por tipo): aqui só se edita, com auditoria.
import cds from '@sap/cds';
import { audit } from './audit.js';
import * as settings from './settings.js';
import { send } from './mailer.js';
import { appBaseUrl } from './tokens.js';
import { DEFAULT_TEMPLATES, SAMPLE_VARS, TEMPLATES, VARIABLES, render, unknownVariables } from './mail-templates.js';

const { SELECT, UPDATE } = cds.ql;
const LOG = cds.log('admin');

const TEXT_FIELDS = ['subject', 'body', 'buttonText'];

function keyOf(req, name) {
  const key = req.params.at(-1);
  return typeof key === 'object' ? key[name] : key;
}

export function register(srv) {
  const { NotificationRules, EmailTemplates } = srv.entities;

  for (const entity of [NotificationRules, EmailTemplates]) {
    srv.before('CREATE', entity, (req) => req.reject(405, 'Os tipos de aviso são fixos: só dá para editar'));
    srv.before('DELETE', entity, (req) => req.reject(405, 'Os tipos de aviso são fixos: só dá para editar'));
  }

  srv.after('UPDATE', NotificationRules, async (_result, req) => {
    const type = keyOf(req, 'notificationType');
    const row = await SELECT.one.from('futebol.NotificationRules').columns('inApp', 'email').where({ notificationType: type });
    await audit('UPDATE_NOTIFICATION_RULE', 'NotificationRules', type, row ?? {});
  });

  srv.before('UPDATE', EmailTemplates, checkTemplate);
  srv.after('UPDATE', EmailTemplates, async (_result, req) => {
    await audit('UPDATE_EMAIL_TEMPLATE', 'EmailTemplates', keyOf(req, 'templateType'), {
      fields: TEXT_FIELDS.filter((f) => f in req.data),
    });
  });

  srv.on('sendTest', EmailTemplates, sendTest);
  srv.on('restoreDefault', EmailTemplates, async (req) => {
    const type = keyOf(req, 'templateType');
    const template = DEFAULT_TEMPLATES[type];
    if (!template) return req.reject(404, 'Modelo não encontrado');
    await UPDATE(TEMPLATES).set(template).where({ templateType: type });
    await audit('RESTORE_EMAIL_TEMPLATE', 'EmailTemplates', type);
    return 'Modelo padrão restaurado';
  });
}

/** Assunto e texto não ficam vazios, e só valem as variáveis conhecidas. */
function checkTemplate(req) {
  for (const field of TEXT_FIELDS) {
    if (!(field in req.data)) continue;
    const value = req.data[field] == null ? '' : String(req.data[field]);
    if (field !== 'buttonText' && !value.trim()) {
      return req.reject(400, field === 'subject' ? 'Informe o assunto' : 'Informe o texto do e-mail', field);
    }
    if (field === 'subject' && /[\r\n]/.test(value)) return req.reject(400, 'O assunto deve ter uma linha só', field);
    const unknown = unknownVariables(value);
    if (unknown.length) {
      const names = unknown.map((n) => `{{${n}}}`).join(', ');
      const allowed = Object.keys(VARIABLES).map((n) => `{{${n}}}`).join(', ');
      return req.reject(400, `Variável desconhecida: ${names}. Use ${allowed}`, field);
    }
  }
}

/** Modelo salvo, com dados de exemplo, para o e-mail do admin que pediu. */
async function sendTest(req) {
  const type = keyOf(req, 'templateType');
  const template = await SELECT.one.from(TEMPLATES).columns('subject', 'body', 'buttonText').where({ templateType: type });
  if (!template) return req.reject(404, 'Modelo não encontrado');
  const admin = await SELECT.one.from('futebol.Players').columns('email', 'fullName', 'nickname').where({ ID: req.user.id });
  if (!admin?.email) return req.reject(400, 'Seu cadastro não tem e-mail');

  const groupName = await settings.get('groupName');
  const vars = { ...SAMPLE_VARS, nome: admin.nickname || admin.fullName, link: `${appBaseUrl()}/player/` };
  if (groupName) vars.grupo = groupName;
  const { subject, html } = render(template, vars, { footer: 'E-mail de teste, com dados de exemplo.' });
  let result;
  try {
    result = await send({ to: admin.email, subject: `[Teste] ${subject}`, html });
  } catch (err) {
    LOG.error('Falha ao enviar o e-mail de teste:', err.message);
    return req.reject(502, 'Não foi possível enviar o e-mail de teste. Confira a configuração do e-mail');
  }
  return result.provider === 'console'
    ? 'E-mail de teste gerado, mas o envio está desligado (MAIL_PROVIDER=console): ele só aparece no log do servidor'
    : `E-mail de teste enviado para ${admin.email}`;
}
