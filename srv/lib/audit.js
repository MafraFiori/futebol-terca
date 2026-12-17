// Registro de ações do admin no AuditLog (seção 5.3: "toda ação de admin grava
// em AuditLog"). Quem fez (createdBy) e quando (createdAt) vêm do managed.
import cds from '@sap/cds';
import { normalize } from './settings.js';

/**
 * @param {string} action código da ação, ex.: PUBLISH_EVENT
 * @param {string} entityName ex.: Events
 * @param {string} entityKey ID do registro
 * @param {object} details dados da mudança; nunca senha nem token
 */
export async function audit(action, entityName, entityKey, details = {}) {
  await cds.ql.INSERT.into('futebol.AuditLog').entries({
    action,
    entityName,
    entityKey: String(entityKey),
    details: JSON.stringify(details),
  });
}

// Linha antes da edição ou da exclusão, lida no before para o after comparar.
const previous = new WeakMap();

/**
 * Audita criar, editar e apagar pelo próprio serviço (formulários do admin). Na
 * edição grava só o que mudou, { campo: { old, new } }, lendo a linha do banco
 * antes e depois: entram também os campos que o servidor ajustou junto (ex.: o
 * prazo, ao mudar a data). Salvar sem mudar nada não gera registro.
 * @param {object} entity entidade do serviço
 * @param {string} name entidade do banco, ex.: Players
 * @param {object} actions { CREATE, UPDATE, DELETE }: código de cada ação
 * @param {string[]} fields campos auditados
 * @param {object} [mask] { campo: função }: o que não pode ir inteiro para o histórico
 */
export function auditChanges(srv, entity, name, { actions, fields, mask = {} }) {
  const { elements } = cds.model.definitions[`futebol.${name}`];
  const read = (ID) => cds.ql.SELECT.one.from(`futebol.${name}`).columns(...fields).where({ ID });
  const keyOf = (req) => {
    const key = req.params?.at(-1);
    return key?.ID ?? key ?? req.data.ID;
  };
  const shown = (row, f) => (row[f] != null && mask[f] ? mask[f](row[f]) : normalize(elements[f], row[f]));
  const filled = (row) => Object.fromEntries(fields.filter((f) => row[f] != null && row[f] !== '').map((f) => [f, shown(row, f)]));

  srv.before(['UPDATE', 'DELETE'], entity, async (req) => {
    previous.set(req, await read(keyOf(req)));
  });
  srv.after(['CREATE', 'UPDATE', 'DELETE'], entity, async (_result, req) => {
    const key = req.event === 'CREATE' ? req.data.ID : keyOf(req);
    const old = previous.get(req);
    if (req.event === 'DELETE') return void (old && (await audit(actions.DELETE, name, key, filled(old))));
    const row = await read(key);
    if (req.event === 'CREATE') return void (await audit(actions.CREATE, name, key, filled(row)));
    const changed = fields.filter((f) => (normalize(elements[f], old?.[f]) ?? '') !== (normalize(elements[f], row[f]) ?? ''));
    if (!changed.length) return;
    await audit(actions.UPDATE, name, key, Object.fromEntries(changed.map((f) => [f, { old: old ? shown(old, f) : null, new: shown(row, f) }])));
  });
}
