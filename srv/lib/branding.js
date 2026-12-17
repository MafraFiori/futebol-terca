// Identidade do grupo (issue #34; seção 7.0, Geral): nome, cor de destaque e logo.
//
//   GET    /branding       { groupName, accentColor, hasLogo }; aberto, para o login
//   GET    /branding/logo  a imagem; aberto
//   PUT    /branding/logo  corpo = a imagem; só admins
//   DELETE /branding/logo  só admins
//
// Nome e cor são gravados pelo Settings; o logo vai por rota própria, com o mesmo
// limite e a mesma conferência do comprovante (receipts.js).
import cds from '@sap/cds';
import * as settings from './settings.js';
import { checkFile, fail, sendFile } from './receipts.js';

const { SELECT, UPDATE, INSERT } = cds.ql;

export async function branding(_req, res) {
  const s = await settings.getAll();
  res.set('Cache-Control', 'no-cache');
  res.json({ groupName: s.groupName, accentColor: s.accentColor, hasLogo: !!s.logoMimeType });
}

/** GET: no-cache faz o navegador revalidar (ETag), e um logo novo aparece na hora. */
export async function downloadLogo(_req, res) {
  const row = await cds.db.run(SELECT.one.from(settings.ENTITY, 1).columns('logo', 'logoMimeType'));
  if (!row?.logo) return fail(res, 404, 'O grupo não tem logo');
  res.set('Cache-Control', 'no-cache');
  await sendFile(res, row.logo, row.logoMimeType, 'logo');
}

function isAdmin(req, res) {
  res.set('Cache-Control', 'no-store');
  if (!req.user?.id) return void fail(res, 401, 'Faça login para continuar');
  if (!req.user.is('Admin')) return void fail(res, 403, 'Só administradores mudam o logo');
  return true;
}

async function save(req, logo, logoMimeType) {
  const old = await cds.db.run(SELECT.one.from(settings.ENTITY, 1).columns('logoMimeType'));
  await cds.db.run(UPDATE(settings.ENTITY, 1).set({ logo, logoMimeType }));
  settings.invalidate();
  await cds.db.run(
    INSERT.into('futebol.AuditLog').entries({
      action: 'UPDATE_SETTINGS',
      entityName: 'Settings',
      entityKey: '1',
      details: JSON.stringify([{ field: 'logo', old: old?.logoMimeType ? '(imagem)' : null, new: logo ? '(nova imagem)' : null }]),
      createdBy: req.user.id,
    }),
  );
}

export async function uploadLogo(req, res) {
  if (!isAdmin(req, res)) return;
  if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('image/')) {
    return fail(res, 415, 'O logo precisa ser uma imagem (JPG, PNG ou WebP)');
  }
  const file = checkFile(req, res);
  if (!file) return;
  await save(req, file.body, file.type);
  res.status(204).end();
}

export async function deleteLogo(req, res) {
  if (!isAdmin(req, res)) return;
  await save(req, null, null);
  res.status(204).end();
}
