// Cobranças (issue #18; seções 5.2, 5.3 e 3.6): mensalidade, diária do avulso
// e a criação comum a todas, que já grava o PIX copia e cola (srv/lib/pix.js).
//
// Sem efeito retroativo (seção 7.0): valor, vencimento e chave PIX são copiados
// para a cobrança quando ela nasce. Mudar a configuração depois não altera as
// cobranças que já existem.
import cds from '@sap/cds';
import * as settings from './settings.js';
import { chargePix } from './pix.js';
import { addDays, formatWhen } from './time.js';
import { notify } from './notify.js';

const { SELECT, INSERT, UPDATE } = cds.ql;
const CHARGES = 'futebol.Charges';

// Cor do status (UI.Criticality): 1 vermelho, 2 amarelo, 3 verde, 0 neutro.
export const CHARGE_CRITICALITY = { PENDING: 1, REPORTED: 2, APPROVED: 3, REJECTED: 1, CANCELLED: 0 };

// Ainda dá para cancelar sem mexer em dinheiro já pago: pendente ou rejeitada.
// "Em análise" (comprovante enviado) fica com o admin, que decide se devolve.
const UNPAID = ['PENDING', 'REJECTED'];

export const money = (value) => Number(value).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const brDate = (iso) => iso.split('-').reverse().join('/'); // 2026-12-10 → 10/12/2026
const monthLabel = (month) => `${month.slice(5)}/${month.slice(0, 4)}`; // 2026-12 → 12/2026

/**
 * Cria a cobrança já com txid, copia e cola e URL do QR (se houver chave PIX).
 * @param {object} data campos de futebol.Charges; ID é gerado se faltar
 * @param {object} [pixKey] a chave já lida (evita uma leitura por cobrança)
 */
export async function createCharge(data, pixKey) {
  const charge = { ID: cds.utils.uuid(), status: 'PENDING', ...data };
  const pix = charge.pixKey_ID ? await chargePix(charge, pixKey) : null;
  Object.assign(charge, pix);
  await INSERT.into(CHARGES).entries(charge);
  return charge;
}

// ---------------------------------------------------------------- mensalidade

/** "AAAA-MM" válido? */
export const isMonth = (value) => /^\d{4}-(0[1-9]|1[0-2])$/.test(String(value ?? ''));

/**
 * Uma mensalidade por mensalista ativo na competência. Idempotente: quem já tem
 * cobrança da competência (em qualquer status, inclusive cancelada, que é como
 * o admin dispensa alguém do mês) não ganha outra. Usada pela action do admin
 * e, na #36, pelo job do dia configurado.
 * @returns {{ referenceMonth, created: number, skipped: number }}
 * @throws Error com `status` 400 se a competência ou o valor forem inválidos
 */
export async function generateMonthlyFees(referenceMonth) {
  if (!isMonth(referenceMonth)) throw httpError(400, 'Informe a competência no formato AAAA-MM, ex.: 2026-12');
  // Trava a linha das configurações: o job e o admin gerando juntos rodam um
  // depois do outro, e o segundo já encontra as cobranças do primeiro.
  await SELECT.one.from(settings.ENTITY).columns('ID').where({ ID: 1 }).forUpdate();
  const s = await settings.getAll();
  if (!(Number(s.monthlyFee) > 0)) {
    throw httpError(400, 'Defina o valor da mensalidade nas configurações antes de gerar as cobranças');
  }

  const players = await SELECT.from('futebol.Players')
    .columns('ID')
    .where({ status: 'ACTIVE', playerType: 'MONTHLY' });
  const existing = new Set(
    (
      await SELECT.from(CHARGES)
        .columns('player_ID')
        .where({ chargeType: 'MONTHLY_FEE', referenceMonth })
    ).map((c) => c.player_ID),
  );
  const pending = players.filter((p) => !existing.has(p.ID));

  const pixKey = s.monthlyFeePix_ID && (await SELECT.one.from('futebol.PixKeys').where({ ID: s.monthlyFeePix_ID }));
  const dueDate = `${referenceMonth}-${String(s.dueDay).padStart(2, '0')}`;
  const description = `Mensalidade ${monthLabel(referenceMonth)}`;
  for (const p of pending) {
    const charge = await createCharge(
      {
        player_ID: p.ID,
        chargeType: 'MONTHLY_FEE',
        referenceMonth,
        description,
        amount: s.monthlyFee,
        dueDate,
        pixKey_ID: pixKey?.ID ?? null,
      },
      pixKey,
    );
    await notifyNewCharge(p.ID, charge, `${description}: ${money(charge.amount)}, vence em ${brDate(dueDate)}. Pague com PIX no app.`);
  }
  return { referenceMonth, created: pending.length, skipped: players.length - pending.length };
}

// ---------------------------------------------------------------- diária do avulso

/**
 * Avulso com vaga garantida num jogo paga a diária (seção 5.2). Chamada quando
 * a presença vira CONFIRMED: no "Vou" e na promoção da lista de espera. Quem
 * entra na fila ainda não paga. Não cria se o jogo é gratuito, se a diária não
 * foi definida, ou se ele já tem a diária deste jogo em aberto (reconfirmou).
 * @param event loadEvent() de attendance.js (com category, chargeMode, pixKey_ID, paymentDeadline)
 * @returns a cobrança (nova ou a que já existia) ou null
 */
export async function chargeDropIn(event, playerId, s) {
  if (event.category !== 'MATCH' || event.chargeMode === 'FREE' || !playerId) return null;
  const player = await SELECT.one.from('futebol.Players').columns('playerType').where({ ID: playerId });
  if (player?.playerType !== 'DROP_IN') return null;
  if (!(Number(s.dropInGameFee) > 0)) return null; // diária "a definir": o admin ainda não cobrou

  const open = await SELECT.one
    .from(CHARGES)
    .where({ player_ID: playerId, event_ID: event.ID, chargeType: 'PER_GAME', attendance_ID: null, status: { '!=': 'CANCELLED' } });
  if (open) return open;

  const charge = await createCharge({
    player_ID: playerId,
    chargeType: 'PER_GAME',
    event_ID: event.ID,
    description: `Diária: ${event.title} ${brDate(event.eventDate).slice(0, 5)}`.slice(0, 120),
    amount: s.dropInGameFee,
    dueDate: event.paymentDeadline ?? addDays(event.eventDate, s.paymentDeadlineDays),
    pixKey_ID: event.pixKey_ID ?? s.gameFeePix_ID ?? null,
  });
  await notifyNewCharge(
    playerId,
    charge,
    `Diária do jogo de ${formatWhen(event, s.timeZone)}: ${money(charge.amount)}, vence em ${brDate(charge.dueDate)}. Pague com PIX no app.`,
  );
  return charge;
}

/**
 * O avulso desistiu: até o prazo de confirmação a diária é cancelada; depois
 * dele, a vaga ficou presa e a cobrança continua (seção 5.2).
 * @returns quantas cobranças foram canceladas
 */
export async function cancelDropIn(event, playerId, now = Date.now()) {
  const deadline = event.confirmationDeadline ? new Date(event.confirmationDeadline).getTime() : null;
  if (deadline !== null && now > deadline) return 0;
  // attendance_ID vazio: a diária dele, não a dos convidados que ele trouxe (#27).
  return UPDATE(CHARGES)
    .set({ status: 'CANCELLED' })
    .where({ player_ID: playerId, event_ID: event.ID, chargeType: 'PER_GAME', attendance_ID: null, status: { in: UNPAID } });
}

// ---------------------------------------------------------------- diária do convidado

/**
 * Convidado com vaga garantida num jogo (#27; seção 5.2): a diária do convidado
 * (vazia na configuração = a do avulso) sai no nome de quem convidou, ligada à
 * presença do convidado (Charges.attendance). Não cobra se o jogo é gratuito,
 * se "cobrar o anfitrião" está desligado, se não há responsável (incluído pelo
 * admin "sem cobrança") ou se o valor não foi definido.
 * @param guest { attendanceId, hostId, name }
 * @returns a cobrança (nova ou a que já existia) ou null
 */
export async function chargeGuestGame(event, guest, s) {
  if (event.category !== 'MATCH' || event.chargeMode === 'FREE' || !guest.hostId || !s.chargeHost) return null;
  const amount = s.guestGameFee ?? s.dropInGameFee;
  if (!(Number(amount) > 0)) return null;

  const open = await SELECT.one
    .from(CHARGES)
    .where({ attendance_ID: guest.attendanceId, chargeType: 'PER_GAME', status: { '!=': 'CANCELLED' } });
  if (open) return open;

  const charge = await createCharge({
    player_ID: guest.hostId,
    chargeType: 'PER_GAME',
    event_ID: event.ID,
    attendance_ID: guest.attendanceId,
    description: `Diária do convidado ${guest.name}: ${event.title} ${brDate(event.eventDate).slice(0, 5)}`.slice(0, 120),
    amount,
    dueDate: event.paymentDeadline ?? addDays(event.eventDate, s.paymentDeadlineDays),
    pixKey_ID: event.pixKey_ID ?? s.gameFeePix_ID ?? null,
  });
  await notifyNewCharge(
    guest.hostId,
    charge,
    `Diária do seu convidado ${guest.name} no jogo de ${formatWhen(event, s.timeZone)}: ${money(charge.amount)}, vence em ${brDate(charge.dueDate)}. Pague com PIX no app.`,
  );
  return charge;
}

/** O convidado saiu do jogo: mesma regra da diária do avulso (cancela até o prazo). */
export async function cancelGuestGame(event, attendanceId, now = Date.now()) {
  const deadline = event.confirmationDeadline ? new Date(event.confirmationDeadline).getTime() : null;
  if (deadline !== null && now > deadline) return 0;
  return UPDATE(CHARGES)
    .set({ status: 'CANCELLED' })
    .where({ attendance_ID: attendanceId, chargeType: 'PER_GAME', status: { in: UNPAID } });
}

// ---------------------------------------------------------------- pagamento informado

/**
 * "Já paguei" (#19): PENDING ou REJECTED → REPORTED e aviso aos admins, que
 * aprovam ou rejeitam na #20. Com "exigir comprovante" ligado na configuração,
 * só depois de enviar o comprovante (PUT /charges/:id/receipt).
 */
export async function informPayment(req, chargeId) {
  const charge = await SELECT.one
    .from(CHARGES)
    .columns('ID', 'status', 'description', 'amount', 'receiptMimeType', 'player.fullName as playerName', 'player.nickname as playerNickname')
    .where({ ID: chargeId });
  if (!charge) return req.reject(404);
  if (!UNPAID.includes(charge.status)) {
    const why = { REPORTED: 'Você já informou este pagamento. Aguarde a conferência', APPROVED: 'Esta cobrança já foi paga', CANCELLED: 'Esta cobrança foi cancelada' };
    return req.reject(409, why[charge.status] ?? 'Esta cobrança não pode ser informada agora');
  }
  if ((await settings.get('requireReceipt')) && !charge.receiptMimeType) {
    return req.reject(409, 'Envie o comprovante antes de informar o pagamento');
  }

  const reportedAt = new Date().toISOString();
  // Condição no status de novo: dois cliques ao mesmo tempo mudam só uma vez.
  const changed = await UPDATE(CHARGES)
    .set({ status: 'REPORTED', reportedAt })
    .where({ ID: chargeId, status: { in: UNPAID } });
  if (!changed) return req.reject(409, 'Você já informou este pagamento. Aguarde a conferência');

  const admins = await SELECT.from('futebol.Players').columns('ID').where({ isAdmin: true, status: 'ACTIVE' });
  const who = charge.playerNickname || charge.playerName;
  const what = charge.description ?? 'uma cobrança';
  await notify(
    admins.map((a) => a.ID),
    'PAYMENT_REPORTED',
    {
      title: `Pagamento para conferir: ${who}`,
      text: `${who} informou o pagamento de ${what} (${money(charge.amount)}). Confira o comprovante e aprove ou rejeite.`,
      // Tela do app admin (#20), fora do app do jogador: por isso o caminho inteiro.
      link: `/admin/#/pagamentos/${charge.ID}`,
      vars: { quem: who, titulo: what, valor: money(charge.amount) },
    },
  );
  return { status: 'REPORTED', reportedAt };
}

// ---------------------------------------------------------------- apoio

/** Aviso de cobrança nova (app e/ou e-mail, conforme a regra), com link para pagar. */
export function notifyNewCharge(playerId, charge, text) {
  return notify(playerId, 'CHARGE', {
    title: `Nova cobrança: ${charge.description}`,
    text,
    link: `#/financeiro/${charge.ID}`,
    vars: { titulo: charge.description, valor: money(charge.amount), data: brDate(charge.dueDate) },
  });
}

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}
