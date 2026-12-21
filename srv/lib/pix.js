// PIX "copia e cola" (issue #17; seção 3.5 da especificação).
//
// Monta o BR Code estático do Banco Central: o mesmo texto que vira QR Code.
// O formato é o EMV: cada campo é ID (2 dígitos) + tamanho (2 dígitos) + valor,
// e o último campo (63) é o CRC16 de tudo o que vem antes, para o app do banco
// saber que o código não foi cortado nem alterado.
//
//   00 versão do payload ("01")
//   26 conta do recebedor: 00 = "br.gov.bcb.pix", 01 = chave
//   52 categoria do comerciante ("0000" = não informada)
//   53 moeda ("986" = real)
//   54 valor ("100.50"; sem o campo, quem paga digita o valor)
//   58 país ("BR")   59 nome do recebedor (até 25)   60 cidade (até 15)
//   62 dados adicionais: 05 = txid (até 25, só letras e números)
//   63 CRC16-CCITT-FALSE (polinômio 0x1021, valor inicial 0xFFFF), 4 dígitos hex
//
// Fonte: Manual de Padrões para Iniciação do Pix (BCB), Anexo I.
import cds from '@sap/cds';
import QRCode from 'qrcode';

const { SELECT, UPDATE } = cds.ql;

const GUI = 'br.gov.bcb.pix';
const MAX_NAME = 25;
const MAX_CITY = 15;
const MAX_TXID = 25;
const NO_TXID = '***'; // "sem identificador", aceito por todos os bancos

/** Campo EMV: ID + tamanho com 2 dígitos + valor. */
export function tlv(id, value) {
  const text = String(value);
  if (text.length > 99) throw new Error(`Campo ${id} do PIX passa de 99 caracteres`);
  return id + String(text.length).padStart(2, '0') + text;
}

/** CRC16-CCITT-FALSE do texto, em 4 dígitos hexadecimais maiúsculos. */
export function crc16(text) {
  let crc = 0xffff;
  for (const byte of Buffer.from(text, 'utf8')) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

/**
 * Nome e cidade: sem acento, maiúsculas e só letras, números e espaço.
 * Alguns bancos recusam o código com acento ou símbolo nesses campos.
 */
export function normalizeText(text, max) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // tira os acentos (ç vira c, ã vira a)
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

/**
 * A chave no formato que o DICT (diretório do PIX) usa: CPF e CNPJ só com
 * números, telefone com +55, e-mail e chave aleatória em minúsculas.
 */
export function normalizeKey(keyType, keyValue) {
  const value = String(keyValue ?? '').trim();
  switch (keyType) {
    case 'CPF':
    case 'CNPJ':
      return value.replace(/\D/g, '');
    case 'PHONE': {
      const digits = value.replace(/\D/g, '');
      // Já veio com o 55 do Brasil (12 ou 13 dígitos)? Senão, é DDD + número.
      return '+' + (digits.length >= 12 && digits.startsWith('55') ? digits : '55' + digits);
    }
    case 'EMAIL':
    case 'RANDOM':
      return value.toLowerCase();
    default:
      return value;
  }
}

/** txid da cobrança: "FT" + 23 caracteres do ID dela (cabe nos 25 do campo). */
export function txidFor(chargeId) {
  return ('FT' + String(chargeId).replace(/[^0-9a-zA-Z]/g, '')).slice(0, MAX_TXID).toUpperCase();
}

function formatAmount(amount) {
  if (amount == null || amount === '') return null;
  const value = Number(amount);
  if (!Number.isFinite(value) || value < 0) throw new Error('Valor do PIX inválido');
  if (value === 0) return null;
  return value.toFixed(2);
}

/**
 * Monta o PIX copia e cola.
 * @param {object} p
 * @param {string} p.keyType   CPF, CNPJ, EMAIL, PHONE ou RANDOM (enum PixKeyTypes)
 * @param {string} p.keyValue  a chave como o admin cadastrou
 * @param {string} p.receiverName  nome do recebedor (cortado em 25)
 * @param {string} p.city      cidade do recebedor (cortada em 15)
 * @param {number|string} [p.amount]  valor em reais; vazio ou 0 deixa quem paga digitar
 * @param {string} [p.txid]    identificador (só letras e números, até 25); vazio vira "***"
 */
export function buildBrCode({ keyType, keyValue, receiverName, city, amount, txid }) {
  const key = normalizeKey(keyType, keyValue);
  const name = normalizeText(receiverName, MAX_NAME);
  const town = normalizeText(city, MAX_CITY);
  if (!key) throw new Error('Chave PIX vazia');
  if (!name) throw new Error('Nome do recebedor do PIX vazio');
  if (!town) throw new Error('Cidade do recebedor do PIX vazia');

  const id = String(txid ?? '').replace(/[^0-9A-Za-z]/g, '').slice(0, MAX_TXID) || NO_TXID;
  const value = formatAmount(amount);

  const payload =
    tlv('00', '01') +
    tlv('26', tlv('00', GUI) + tlv('01', key)) +
    tlv('52', '0000') +
    tlv('53', '986') +
    (value ? tlv('54', value) : '') +
    tlv('58', 'BR') +
    tlv('59', name) +
    tlv('60', town) +
    tlv('62', tlv('05', id)) +
    '6304'; // o CRC entra no cálculo com ID e tamanho, só sem o valor
  return payload + crc16(payload);
}

/**
 * Lê um BR Code e confere tamanho de cada campo e o CRC. Devolve os campos
 * como { '00': '01', '26': { '00': 'br.gov.bcb.pix', ... }, ... }.
 * Usado nos testes e para conferir um código colado de outro app.
 */
export function parseBrCode(code) {
  const text = String(code);
  if (!/6304[0-9A-F]{4}$/.test(text)) throw new Error('BR Code sem CRC no final');
  if (crc16(text.slice(0, -4)) !== text.slice(-4)) throw new Error('CRC do BR Code não confere');
  const read = (part, nested) => {
    const fields = {};
    for (let i = 0; i < part.length; ) {
      const id = part.slice(i, i + 2);
      const size = Number(part.slice(i + 2, i + 4));
      const value = part.slice(i + 4, i + 4 + size);
      if (!/^\d{2}$/.test(id) || !Number.isInteger(size) || value.length !== size) {
        throw new Error(`Campo ${id} do BR Code com tamanho errado`);
      }
      fields[id] = nested.includes(id) ? read(value, []) : value;
      i += 4 + size;
    }
    return fields;
  };
  return read(text, ['26', '62']);
}

/** Endereço da imagem do QR Code de uma cobrança (servida pelo server.js). */
export const qrCodeUrl = (chargeId) => `/pix/qrcode/${chargeId}.png`;

/**
 * PIX de uma cobrança: txid, copia e cola e URL do QR. Quem cria a cobrança
 * (#18) grava o resultado nela, e o código fica congelado: mudar depois o nome
 * ou a cidade da chave não altera um PIX já enviado.
 * @param {{ID: string, amount: number|string, pixKey_ID?: string}} charge
 * @param {object} [pixKey] a chave já lida; sem ela, lê pelo pixKey_ID
 * @returns {Promise<{txid, pixCopyPaste, qrCodeUrl}|null>} null se a cobrança não tem chave
 */
export async function chargePix(charge, pixKey) {
  const key =
    pixKey ?? (charge.pixKey_ID && (await SELECT.one.from('futebol.PixKeys').where({ ID: charge.pixKey_ID })));
  if (!key) return null;
  const txid = txidFor(charge.ID);
  return {
    txid,
    pixCopyPaste: buildBrCode({ ...key, amount: charge.amount, txid }),
    qrCodeUrl: qrCodeUrl(charge.ID),
  };
}

const PAYABLE = ['PENDING', 'REJECTED', 'REPORTED'];

/**
 * GET /pix/qrcode/:chargeId.png: a imagem do QR Code de uma cobrança.
 * Só o dono da cobrança ou um admin vê (os outros recebem 404, como se ela
 * não existisse). Cobrança paga ou cancelada não tem QR, para ninguém pagar duas vezes.
 */
export async function qrCodeHandler(req, res) {
  res.set('Cache-Control', 'private, no-store');
  if (!req.user?.id) return res.status(401).json({ error: { code: '401', message: 'Faça login para ver o QR Code' } });

  const { chargeId } = req.params;
  const charge =
    /^[0-9a-f-]{36}$/i.test(chargeId) &&
    (await cds.db.run(
      SELECT.one
        .from('futebol.Charges')
        .columns('ID', 'player_ID', 'amount', 'status', 'pixKey_ID', 'txid', 'pixCopyPaste')
        .where({ ID: chargeId }),
    ));
  const allowed = charge && (charge.player_ID === req.user.id || req.user.is('Admin'));
  if (!allowed) return res.status(404).json({ error: { code: '404', message: 'Cobrança não encontrada' } });
  if (!PAYABLE.includes(charge.status)) {
    const message = charge.status === 'APPROVED' ? 'Esta cobrança já foi paga' : 'Esta cobrança foi cancelada';
    return res.status(409).json({ error: { code: '409', message } });
  }

  // Cobrança sem código gravado (criada antes da #18 ou à mão): gera e guarda agora.
  let code = charge.pixCopyPaste;
  if (!code) {
    const pix = await chargePix(charge);
    if (!pix) return res.status(409).json({ error: { code: '409', message: 'Esta cobrança não tem chave PIX' } });
    await cds.db.run(UPDATE('futebol.Charges', charge.ID).set(pix));
    code = pix.pixCopyPaste;
  }

  // Nível M de correção de erro (padrão dos bancos) e margem de 2 módulos.
  const png = await QRCode.toBuffer(code, { type: 'png', errorCorrectionLevel: 'M', margin: 2, width: 512 });
  res.type('png').send(png);
}
