// Pagamentos no AdminService (issue #20; seções 5.3 e 7): aprovar, rejeitar e
// cancelar cobranças (uma ou várias: o app manda uma action por linha no mesmo
// $batch) e criar a cobrança avulsa. Toda ação avisa o jogador e vai para o AuditLog.
// Registrado no AdminService por register(srv).
import cds from '@sap/cds';
import * as settings from './settings.js';
import { cancelPenalties } from './standing.js';
import { audit } from './audit.js';
import { chargePix } from './pix.js';
import { CHARGE_CRITICALITY, isMonth, notifyNewCharge, money } from './charges.js';
import { addDays, localDate } from './time.js';
import { notify } from './notify.js';

const { SELECT, UPDATE } = cds.ql;
const CHARGES = 'futebol.Charges';

// De onde cada ação pode partir. Aprovar vale também para pendente/rejeitada:
// o jogador pode ter pago em dinheiro ou mostrado o comprovante ao organizador.
const FROM = {
  approve: ['REPORTED', 'PENDING', 'REJECTED'],
  reject: ['REPORTED'],
  cancel: ['PENDING', 'REPORTED', 'REJECTED'],
};

// Chave PIX padrão da cobrança avulsa, pelo tipo (Central de Configurações).
const DEFAULT_PIX = { MONTHLY_FEE: 'monthlyFeePix_ID', PER_GAME: 'gameFeePix_ID', EVENT: 'defaultBarbecuePix_ID', OTHER: 'monthlyFeePix_ID' };

// Campos que o admin preenche na cobrança avulsa. O resto (status, PIX,
// aprovação, comprovante) é do sistema.
const EDITABLE = ['ID', 'player_ID', 'chargeType', 'referenceMonth', 'event_ID', 'description', 'amount', 'dueDate', 'pixKey_ID'];

export function register(srv) {
  const { Charges } = srv.entities;

  srv.before('CREATE', Charges, prepareNewCharge);
  srv.after('CREATE', Charges, async (_result, req) => {
    const charge = req.data; // já completado pelo prepareNewCharge
    await notifyNewCharge(charge.player_ID, charge, `${charge.description}: ${money(charge.amount)}, vence em ${brDate(charge.dueDate)}. Pague com PIX no app.`);
    await audit('CREATE_CHARGE', 'Charges', charge.ID, pick(req.data, ['player_ID', 'chargeType', 'description', 'amount', 'dueDate']));
  });
  // Valor e chave entram no PIX já gerado: mudar depois deixaria o código
  // errado. Para corrigir, cancela e cria outra.
  srv.before('UPDATE', Charges, (req) => req.reject(405, 'Cobrança não se edita: cancele e crie outra com os dados certos'));
  srv.before('DELETE', Charges, (req) => req.reject(405, 'Cobrança não se exclui: use Cancelar, que fica no histórico'));
  srv.after('READ', Charges, addFigures);

  srv.on('approve', Charges, (req) => act(req, 'approve'));
  srv.on('reject', Charges, (req) => act(req, 'reject'));
  srv.on('cancel', Charges, (req) => act(req, 'cancel'));
}

const brDate = (iso) => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const pick = (data, keys) => Object.fromEntries(keys.filter((k) => data[k] !== undefined).map((k) => [k, data[k]]));

/** Cobrança avulsa: valida, completa com os padrões e já gera o PIX. */
async function prepareNewCharge(req) {
  const data = req.data;
  for (const key of Object.keys(data)) if (!EDITABLE.includes(key)) delete data[key];
  const s = await settings.getAll();

  data.ID ??= cds.utils.uuid();
  data.chargeType ??= 'OTHER';
  data.description = String(data.description ?? '').trim();
  data.status = 'PENDING';

  const player = data.player_ID && (await SELECT.one.from('futebol.Players').columns('status').where({ ID: data.player_ID }));
  if (!player) return req.reject(400, 'Escolha o jogador', 'player_ID');
  if (player.status === 'INACTIVE') return req.reject(400, 'Este jogador está inativo', 'player_ID');
  if (!data.description) return req.reject(400, 'Descreva a cobrança, ex.: Bola nova', 'description');
  if (!(Number(data.amount) > 0)) return req.reject(400, 'Informe um valor maior que zero', 'amount');
  if (data.chargeType === 'MONTHLY_FEE' && !isMonth(data.referenceMonth)) {
    return req.reject(400, 'Mensalidade precisa da competência (AAAA-MM)', 'referenceMonth');
  }
  data.dueDate ??= addDays(localDate(new Date(), s.timeZone), s.paymentDeadlineDays);

  data.pixKey_ID ??= s[DEFAULT_PIX[data.chargeType]] ?? null;
  if (data.pixKey_ID) {
    const key = await SELECT.one.from('futebol.PixKeys').where({ ID: data.pixKey_ID });
    if (!key?.active) return req.reject(400, 'Escolha uma chave PIX ativa', 'pixKey_ID');
    Object.assign(data, await chargePix(data, key));
  }
}

/** Aprovar, rejeitar ou cancelar uma cobrança. */
async function act(req, action) {
  const key = req.params.at(-1);
  const id = key?.ID ?? key;
  const charge = await SELECT.one
    .from(CHARGES)
    .columns('ID', 'status', 'description', 'amount', 'player_ID')
    .where({ ID: id });
  if (!charge) return req.reject(404, 'Cobrança não encontrada');

  const reason = String(req.data.reason ?? '').trim().slice(0, 200);
  if (action === 'reject' && !reason) return req.reject(400, 'Diga o motivo da rejeição: o jogador vê o texto', 'reason');
  if (!FROM[action].includes(charge.status)) return req.reject(409, wrongStatus(action, charge.status));

  const now = new Date();
  // Mês do caixa (#21): o da aprovação no fuso do grupo, não em UTC.
  const cashMonth = localDate(now, await settings.get('timeZone')).slice(0, 7);
  const set = {
    approve: { status: 'APPROVED', approvedBy_ID: req.user.id, approvedAt: now.toISOString(), rejectionReason: null, cashMonth },
    reject: { status: 'REJECTED', rejectionReason: reason },
    cancel: { status: 'CANCELLED' },
  }[action];
  // Condição no status de novo: dois admins ao mesmo tempo, só um muda.
  const changed = await UPDATE(CHARGES).set(set).where({ ID: id, status: { in: FROM[action] } });
  if (!changed) return req.reject(409, 'Outra pessoa acabou de mudar esta cobrança. Atualize a lista');

  if (action === 'cancel') await cancelPenalties(charge.ID); // a multa por atraso cai junto (#35)

  const what = `${charge.description ?? 'Cobrança'} (${money(charge.amount)})`;
  const note = {
    approve: ['Pagamento aprovado', `Seu pagamento de ${what} foi aprovado. Obrigado!`],
    reject: ['Pagamento rejeitado', `O pagamento de ${what} foi rejeitado: ${reason}. Confira e envie de novo.`],
    cancel: ['Cobrança cancelada', `A cobrança ${what} foi cancelada.${reason ? ` Motivo: ${reason}` : ''}`],
  }[action];
  const type = { approve: 'PAYMENT_APPROVED', reject: 'PAYMENT_REJECTED', cancel: 'CHARGE_CANCELLED' }[action];
  await notify(charge.player_ID, type, {
    title: note[0],
    text: note[1],
    link: `#/financeiro/${charge.ID}`,
    vars: { titulo: charge.description ?? 'Cobrança', valor: money(charge.amount), motivo: reason },
  });
  const code = { approve: 'APPROVE_PAYMENT', reject: 'REJECT_PAYMENT', cancel: 'CANCEL_CHARGE' }[action];
  await audit(code, 'Charges', charge.ID, { from: charge.status, to: set.status, amount: charge.amount, reason: reason || undefined });
  return set.status;
}

function wrongStatus(action, status) {
  if (status === 'APPROVED') return 'Esta cobrança já foi aprovada';
  if (status === 'CANCELLED') return 'Esta cobrança foi cancelada';
  if (action === 'reject') return 'Só dá para rejeitar um pagamento informado (Em análise)';
  return 'Esta cobrança não pode mudar agora';
}

/** Textos, cor do status, vencida e se tem comprovante; do banco, pelo ID. */
async function addFigures(result, req) {
  const rows = [result].flat().filter((r) => r?.ID);
  if (!rows.length) return;
  const columns = req.query.SELECT.columns;
  const wanted = ['statusCriticality', 'overdue', 'hasReceipt'];
  if (columns && !columns.some((c) => c === '*' || wanted.includes(c.ref?.at(-1)))) return;

  const today = localDate(new Date(), await settings.get('timeZone'));
  const charges = await SELECT.from(CHARGES)
    .columns('ID', 'status', 'dueDate', 'receiptMimeType')
    .where({ ID: { in: rows.map((r) => r.ID) } });
  const byId = new Map(charges.map((c) => [c.ID, c]));
  for (const row of rows) {
    const c = byId.get(row.ID);
    if (!c) continue;
    row.statusCriticality = CHARGE_CRITICALITY[c.status] ?? 0;
    row.overdue = ['PENDING', 'REJECTED'].includes(c.status) && !!c.dueDate && c.dueDate < today;
    row.hasReceipt = !!c.receiptMimeType;
  }
}
