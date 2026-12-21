// Identidade do grupo (issue #34; seção 7.0, Geral): nome, cor de destaque e logo.
//
//   GET    /branding       { groupName, accentColor, hasLogo }; aberto, para o login
//   GET    /branding/logo  a imagem; aberto
//   PUT    /branding/logo  corpo = a imagem; só admins
//   DELETE /branding/logo  só admins
//
// Nome e cor são gravados pelo Settings; o logo vai por rota própria, com o mesmo
// limite e a mesma conferência do comprovante (receipts.js).
//
// Multi-grupo (#50; seção 11.5): com sessão num grupo, a marca é a do grupo;
// sem grupo (login, cadastro, conta que ainda não entrou em grupo), a do app.
import cds from '@sap/cds';
import * as settings from './settings.js';
import { checkFile, fail, sendFile } from './receipts.js';
import { currentGroup } from './group-scope.js';

const { SELECT, UPDATE, INSERT } = cds.ql;

/** Marca do app: telas públicas e e-mails da conta (senha, confirmação de e-mail). */
export const APP_BRAND = Object.freeze({ groupName: 'Futebol de Terça', accentColor: '#1B8A3A' });

export async function branding(_req, res) {
  res.set('Cache-Control', 'no-cache');
  if (!currentGroup()) return res.json({ ...APP_BRAND, hasLogo: false });
  const s = await settings.getAll();
  res.json({ groupName: s.groupName, accentColor: s.accentColor, hasLogo: !!s.logoMimeType });
}

/** GET: no-cache faz o navegador revalidar (ETag), e um logo novo aparece na hora. */
export async function downloadLogo(_req, res) {
  if (!currentGroup()) return fail(res, 404, 'O app não tem logo');
  const row = await cds.db.run(SELECT.one.from(settings.ENTITY).columns('logo', 'logoMimeType'));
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
  const old = await cds.db.run(SELECT.one.from(settings.ENTITY).columns('logoMimeType'));
  await cds.db.run(UPDATE(settings.ENTITY).set({ logo, logoMimeType }));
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
