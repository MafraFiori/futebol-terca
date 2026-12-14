// Seed idempotente (seção 4.0): roda a cada start, no cds.on('served').
//
// Settings: cria a linha ID = 1 se faltar; o banco preenche os `default` de
// cada campo. Se a linha já existe (banco criado antes de um campo ganhar
// padrão), completa os campos com padrão que estão vazios. Como o AdminService
// não deixa gravar vazio em campo com padrão, isso nunca desfaz uma escolha do admin.
import cds from '@sap/cds';
import { ENTITY, defaults } from './settings.js';
import { RULE_TYPES, defaultRule } from './notify.js';
import { DEFAULT_TEMPLATES } from './mail-templates.js';

const { SELECT, INSERT, UPDATE } = cds.ql;
const LOG = cds.log('seed');

export async function seedSettings(db = cds.db) {
  // Data de criação do banco (issue #10; seção 9.5): o Postgres free do Render
  // expira 30 dias depois, e o aviso de renovação (#37) conta a partir daqui.
  const today = new Date().toISOString().slice(0, 10);

  const row = await db.run(SELECT.one.from(ENTITY, 1));
  if (!row) {
    await db.run(INSERT.into(ENTITY).entries({ ID: 1, dbCreatedAt: today }));
    LOG.info('configurações criadas com os padrões; data de criação do banco:', today);
    return;
  }

  const patch = {};
  for (const [name, value] of Object.entries(defaults())) if (row[name] == null) patch[name] = value;
  if (!row.dbCreatedAt) patch.dbCreatedAt = today;
  if (!Object.keys(patch).length) return;

  await db.run(UPDATE(ENTITY, 1).with(patch));
  LOG.info('configurações completadas com o padrão:', Object.keys(patch).join(', '));
}

// Tipo de evento padrão (#14): o cadastro de tipos é a #25. Cria "Jogo de terça"
// só se ainda não houver nenhum tipo de jogo; nunca mexe no que o admin alterou.
export const DEFAULT_MATCH_TYPE = {
  name: 'Jogo de terça',
  category: 'MATCH',
  icon: 'sap-icon://soccer',
  color: '#1B8A3A',
  defaultChargeMode: 'PER_PERSON',
};

export async function seedEventTypes(db = cds.db) {
  const exists = await db.run(SELECT.one.from('futebol.EventTypes').columns('ID').where({ category: 'MATCH' }));
  if (exists) return;
  await db.run(INSERT.into('futebol.EventTypes').entries(DEFAULT_MATCH_TYPE));
  LOG.info('tipo de evento padrão criado:', DEFAULT_MATCH_TYPE.name);
}

// Regras de aviso e modelos de e-mail (#23): uma linha por tipo. Só cria as que
// faltam: o que o admin mudou fica como está.
export async function seedNotifications(db = cds.db) {
  const haveRules = new Set((await db.run(SELECT.from('futebol.NotificationRules').columns('notificationType'))).map((r) => r.notificationType));
  const rules = RULE_TYPES.filter((t) => !haveRules.has(t)).map(defaultRule);
  if (rules.length) await db.run(INSERT.into('futebol.NotificationRules').entries(rules));

  const haveTemplates = new Set((await db.run(SELECT.from('futebol.EmailTemplates').columns('templateType'))).map((r) => r.templateType));
  const templates = Object.entries(DEFAULT_TEMPLATES)
    .filter(([type]) => !haveTemplates.has(type))
    .map(([templateType, t]) => ({ templateType, ...t }));
  if (templates.length) await db.run(INSERT.into('futebol.EmailTemplates').entries(templates));

  if (rules.length || templates.length) LOG.info(`avisos: ${rules.length} regras e ${templates.length} modelos de e-mail criados`);
}
