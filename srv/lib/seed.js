// Seed idempotente (seção 4.0): roda a cada start, no cds.on('served').
//
// Multi-grupo (#48; seção 11.2): cada grupo nasce com createGroup(), que grava
// o grupo, a linha de Settings, os tipos de evento padrão e as regras e modelos
// de aviso. A cada start, seedGroups() completa o que faltar em cada grupo
// (campo novo com padrão, tipo de aviso novo), sem desfazer escolha do admin.
//
// Settings: cria a linha ID = 1 do grupo se faltar; o banco preenche os
// `default` de cada campo. Se a linha já existe (banco criado antes de um campo
// ganhar padrão), completa os campos com padrão que estão vazios. Como o
// AdminService não deixa gravar vazio em campo com padrão, isso nunca desfaz
// uma escolha do admin.
import cds from '@sap/cds';
import { ENTITY, defaults } from './settings.js';
import { allGroups, forGroup, TEST_GROUP } from './group-scope.js';
import { RULE_TYPES, defaultRule } from './notify.js';
import { DEFAULT_TEMPLATES } from './mail-templates.js';

const { SELECT, INSERT, UPDATE } = cds.ql;
const LOG = cds.log('seed');

/**
 * Data de criação do banco (issue #10; seção 9.5): o Postgres free do Render
 * expira 30 dias depois, e o aviso de renovação (#37) conta a partir daqui.
 */
export async function seedSystemInfo(db = cds.db) {
  const today = new Date().toISOString().slice(0, 10);
  const row = await db.run(SELECT.one.from('futebol.SystemInfo', 1));
  if (!row) {
    await db.run(INSERT.into('futebol.SystemInfo').entries({ ID: 1, dbCreatedAt: today }));
    LOG.info('data de criação do banco:', today);
  } else if (!row.dbCreatedAt) {
    await db.run(UPDATE('futebol.SystemInfo', 1).with({ dbCreatedAt: today }));
  }
}

/** Linha de Settings do grupo atual: cria com os padrões ou completa os vazios. */
export async function seedSettings(db = cds.db, extra = {}) {
  const row = await db.run(SELECT.one.from(ENTITY));
  if (!row) {
    await db.run(INSERT.into(ENTITY).entries({ ID: 1, ...extra }));
    LOG.info('configurações do grupo criadas com os padrões');
    return;
  }

  const patch = {};
  for (const [name, value] of Object.entries(defaults())) if (row[name] == null) patch[name] = value;
  if (!Object.keys(patch).length) return;

  await db.run(UPDATE(ENTITY).with(patch));
  LOG.info('configurações completadas com o padrão:', Object.keys(patch).join(', '));
}

// Tipos de evento padrão (#14 e #25; seção 7.0.1). O jogo de terça só se não
// houver nenhum tipo de jogo; churrasco e confraternização só se não houver
// nenhum tipo social. Nunca mexe no que o admin alterou ou criou.
export const DEFAULT_MATCH_TYPE = {
  name: 'Jogo de terça',
  category: 'MATCH',
  icon: 'sap-icon://soccer',
  color: '#1B8A3A',
  defaultChargeMode: 'PER_PERSON',
};

export const DEFAULT_SOCIAL_TYPES = [
  {
    name: 'Churrasco',
    category: 'SOCIAL',
    icon: 'sap-icon://meal',
    color: '#C0399F',
    defaultChargeMode: 'PER_PERSON',
    allowGuests: true,
    defaultMaxGuests: 3,
    defaultPrices: [
      { description: 'Jogador do grupo', amount: 50, forGuest: false, sortOrder: 1 },
      { description: 'Convidado', amount: 60, forGuest: true, sortOrder: 2 },
      { description: 'Criança até 12 anos', amount: 25, forGuest: true, sortOrder: 3 },
      { description: 'Criança até 5 anos', amount: 0, forGuest: true, sortOrder: 4 },
    ],
  },
  {
    name: 'Confraternização de fim de ano',
    category: 'SOCIAL',
    icon: 'sap-icon://family-care',
    color: '#E76500',
    defaultChargeMode: 'PER_PERSON', // pode virar rateio no evento
    allowGuests: true,
    defaultMaxGuests: 4,
    confirmationDeadlineHours: 72,
    defaultPrices: [
      { description: 'Jogador do grupo', amount: 80, forGuest: false, sortOrder: 1 },
      { description: 'Convidado', amount: 80, forGuest: true, sortOrder: 2 },
      { description: 'Criança até 12 anos', amount: 40, forGuest: true, sortOrder: 3 },
      { description: 'Criança até 5 anos', amount: 0, forGuest: true, sortOrder: 4 },
    ],
  },
];

export async function seedEventTypes(db = cds.db) {
  const match = await db.run(SELECT.one.from('futebol.EventTypes').columns('ID').where({ category: 'MATCH' }));
  if (!match) {
    await db.run(INSERT.into('futebol.EventTypes').entries({ ...DEFAULT_MATCH_TYPE })); // cópia: o insert grava o grupo no objeto
    LOG.info('tipo de evento padrão criado:', DEFAULT_MATCH_TYPE.name);
  }
  const social = await db.run(SELECT.one.from('futebol.EventTypes').columns('ID').where({ category: 'SOCIAL' }));
  if (!social) {
    for (const { defaultPrices, ...type } of DEFAULT_SOCIAL_TYPES) {
      const ID = cds.utils.uuid();
      await db.run(INSERT.into('futebol.EventTypes').entries({ ID, ...type }));
      await db.run(INSERT.into('futebol.EventTypePrices').entries(defaultPrices.map((p) => ({ ...p, eventType_ID: ID }))));
    }
    LOG.info('tipos de evento sociais criados:', DEFAULT_SOCIAL_TYPES.map((t) => t.name).join(', '));
  }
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

/** Tudo o que um grupo precisa para funcionar, no grupo atual. */
async function seedGroupData(db, settings = {}) {
  await seedSettings(db, settings);
  await seedEventTypes(db);
  await seedNotifications(db);
}

/**
 * Cria um grupo pronto para uso (#48 e #50): o grupo, as configurações (com o
 * nome e o que vier em `settings`), os tipos de evento padrão e os avisos.
 * Quem cria vira admin no fluxo de criar grupo (#50), não aqui.
 * @returns o ID do grupo
 */
export async function createGroup({ ID = cds.utils.uuid(), name, owner_ID = null, settings = {} }, db = cds.db) {
  await db.run(INSERT.into('futebol.Groups').entries({ ID, name, owner_ID, status: 'ACTIVE' }));
  await forGroup(ID, () => seedGroupData(db, { groupName: name, ...settings }));
  LOG.info('grupo criado:', name);
  return ID;
}

/**
 * A cada start: a data do banco e, em cada grupo ativo, o que faltar. Nos
 * testes e em dev, garante um grupo para trabalhar (o de teste tem ID fixo,
 * TEST_GROUP, que é o grupo de quem roda código fora de request nos testes).
 */
export async function seedGroups(db = cds.db) {
  await seedSystemInfo(db);
  const groups = await allGroups(() => db.run(SELECT.from('futebol.Groups').columns('ID').where({ status: 'ACTIVE' })));
  for (const { ID } of groups) await forGroup(ID, () => seedGroupData(db));
  if (cds.env.production) return;
  const test = cds.env.profiles.includes('test');
  const ID = test ? TEST_GROUP : DEV_GROUP;
  if (!groups.some((g) => g.ID === ID)) await createGroup({ ID, name: 'Futebol de Terça' }, db);
}

// Grupo de desenvolvimento (admin de dev, srv/server.js).
export const DEV_GROUP = '00000000-0000-4000-8000-0000000000d1';
