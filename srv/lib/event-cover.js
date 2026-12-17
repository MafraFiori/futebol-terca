// Capa do evento (issue #25; seção 7.0.1): imagem opcional que aparece na
// agenda e no detalhe do evento.
//
//   PUT    /events/:eventId/cover  corpo = a imagem; só admins
//   DELETE /events/:eventId/cover  tira a capa; só admins
//   GET    /events/:eventId/cover  qualquer usuário logado (rascunho: só admins)
//
// Mesmo caminho do comprovante e do anexo das despesas (receipts.js): rota
// própria com o teto de 1 MB e a conferência do conteúdo. Aqui só imagem:
// PDF não serve de capa. O app reduz a foto no navegador antes de enviar.
import cds from '@sap/cds';
import { checkFile, fail, sendFile } from './receipts.js';

const { SELECT, UPDATE, INSERT } = cds.ql;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Evento que o usuário pode ver (ou, com `admin`, alterar); responde 401/404 se não. */
async function eventFor(req, res, columns, { admin = false } = {}) {
  res.set('Cache-Control', 'private, no-store');
  if (!req.user?.id) return void fail(res, 401, 'Faça login para continuar');
  const isAdmin = req.user.is('Admin');
  const { eventId } = req.params;
  const event =
    (isAdmin || !admin) && UUID.test(eventId.toLowerCase())
      ? await cds.db.run(SELECT.one.from('futebol.Events').columns('ID', 'status', ...columns).where({ ID: eventId }))
      : null;
  // Para quem não é admin, o rascunho ainda "não existe".
  if (!event || (event.status === 'DRAFT' && !isAdmin)) return void fail(res, 404, 'Evento não encontrado');
  return event;
}

const auditCover = (req, eventId, action, details) =>
  cds.db.run(
    INSERT.into('futebol.AuditLog').entries({
      action,
      entityName: 'Events',
      entityKey: eventId,
      details: details && JSON.stringify(details),
      createdBy: req.user.id,
    }),
  );

/** PUT: grava (ou troca) a capa. */
export async function uploadCover(req, res) {
  const event = await eventFor(req, res, [], { admin: true });
  if (!event) return;
  if (['CANCELLED', 'COMPLETED'].includes(event.status)) return fail(res, 409, 'Evento encerrado: a capa não muda mais');
  const type = String(req.headers['content-type'] ?? '').toLowerCase();
  if (!type.startsWith('image/')) return fail(res, 415, 'A capa precisa ser uma foto (JPG, PNG ou WebP)');
  const file = checkFile(req, res);
  if (!file) return;
  await cds.db.run(UPDATE('futebol.Events', event.ID).set({ cover: file.body, coverMimeType: file.type }));
  await auditCover(req, event.ID, 'SET_EVENT_COVER', { type: file.type, bytes: file.body.length });
  res.status(204).end();
}

/** DELETE: tira a capa. */
export async function deleteCover(req, res) {
  const event = await eventFor(req, res, [], { admin: true });
  if (!event) return;
  await cds.db.run(UPDATE('futebol.Events', event.ID).set({ cover: null, coverMimeType: null }));
  await auditCover(req, event.ID, 'REMOVE_EVENT_COVER');
  res.status(204).end();
}

/** GET: a imagem. */
export async function downloadCover(req, res) {
  const event = await eventFor(req, res, ['cover', 'coverMimeType']);
  if (!event) return;
  if (!event.cover) return fail(res, 404, 'Este evento não tem capa');
  await sendFile(res, event.cover, event.coverMimeType, `capa-${event.ID.slice(0, 8)}`);
}
