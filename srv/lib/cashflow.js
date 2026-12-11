// Chaves PIX e caixa do grupo no AdminService (issue #21; seções 3.5, 4.1 e 7).
//
// - PixKeys: a chave é conferida conforme o tipo e gravada no formato do DICT
//   (o mesmo que entra no BR Code). Chave em uso não se apaga: desativa.
// - Expenses: despesas do caixa, com anexo opcional (nota, recibo) pelas
//   rotas PUT/GET /expenses/:id/attachment, só para admins.
// - O saldo e o gráfico vêm das views CashflowEntries e Balance (db/schema.cds).
// Registrado no AdminService por register(srv).
import cds from '@sap/cds';
import { audit } from './audit.js';
import { isValidCpf } from './cpf.js';
import { normalizeKey, normalizeText } from './pix.js';
import { checkFile, fail, sendFile } from './receipts.js';

const { SELECT, UPDATE } = cds.ql;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

// Onde uma chave PIX pode estar em uso. Settings é a padrão de cada cobrança.
const SETTINGS_PIX = {
  monthlyFeePix_ID: 'mensalidade',
  gameFeePix_ID: 'diária do avulso',
  defaultBarbecuePix_ID: 'churrasco padrão',
};

// Campos que o admin edita; o resto (cashMonth, anexo) é do sistema.
const PIX_FIELDS = ['ID', 'description', 'keyType', 'keyValue', 'receiverName', 'city', 'active'];
const EXPENSE_FIELDS = ['ID', 'expenseDate', 'description', 'category', 'amount', 'event_ID'];

// Linha antes da edição, para o before conferir o estado final e o after auditar.
const previous = new WeakMap();

export function register(srv) {
  const { PixKeys, Expenses } = srv.entities;

  srv.before(['CREATE', 'UPDATE'], PixKeys, validatePixKey);
  srv.before('DELETE', PixKeys, async (req) => {
    const id = keyOf(req);
    const uses = await pixKeyUses(id, true);
    if (uses.length) {
      return req.reject(409, `Esta chave já foi usada (${uses.join(', ')}). Em vez de apagar, desative-a`);
    }
  });
  srv.after(['CREATE', 'UPDATE', 'DELETE'], PixKeys, async (_result, req) => {
    const action = { CREATE: 'CREATE_PIX_KEY', UPDATE: 'UPDATE_PIX_KEY', DELETE: 'DELETE_PIX_KEY' }[req.event];
    // Sem o valor da chave no histórico: a descrição e o tipo bastam para achar.
    await audit(action, 'PixKeys', keyOf(req), pick(req.data, ['description', 'keyType', 'active']));
  });

  srv.before(['CREATE', 'UPDATE'], Expenses, validateExpense);
  srv.after(['CREATE', 'UPDATE', 'DELETE'], Expenses, async (_result, req) => {
    const action = { CREATE: 'CREATE_EXPENSE', UPDATE: 'UPDATE_EXPENSE', DELETE: 'DELETE_EXPENSE' }[req.event];
    const old = previous.get(req);
    const details = req.event === 'DELETE' ? pick(old ?? {}, ['expenseDate', 'description', 'amount']) : pick(req.data, EXPENSE_FIELDS.slice(1));
    await audit(action, 'Expenses', keyOf(req), details);
  });
  srv.before('DELETE', Expenses, async (req) => {
    const old = await SELECT.one.from('futebol.Expenses').columns('expenseDate', 'description', 'amount').where({ ID: keyOf(req) });
    if (!old) return req.reject(404, 'Despesa não encontrada');
    previous.set(req, old);
  });
  srv.after('READ', Expenses, addExpenseFigures);
}

/** ID da linha do request (CREATE traz no data; UPDATE e DELETE, nos params). */
function keyOf(req) {
  const key = req.params?.at(-1);
  return req.data?.ID ?? key?.ID ?? key;
}

function pick(data, fields) {
  return Object.fromEntries(fields.filter((f) => data[f] !== undefined).map((f) => [f, data[f]]));
}

/**
 * Onde a chave aparece. Com withHistory, inclui eventos, tipos e cobranças
 * (para não apagar o que já foi cobrado com ela); sem, só as padrões das
 * configurações (o que a impede de ser desativada).
 */
async function pixKeyUses(id, withHistory) {
  const uses = [];
  const s = await SELECT.one.from('futebol.Settings', 1);
  for (const [field, label] of Object.entries(SETTINGS_PIX)) {
    if (s?.[field] === id) uses.push(`chave da ${label} nas configurações`);
  }
  if (!withHistory) return uses;
  const count = async (entity, where) => (await SELECT.one.from(entity).columns('count(1) as n').where(where))?.n ?? 0;
  if (await count('futebol.EventTypes', { defaultPixKey_ID: id })) uses.push('tipo de evento');
  if (await count('futebol.Events', { pixKey_ID: id })) uses.push('evento');
  if (await count('futebol.Charges', { pixKey_ID: id })) uses.push('cobranças');
  return uses;
}

/**
 * Chave PIX (seção 3.5): descrição, nome e cidade obrigatórios, com letras
 * (vão no BR Code sem acento nem símbolo; os limites de 25 e 15 já vêm do
 * modelo); a chave conferida conforme o tipo.
 */
async function validatePixKey(req) {
  const { data } = req;
  for (const field of Object.keys(data)) if (!PIX_FIELDS.includes(field)) delete data[field];

  const old = req.event === 'UPDATE' ? await SELECT.one.from('futebol.PixKeys').where({ ID: keyOf(req) }) : {};
  if (!old) return req.reject(404, 'Chave PIX não encontrada');
  const value = (name) => (name in data ? data[name] : old[name]);

  if (typeof data.description === 'string') data.description = data.description.trim();
  if (!value('description')) req.error(400, 'Dê um nome para a chave, ex.: "Conta do Rennan"', 'description');

  for (const [field, label] of [
    ['receiverName', 'o nome de quem recebe'],
    ['city', 'a cidade'],
  ]) {
    if (typeof data[field] === 'string') data[field] = data[field].trim();
    const text = value(field);
    if (!text) req.error(400, `Informe ${label}`, field);
    else if (!normalizeText(text)) req.error(400, `Use letras em ${label}`, field);
  }

  const keyType = value('keyType');
  if (!keyType) req.error(400, 'Escolha o tipo da chave', 'keyType');
  // Mudou o tipo ou a chave: confere e grava no formato do DICT.
  if (keyType && ('keyType' in data || 'keyValue' in data)) {
    const error = keyError(keyType, value('keyValue'));
    if (error) req.error(400, error, 'keyValue');
    else data.keyValue = normalizeKey(keyType, value('keyValue'));
  }

  // Desativar a chave padrão deixaria as próximas cobranças sem PIX.
  if (data.active === false && old.active !== false && req.event === 'UPDATE') {
    const uses = await pixKeyUses(keyOf(req), false);
    if (uses.length) req.error(409, `Esta é a ${uses.join(' e a ')}. Escolha outra lá antes de desativar`, 'active');
  }
}

/** Mensagem do erro da chave, ou null se ela está certa para o tipo. */
export function keyError(keyType, raw) {
  const text = String(raw ?? '').trim();
  if (!text) return 'Informe a chave';
  const digits = text.replace(/\D/g, '');
  switch (keyType) {
    case 'CPF':
      return isValidCpf(digits) && /^[\d.\-\s]+$/.test(text) ? null : 'CPF inválido. Confira os números';
    case 'CNPJ':
      return isValidCnpj(digits) && /^[\d./\-\s]+$/.test(text) ? null : 'CNPJ inválido. Confira os números';
    case 'EMAIL':
      return EMAIL.test(text) && text.length <= 77 ? null : 'Informe um e-mail válido';
    case 'PHONE': {
      if (!/^[\d()+\-\s]+$/.test(text)) return 'Telefone inválido. Use DDD e número, ex.: (11) 98765-4321';
      // Com ou sem o 55 do Brasil; celular tem 9 dígitos e começa com 9.
      const local = digits.length >= 12 && digits.startsWith('55') ? digits.slice(2) : digits;
      return /^[1-9]{2}9\d{8}$/.test(local) || /^[1-9]{2}[2-8]\d{7}$/.test(local)
        ? null
        : 'Telefone inválido. Use DDD e número, ex.: (11) 98765-4321';
    }
    case 'RANDOM':
      return UUID.test(text.toLowerCase()) ? null : 'A chave aleatória tem 32 letras e números com hífens, ex.: 123e4567-e89b-12d3-a456-426614174000';
    default:
      return 'Tipo de chave inválido';
  }
}

/** CNPJ com os dois dígitos verificadores certos. */
export function isValidCnpj(value) {
  const cnpj = String(value ?? '').replace(/\D/g, '');
  if (cnpj.length !== 14 || /^(\d)\1{13}$/.test(cnpj)) return false;
  const digit = (length) => {
    const weights = length === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const sum = weights.reduce((acc, w, i) => acc + Number(cnpj[i]) * w, 0);
    const rest = sum % 11;
    return rest < 2 ? 0 : 11 - rest;
  };
  return digit(12) === Number(cnpj[12]) && digit(13) === Number(cnpj[13]);
}

/** Despesa: data, descrição, categoria e valor positivo; evento, se houver, tem de existir. */
async function validateExpense(req) {
  const { data } = req;
  for (const field of Object.keys(data)) if (!EXPENSE_FIELDS.includes(field)) delete data[field];

  const old = req.event === 'UPDATE' ? await SELECT.one.from('futebol.Expenses').where({ ID: keyOf(req) }) : {};
  if (!old) return req.reject(404, 'Despesa não encontrada');
  previous.set(req, old);
  const value = (name) => (name in data ? data[name] : old[name]);

  if (typeof data.description === 'string') data.description = data.description.trim();
  if (!value('description')) req.error(400, 'Diga com o que foi o gasto, ex.: "Aluguel da quadra"', 'description');
  if (!value('category')) req.error(400, 'Escolha a categoria', 'category');
  if (!(Number(value('amount')) > 0)) req.error(400, 'Informe um valor maior que zero', 'amount');

  const date = value('expenseDate');
  if (!date || !DATE.test(String(date))) req.error(400, 'Informe a data da despesa', 'expenseDate');
  else data.cashMonth = String(date).slice(0, 7);

  if (data.event_ID) {
    const event = await SELECT.one.from('futebol.Events').columns('ID').where({ ID: data.event_ID });
    if (!event) req.error(400, 'Evento não encontrado', 'event_ID');
  }
}

/** Colunas calculadas: texto da categoria vem do FixedValues; aqui, o anexo. */
async function addExpenseFigures(result) {
  const rows = [result].flat().filter((r) => r?.ID);
  if (!rows.length) return;
  const withFile = await SELECT.from('futebol.Expenses')
    .columns('ID')
    .where({ ID: { in: rows.map((r) => r.ID) }, attachmentMimeType: { '!=': null } });
  const has = new Set(withFile.map((e) => e.ID));
  for (const r of rows) r.hasAttachment = has.has(r.ID);
}

// ---------- Anexo da despesa (rotas próprias, como o comprovante #19) ----------

async function expenseFor(req, res, columns) {
  res.set('Cache-Control', 'private, no-store');
  if (!req.user?.id) return void fail(res, 401, 'Faça login para continuar');
  // Só admins: para os outros, a despesa "não existe".
  const { expenseId } = req.params;
  const expense =
    req.user.is('Admin') && UUID.test(expenseId.toLowerCase())
      ? await cds.db.run(SELECT.one.from('futebol.Expenses').columns('ID', ...columns).where({ ID: expenseId }))
      : null;
  if (!expense) return void fail(res, 404, 'Despesa não encontrada');
  return expense;
}

/** PUT /expenses/:expenseId/attachment: grava (ou troca) a nota ou o recibo. */
export async function uploadAttachment(req, res) {
  const expense = await expenseFor(req, res, []);
  if (!expense) return;
  const file = checkFile(req, res);
  if (!file) return;
  await cds.db.run(UPDATE('futebol.Expenses', expense.ID).set({ attachment: file.body, attachmentMimeType: file.type }));
  await cds.db.run(
    cds.ql.INSERT.into('futebol.AuditLog').entries({
      action: 'ATTACH_EXPENSE_FILE',
      entityName: 'Expenses',
      entityKey: expense.ID,
      details: JSON.stringify({ type: file.type, bytes: file.body.length }),
      createdBy: req.user.id,
    }),
  );
  res.status(204).end();
}

/** GET /expenses/:expenseId/attachment: o anexo, para os admins. */
export async function downloadAttachment(req, res) {
  const expense = await expenseFor(req, res, ['attachment', 'attachmentMimeType']);
  if (!expense) return;
  if (!expense.attachment) return fail(res, 404, 'Esta despesa não tem anexo');
  await sendFile(res, expense.attachment, expense.attachmentMimeType, `despesa-${expense.ID.slice(0, 8)}`);
}
