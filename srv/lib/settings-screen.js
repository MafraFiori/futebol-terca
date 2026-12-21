// Tela de Configurações (issue #34; seção 7.0): restaurar os padrões de um grupo,
// histórico legível a partir do AuditLog e restrições do sorteio.
import cds from '@sap/cds';
import * as settings from './settings.js';
import { allValues } from './fixed-values.js';

const { SELECT } = cds.ql;

const GROUP = /^@UI\.FieldGroup#(\w+)\.Data$/;
const HISTORY_LIMIT = 200; // registros do AuditLog lidos; o histórico completo é a Auditoria

// O padrão é 1, mas a versão dos termos só pode aumentar.
// Restaurar padrões não renomeia o grupo (o padrão é o nome do app, #53).
const KEEP = new Set(['termsVersion', 'groupName']);

/** Grupos da tela: { General: ['groupName', ...] }, lidos dos @UI.FieldGroup. */
export function groupsOf(entity) {
  const groups = {};
  for (const [name, data] of Object.entries(entity)) {
    const key = GROUP.exec(name)?.[1];
    if (key) groups[key] = data.map((d) => d.Value['=']);
  }
  return groups;
}

async function restoreDefaults(req) {
  const { Settings } = this.entities;
  const fields = groupsOf(Settings)[req.data.groupName];
  if (!fields) return req.reject(400, 'Grupo de configurações desconhecido', 'groupName');
  const defaults = settings.defaults();
  const current = await settings.getAll();
  const data = {};
  for (const f of fields) if (f in defaults && !KEEP.has(f) && defaults[f] !== current[f]) data[f] = defaults[f];
  // Pelo serviço, e não direto no banco: valida e grava no histórico como uma edição.
  if (Object.keys(data).length) await this.update(Settings).with(data).where({ ID: 1 });
  return Object.keys(data).length;
}

/** Valor gravado no histórico → texto da tela. */
function formatter(pixNames) {
  const { elements } = cds.model.definitions[settings.ENTITY];
  const lists = new Map(allValues().map((v) => [`${v.list}|${v.code}`, v.text]));
  return (field, value) => {
    if (value == null || value === '') return '—';
    if (field.endsWith('Pix_ID')) return pixNames.get(value) ?? '(chave excluída)';
    if (typeof value === 'boolean') return value ? 'Ligado' : 'Desligado';
    const type = elements[field]?.type;
    if (type === 'cds.Time') return String(value).slice(0, 5);
    if (type === 'cds.Decimal') return Number(value).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
    if (type === 'cds.Date') return String(value).split('-').reverse().join('/');
    const text = lists.get(`Settings.${field}|${value}`) ?? lists.get(`DrawModes|${value}`) ?? String(value);
    return text.length > 200 ? `${text.slice(0, 197)}...` : text;
  };
}

/** Rótulo e valor legíveis de um parâmetro: histórico (#34) e auditoria (#44). */
export async function settingsTexts(srv) {
  const { Settings } = srv.entities;
  const pixNames = new Map((await SELECT.from('futebol.PixKeys').columns('ID', 'description')).map((k) => [k.ID, k.description]));
  return {
    format: formatter(pixNames),
    title: (field) => (field === 'logo' ? 'Logo' : (Settings.elements[field]?.['@title'] ?? field).replace(/ · ainda sem efeito$/, '')),
  };
}

async function readHistory(req) {
  const logs = await SELECT.from('futebol.AuditLog')
    .columns('ID', 'createdAt', 'createdBy', 'details')
    .where({ action: 'UPDATE_SETTINGS' })
    .orderBy('createdAt desc', 'ID')
    .limit(HISTORY_LIMIT);
  const people = new Map((await SELECT.from('futebol.Players').columns('ID', 'fullName')).map((p) => [p.ID, p.fullName]));
  const { title, format } = await settingsTexts(this);

  let rows = logs.flatMap((log) =>
    JSON.parse(log.details ?? '[]').map((c) => ({
      ID: `${log.ID}-${c.field}`,
      changedAt: log.createdAt,
      changedBy: people.get(log.createdBy) ?? 'Sistema',
      parameter: title(c.field),
      oldValue: format(c.field, c.old),
      newValue: format(c.field, c.new),
    })),
  );
  const { SELECT: q } = req.query;
  const count = rows.length;
  if (q.columns?.some((c) => c.as === '$count')) return [{ $count: count }];
  const offset = q.limit?.offset?.val ?? 0;
  rows = rows.slice(offset, q.limit?.rows ? offset + q.limit.rows.val : undefined);
  if (q.count) rows.$count = count;
  return rows;
}

/** Restrição do sorteio: dois jogadores diferentes, e um par só uma vez. */
async function validateConstraint(req) {
  const id = req.data.ID ?? req.params?.at(-1)?.ID ?? req.params?.at(-1);
  const old = req.event === 'UPDATE' ? await SELECT.one.from('futebol.DrawConstraints').where({ ID: id }) : null;
  const { playerA_ID: a, playerB_ID: b } = { ...old, ...req.data };
  if (!a || !b) return; // @mandatory já recusa
  if (a === b) return req.reject(400, 'Escolha dois jogadores diferentes', 'playerB_ID');
  const found = await SELECT.from('futebol.Players').columns('ID').where({ ID: { in: [a, b] } });
  if (found.length < 2) return req.reject(400, 'Jogador não encontrado', 'playerB_ID');
  const pairs = await SELECT.from('futebol.DrawConstraints')
    .columns('ID')
    .where({ playerA_ID: { in: [a, b] }, playerB_ID: { in: [a, b] } });
  if (pairs.some((p) => p.ID !== id)) return req.reject(409, 'Já existe uma regra para estes dois jogadores', 'playerB_ID');
}

export function register(srv) {
  srv.on('restoreDefaults', restoreDefaults.bind(srv));
  srv.on('READ', srv.entities.SettingsHistory, readHistory.bind(srv));
  srv.before(['CREATE', 'UPDATE'], srv.entities.DrawConstraints, validateConstraint);
}
