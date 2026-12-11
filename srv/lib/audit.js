// Registro de ações do admin no AuditLog (seção 5.3: "toda ação de admin grava
// em AuditLog"). Quem fez (createdBy) e quando (createdAt) vêm do managed.
import cds from '@sap/cds';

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
