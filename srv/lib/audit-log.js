// Tela de Auditoria (issue #44; seção 7): traduz cada registro do AuditLog para
// quem não conhece o banco. recordName = em que registro foi (jogador, evento...);
// detailsText = o que mudou, uma informação por linha ("Motivo: chuva").
import cds from '@sap/cds';
import * as settings from './settings.js';
import { allValues } from './fixed-values.js';
import { settingsTexts } from './settings-screen.js';
import { formatInstant } from './time.js';

const { SELECT } = cds.ql;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}:\d{2}$/;
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const MAX_VALUE = 300;

// Chave gravada em details → rótulo na tela.
const LABELS = {
  a: 'Jogador', absences: 'Faltas', active: 'Ativo', after: 'Depois', amount: 'Valor', arrived: 'Chegou',
  assistant: 'Assistência', attendance: 'Presença', b: 'Trocado com', balancePct: 'Equilíbrio (%)', before: 'Antes',
  buttonText: 'Texto do botão', by: 'Removido por', bytes: 'Tamanho (bytes)', category: 'Categoria', charges: 'Cobranças geradas',
  chargesCancelled: 'Cobranças canceladas', chargeType: 'Tipo', created: 'Criadas', defaultChargeMode: 'Cobrança padrão',
  description: 'Descrição', drawNumber: 'Sorteio nº', dueDate: 'Vencimento', email: 'E-mail', event: 'Evento', event_ID: 'Evento',
  eventDate: 'Data', eventType: 'Tipo de evento', expenseDate: 'Data', expiresAt: 'Válido até', fields: 'Campos alterados',
  from: 'De', game: 'Jogo', host: 'Convidado de', inApp: 'No app', included: 'Incluído na lista', body: 'Texto',
  invited: 'Convidados', isAdmin: 'Administrador', keyType: 'Tipo de chave', mode: 'Modo do sorteio', name: 'Nome',
  notified: 'Avisados', openUntil: 'Aberta até', organizer: 'Organizador', ownGoal: 'Gol contra', payers: 'Pagantes',
  player_ID: 'Jogador', position: 'Posição', price: 'Faixa de preço', reason: 'Motivo', referenceMonth: 'Mês', scorer: 'Gol de', skipped: 'Já existiam',
  splitAmount: 'Valor por pessoa', status: 'Situação', subject: 'Assunto', submitted: 'Votaram', suspendedUntil: 'Suspenso até',
  suspensionLifted: 'Suspensão retirada', team: 'Time', to: 'Para', totalCost: 'Custo total', type: 'Tipo do arquivo',
  voters: 'Podiam votar',
};

const MONEY = new Set(['amount', 'splitAmount', 'totalCost']);

// Códigos: em que lista de valores fixos procurar, conforme a entidade do registro.
const LISTS = {
  status: ['AttendanceStatus', 'PlayerStatus', 'GoalStatus'],
  from: ['ChargeStatus'],
  to: ['ChargeStatus'],
  mode: ['DrawModes'],
  position: ['Positions'],
  chargeType: ['ChargeTypes'],
  keyType: ['PixKeyTypes'],
  defaultChargeMode: ['ChargeModes'],
  chargeMode: ['ChargeModes'],
  paymentTiming: ['PaymentTimings'],
  playerType: ['PlayerTypes'],
  fieldRole: ['FieldRoles'],
  category: ['EventCategories', 'ExpenseCategories'],
};
const STATUS_LIST = { Players: ['PlayerStatus'], Goals: ['GoalStatus'], Attendances: ['AttendanceStatus'] };
const AUDIENCE = { ALL: 'Todos', MONTHLY: 'Só mensalistas', SELECTED: 'Escolhidos' };
const REMOVED_BY = { HOST: 'Quem convidou', ADMIN: 'Administrador' };

// Nome da entidade quando o registro não existe mais (ou nunca teve nome).
const RECORDS = {
  Players: 'Jogador', Events: 'Evento', Charges: 'Cobrança', Expenses: 'Despesa', PixKeys: 'Chave PIX', EventTypes: 'Tipo de evento',
  Attendances: 'Presença', Goals: 'Gol', Settings: 'Configurações', NotificationRules: 'Aviso', EmailTemplates: 'Modelo de e-mail',
};

const brDate = (date) => String(date).slice(0, 10).split('-').reverse().join('/');
const brMonth = (month) => month.split('-').reverse().join('/');

/** Nome de cada ID citado nos registros da página, com uma consulta por entidade. */
async function namesOf(ids) {
  const names = new Map();
  if (!ids.length) return names;
  const read = async (entity, columns, text) => {
    const left = ids.filter((id) => !names.has(id));
    if (!left.length) return;
    for (const r of await SELECT.from(`futebol.${entity}`).columns('ID', ...columns).where({ ID: { in: left } })) names.set(r.ID, text(r));
  };
  const ref = (path, as) => ({ ref: path.split('.'), as });
  const eventText = (r) => `${r.title} ${brDate(r.eventDate)}`;
  await read('Players', ['fullName'], (r) => r.fullName);
  await read('Events', ['title', 'eventDate'], eventText);
  await read('EventTypes', ['name'], (r) => r.name);
  await read('PixKeys', ['description'], (r) => r.description);
  await read('Expenses', ['description'], (r) => r.description);
  await read('Charges', ['description', ref('player.fullName', 'player')], (r) => [r.player, r.description].filter(Boolean).join(' · '));
  await read(
    'Attendances',
    [ref('player.fullName', 'player'), ref('guest.name', 'guest'), ref('event.title', 'title'), ref('event.eventDate', 'eventDate')],
    (r) => `${r.player ?? r.guest ?? 'Convidado'} · ${eventText(r)}`,
  );
  await read('Goals', [ref('event.title', 'title'), ref('event.eventDate', 'eventDate')], eventText);
  return names;
}

/** details gravado como JSON; texto estranho não derruba a tela. */
function parse(text) {
  try {
    return JSON.parse(text ?? 'null') ?? {};
  } catch {
    return { description: String(text) };
  }
}

function collectIds(value, into) {
  if (typeof value === 'string' && UUID.test(value)) into.add(value);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) collectIds(v, into);
}

function describer(names, { title, format }, timeZone) {
  const texts = new Map(allValues().map((v) => [`${v.list}|${v.code}`, v.text]));
  // Sem rótulo próprio: o título do campo no modelo (ex.: Players.phone → Telefone).
  const titleOf = (key, entityName) => {
    const elements = cds.model.definitions[`futebol.${entityName}`]?.elements;
    return elements?.[key.replace(/_ID$/, '')]?.['@title'];
  };
  const label = (key, entityName) => LABELS[key] || titleOf(key, entityName) || key;

  const valueOf = (key, value, entityName) => {
    if (value == null || value === '') return '—';
    if (typeof value === 'boolean') return value ? 'Sim' : 'Não';
    if (Array.isArray(value)) return value.map((v) => (key === 'fields' ? label(v, entityName) : valueOf(key, v, entityName))).join(', ') || '—';
    if (MONEY.has(key)) return Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    if (key === 'by') return REMOVED_BY[value] ?? value;
    if (key === 'referenceMonth') return brMonth(value);
    if (typeof value === 'number') return value.toLocaleString('pt-BR');
    const text = String(value);
    if (UUID.test(text)) return names.get(text) ?? '(registro excluído)';
    if (key === 'audience') return AUDIENCE[text] ?? text;
    if (TIME.test(text)) return text.slice(0, 5);
    if (DATE.test(text)) return brDate(text);
    if (INSTANT.test(text)) return formatInstant(new Date(text), timeZone);
    for (const list of (key === 'status' && STATUS_LIST[entityName]) || LISTS[key] || []) {
      if (texts.has(`${list}|${text}`)) return texts.get(`${list}|${text}`);
    }
    return text.length > MAX_VALUE ? `${text.slice(0, MAX_VALUE - 3)}...` : text;
  };

  const lines = (details, entityName, prefix = '') =>
    Object.entries(details).flatMap(([key, value]) => {
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const isChange = 'old' in value && 'new' in value;
        return isChange
          ? [`${prefix}${label(key, entityName)}: ${valueOf(key, value.old, entityName)} → ${valueOf(key, value.new, entityName)}`]
          : lines(value, entityName, `${prefix}${label(key, entityName)} · `);
      }
      return [`${prefix}${label(key, entityName)}: ${valueOf(key, value, entityName)}`];
    });

  return {
    // UPDATE_SETTINGS é uma lista de campos: [{ field, old, new }].
    details: (details, entityName) =>
      (Array.isArray(details)
        ? details.map((c) => `${title(c.field)}: ${format(c.field, c.old)} → ${format(c.field, c.new)}`)
        : lines(details, entityName)
      ).join('\n'),
    record: (entityName, key, details) => {
      const name = names.get(key) ?? texts.get(`NotificationTypes|${key}`);
      if (name) return name;
      if (entityName === 'Charges' && /^\d{4}-\d{2}$/.test(key ?? '')) return `Mensalidades de ${brMonth(key)}`;
      const kind = RECORDS[entityName] ?? entityName ?? '—';
      // Excluído: o nome que ficou gravado (numa edição, { old, new }).
      const saved = details.title ?? details.fullName ?? details.name ?? details.description;
      const was = saved && typeof saved === 'object' ? (saved.new ?? saved.old) : saved;
      return was ? `${kind}: ${was}` : kind;
    },
  };
}

const VIRTUAL = ['recordName', 'detailsText'];

const wanted = (req) => {
  const { columns } = req.query.SELECT;
  return VIRTUAL.filter((name) => !columns || columns.some((c) => c === '*' || c.ref?.at(-1) === name));
};

async function describe(srv, result, req) {
  const rows = [result].flat().filter((r) => r?.ID);
  const fields = wanted(req);
  if (!rows.length || !fields.length) return;
  // Lê de novo pelo ID: o $select da tela não traz tudo, e details não sai do servidor cru.
  const logs = await SELECT.from('futebol.AuditLog').columns('ID', 'entityName', 'entityKey', 'details').where({ ID: { in: rows.map((r) => r.ID) } });
  const byId = new Map(logs.map((l) => [l.ID, { ...l, details: parse(l.details) }]));
  const ids = new Set();
  for (const l of byId.values()) collectIds([l.entityKey, l.details], ids);
  const { timeZone } = await settings.getAll();
  const text = describer(await namesOf([...ids]), await settingsTexts(srv), timeZone);
  for (const row of rows) {
    const log = byId.get(row.ID);
    if (!log) continue;
    if (fields.includes('recordName')) row.recordName = text.record(log.entityName, log.entityKey, log.details).slice(0, 200);
    if (fields.includes('detailsText')) row.detailsText = text.details(log.details, log.entityName);
  }
}

export function register(srv) {
  const { AuditEntries } = srv.entities;
  srv.before('READ', AuditEntries, (req) => {
    const { columns } = req.query.SELECT;
    if (columns && wanted(req).length && !columns.some((c) => c === '*' || c.ref?.at(-1) === 'ID')) columns.push({ ref: ['ID'] });
  });
  srv.after('READ', AuditEntries, (result, req) => describe(srv, result, req));
}
