// Comprovante de pagamento (issue #19; seções 6.6, 9.5 e 10.2).
//
//   PUT /charges/:chargeId/receipt  corpo = o arquivo, Content-Type = o tipo dele
//   GET /charges/:chargeId/receipt  devolve o arquivo
//
// Rotas próprias, e não a media stream do OData: aqui ficam num lugar só o
// limite de tamanho (o banco gratuito é pequeno), a conferência do conteúdo
// (um "PDF" tem de começar como PDF) e quem pode ver: só o dono e os admins.
// O app reduz a foto no navegador antes (~200 KB); 1 MB é o teto para tudo.
import cds from '@sap/cds';
import express from 'express';

const { SELECT, UPDATE } = cds.ql;

export const MAX_BYTES = 1024 * 1024;

// Tipos aceitos e a assinatura que o arquivo precisa ter. SVG e HTML ficam de
// fora: abertos no nosso domínio, poderiam rodar script.
const SIGNATURES = {
  'image/jpeg': (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/png': (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP',
  'application/pdf': (b) => b.subarray(0, 5).toString('latin1') === '%PDF-',
};
export const ACCEPTED = Object.keys(SIGNATURES);

// Comprovante só pode mudar enquanto a cobrança espera pagamento.
export const PAYABLE = ['PENDING', 'REJECTED'];

export const fail = (res, status, message) => res.status(status).json({ error: { code: String(status), message } });

/**
 * Confere o arquivo do corpo: tipo aceito, não vazio e com a assinatura do
 * tipo. Devolve { type, body } ou responde o erro e devolve null.
 * Também usado no anexo das despesas (#21).
 */
export function checkFile(req, res) {
  const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
  const body = req.body;
  const refuse = (status, message) => {
    fail(res, status, message);
    return null;
  };
  if (!ACCEPTED.includes(type)) return refuse(415, 'Envie uma foto (JPG, PNG ou WebP) ou um PDF');
  if (!Buffer.isBuffer(body) || !body.length) return refuse(400, 'Arquivo vazio');
  if (!SIGNATURES[type](body)) return refuse(415, 'O arquivo não é do tipo informado. Envie uma foto ou um PDF');
  return { type, body };
}

/** Devolve o arquivo guardado (comprovante ou anexo) para abrir no navegador. */
export async function sendFile(res, value, type, name) {
  const data = await toBuffer(value);
  res.set('Content-Type', type);
  res.set('Content-Disposition', `inline; filename="${name}${extension(type)}"`);
  // Imagem aberta sozinha numa aba: sem script nenhum. O PDF fica sem CSP: o
  // leitor de PDF do navegador não abre com sandbox nem com o object-src 'none'
  // do helmet. O conteúdo já foi conferido como PDF no envio.
  if (type.startsWith('image/')) res.set('Content-Security-Policy', "sandbox; default-src 'none'; img-src 'self'");
  else res.removeHeader('Content-Security-Policy');
  res.send(data);
}

/** Cobrança que o usuário pode ver: a dele, ou qualquer uma se for admin. */
async function chargeFor(req, columns) {
  const { chargeId } = req.params;
  if (!/^[0-9a-f-]{36}$/i.test(chargeId)) return null;
  const charge = await cds.db.run(SELECT.one.from('futebol.Charges').columns('ID', 'player_ID', ...columns).where({ ID: chargeId }));
  return charge && (charge.player_ID === req.user.id || req.user.is('Admin')) ? charge : null;
}

/** PUT: grava (ou troca) o comprovante. Só o dono, e só com a cobrança em aberto. */
export async function uploadReceipt(req, res) {
  res.set('Cache-Control', 'no-store');
  if (!req.user?.id) return fail(res, 401, 'Faça login para enviar o comprovante');
  const charge = await chargeFor(req, ['status']);
  // Admin também não envia pelo jogador: comprovante é de quem pagou.
  if (!charge || charge.player_ID !== req.user.id) return fail(res, 404, 'Cobrança não encontrada');
  if (!PAYABLE.includes(charge.status)) {
    return fail(res, 409, 'Esta cobrança não aceita comprovante agora: ela já foi informada, paga ou cancelada');
  }

  const file = checkFile(req, res);
  if (!file) return;

  await cds.db.run(UPDATE('futebol.Charges', charge.ID).set({ receipt: file.body, receiptMimeType: file.type }));
  res.status(204).end();
}

/** GET: o comprovante, para o dono e os admins. */
export async function downloadReceipt(req, res) {
  res.set('Cache-Control', 'private, no-store');
  if (!req.user?.id) return fail(res, 401, 'Faça login para ver o comprovante');
  const charge = await chargeFor(req, ['receipt', 'receiptMimeType']);
  if (!charge) return fail(res, 404, 'Cobrança não encontrada');
  if (!charge.receipt) return fail(res, 404, 'Esta cobrança ainda não tem comprovante');

  await sendFile(res, charge.receipt, charge.receiptMimeType, `comprovante-${charge.ID.slice(0, 8)}`);
}

/** LargeBinary vem como Buffer ou como stream, conforme o banco. */
async function toBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (typeof value === 'string') return Buffer.from(value, 'base64');
  const chunks = [];
  for await (const chunk of value) chunks.push(chunk);
  return Buffer.concat(chunks);
}

const extension = (type) => ({ 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'application/pdf': '.pdf' })[type] ?? '';

/** Corpo cru até 1 MB; maior que isso, 413 com mensagem em português. */
export function rawBody() {
  const parse = express.raw({ type: () => true, limit: MAX_BYTES });
  return (req, res, next) =>
    parse(req, res, (err) => {
      if (err?.type === 'entity.too.large') return fail(res, 413, 'Arquivo maior que 1 MB. Envie uma foto menor ou um PDF mais leve');
      next(err);
    });
}
