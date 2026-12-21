// Handlers do AdminService: jogadores (issue #12) e Central de Configurações (issue #11).
// Eventos, pagamentos, chaves PIX e caixa ficam nos módulos de srv/lib (register).
//
// Faixas e listas válidas de cada campo ficam no modelo (@assert.range,
// @assert.format em db/schema.cds) e o CAP já valida. Aqui ficam as regras
// que olham mais de um campo ou o banco: CPF, e-mail e CPF únicos, chaves PIX
// e o histórico no AuditLog.
import cds from '@sap/cds';
import { ENTITY, defaults, normalize, invalidateNowAndAtEnd } from './lib/settings.js';
import { register as registerFixedValues } from './lib/fixed-values.js';
import { isValidCpf } from './lib/cpf.js';
import { register as registerPlayerActions } from './lib/player-actions.js';
import { register as registerEventActions } from './lib/event-actions.js';
import { generateMonthlyFees } from './lib/charges.js';
import { register as registerPaymentActions } from './lib/payment-actions.js';
import { register as registerCashflow } from './lib/cashflow.js';
import { register as registerVoting } from './lib/voting.js';
import { register as registerNotificationSettings } from './lib/notification-settings.js';
import { register as registerDashboard } from './lib/dashboard.js';
import { weeklyAdoption } from './lib/adoption.js';
import { register as registerEventTypes } from './lib/event-types.js';
import { TIEBREAKERS, tiebreakers } from './lib/rankings.js';
import { register as registerSettingsScreen } from './lib/settings-screen.js';
import { register as registerAuditLog } from './lib/audit-log.js';
import { localDate, isValidTimeZone } from './lib/time.js';
import { audit, auditChanges } from './lib/audit.js';
import { maskCpf } from './lib/me.js';
import { inOtherGroup, sharedAccounts, updatePersonal } from './lib/accounts.js';
import { currentGroup } from './lib/group-scope.js';

const { SELECT, INSERT, UPDATE } = cds.ql;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Cor do status na tabela (UI.Criticality): 3 verde, 2 amarelo, 0 neutro.
const STATUS_CRITICALITY = { ACTIVE: 3, INVITED: 2, INACTIVE: 0 };

// Cobrança ainda não quitada: pendente, em análise ou rejeitada.
const OPEN_CHARGE = ['PENDING', 'REPORTED', 'REJECTED'];

// Linha antes da edição, guardada no before para o after montar o histórico.
const previous = new WeakMap();

// Só controle: não entram no histórico.
const NOT_AUDITED = new Set(['ID', 'createdAt', 'createdBy', 'modifiedAt', 'modifiedBy', 'logoMimeType']);

// Cadastro do jogador na auditoria. O CPF vai mascarado.
const PLAYER_AUDIT = {
  actions: { CREATE: 'CREATE_PLAYER', UPDATE: 'UPDATE_PLAYER', DELETE: 'DELETE_PLAYER' },
  fields: ['fullName', 'nickname', 'email', 'cpf', 'birthDate', 'phone', 'position', 'fieldRole', 'initialRating', 'playerType', 'suspendedUntil'],
  mask: { cpf: (cpf) => maskCpf(cpf) ?? '***' },
};

const PIX_FIELDS = ['monthlyFeePix_ID', 'gameFeePix_ID', 'defaultBarbecuePix_ID'];

export default class AdminService extends cds.ApplicationService {
  init() {
    const { Settings, Players } = this.entities;

    registerFixedValues(this);
    registerPlayerActions(this);
    registerEventActions(this);
    registerPaymentActions(this);
    registerCashflow(this);
    registerVoting(this);
    registerNotificationSettings(this);
    registerDashboard(this);
    this.on('READ', 'WeeklyAdoption', weeklyAdoption); // #38
    registerEventTypes(this);
    registerSettingsScreen(this); // #34
    registerAuditLog(this); // #44

    this.on('generateMonthlyFees', async (req) => {
      try {
        const result = await generateMonthlyFees(req.data.referenceMonth);
        await audit('GENERATE_MONTHLY_FEES', 'Charges', result.referenceMonth, result);
        return result;
      } catch (err) {
        if (err.status) return req.reject(err.status, err.message, 'referenceMonth');
        throw err;
      }
    });

    this.before(['CREATE', 'UPDATE'], Players, validatePlayer);
    this.before('UPDATE', Players, protectAccount);
    this.after('UPDATE', Players, syncAccount);
    auditChanges(this, Players, 'Players', PLAYER_AUDIT);
    this.after('READ', Players, addPlayerFigures);

    this.on(['CREATE', 'DELETE'], Settings, (req) =>
      req.reject(405, 'As configurações têm uma linha só: dá para editar, não para criar nem apagar'),
    );

    this.before('UPDATE', Settings, async (req) => {
      // Lê pelo modelo do banco: a projeção do serviço não traz o logo.
      const old = await SELECT.one.from(ENTITY);
      if (!old) return req.reject(404, 'Configurações não encontradas');
      previous.set(req, old);
      await validateSettings(req, old);
    });

    // Multa ligada agora: só vale para o que vencer daqui em diante (#35).
    this.before('UPDATE', Settings, async (req) => {
      if (!req.data.lateFee) return;
      const old = await SELECT.one.from(ENTITY).columns('lateFee', 'timeZone');
      if (old && !old.lateFee) req.data.lateFeeSince = localDate(new Date(), old.timeZone);
    });

    this.after('UPDATE', Settings, async (_result, req) => {
      invalidateNowAndAtEnd();
      // Um nome só (#53): o da Central é o que aparece em "Meus grupos" e nos convites.
      if (typeof req.data.groupName === 'string' && req.data.groupName.trim()) {
        await UPDATE('futebol.Groups', currentGroup()).with({ name: req.data.groupName.trim() });
      }
      const changes = diff(previous.get(req), req.data);
      if (!changes.length) return;
      await INSERT.into('futebol.AuditLog').entries({
        action: 'UPDATE_SETTINGS',
        entityName: 'Settings',
        entityKey: '1',
        details: JSON.stringify(changes),
      });
    });

    return super.init();
  }
}

/**
 * E-mail em minúsculas e com formato de e-mail; CPF com 11 dígitos válidos
 * (o String(11) do modelo já barra pontuação, e a tela limita a 11 caracteres);
 * e os dois sem repetir.
 */
async function validatePlayer(req) {
  const { data } = req;
  const id = data.ID ?? req.params?.at(-1)?.ID ?? req.params?.at(-1);

  if (typeof data.email === 'string') data.email = data.email.trim().toLowerCase();

  if (data.email != null && !EMAIL.test(data.email)) req.error(400, 'Informe um e-mail válido', 'email');
  if (data.cpf != null && !isValidCpf(data.cpf)) req.error(400, 'CPF inválido. Confira os números', 'cpf');
  if (req.errors) return;

  for (const field of ['email', 'cpf']) {
    if (data[field] == null) continue;
    const other = SELECT.one.from('futebol.Players').columns('ID').where({ [field]: data[field] });
    if (id) other.where({ ID: { '!=': id } });
    if (await other) {
      req.error(409, field === 'email' ? 'Já existe um jogador com este e-mail' : 'Já existe um jogador com este CPF', field);
    }
  }
}

// Dados da conta da pessoa (decisão M6, #51). E-mail, CPF e nascimento são da
// conta e nenhum admin muda; nome, apelido e telefone o admin muda só se a
// conta estiver apenas no grupo dele, e aí a mudança vai para a conta.
const ACCOUNT_LOCKED = ['email', 'cpf', 'birthDate'];
const ACCOUNT_SHARED = ['fullName', 'nickname', 'phone'];
const accountChange = new WeakMap();

async function protectAccount(req) {
  const id = req.params?.at(-1)?.ID ?? req.params?.at(-1) ?? req.data.ID;
  const player = await SELECT.one.from('futebol.Players', id).columns('account_ID', ...ACCOUNT_LOCKED, ...ACCOUNT_SHARED);
  if (!player?.account_ID) return; // convidado: os dados ainda são do cadastro do admin
  const changed = (f) => f in req.data && (req.data[f] ?? null) !== (player[f] ?? null);

  const locked = ACCOUNT_LOCKED.filter(changed);
  if (locked.length) {
    return req.reject(403, `E-mail, CPF e nascimento são da conta de ${player.fullName}: só a própria pessoa muda`, locked[0]);
  }
  const shared = ACCOUNT_SHARED.filter(changed);
  if (!shared.length) return;
  const account = await SELECT.one.from('futebol.Accounts', player.account_ID).columns('deletedAt');
  if (account?.deletedAt) return req.reject(403, 'A pessoa excluiu a conta: os dados dela não voltam', shared[0]);
  if (await inOtherGroup(player.account_ID, currentGroup())) {
    return req.reject(403, `${player.fullName} também participa de outro grupo: nome, apelido e telefone só a própria pessoa muda, no perfil`, shared[0]);
  }
  accountChange.set(req, { accountId: player.account_ID, data: Object.fromEntries(shared.map((f) => [f, req.data[f]])) });
}

async function syncAccount(_result, req) {
  const change = accountChange.get(req);
  if (change) await updatePersonal(change.accountId, change.data);
}

/**
 * Colunas calculadas da lista (#12), só quando pedidas no $select:
 * - statusCriticality: cor do status;
 * - attendanceRate: % dos jogos realizados (desde o cadastro) em que confirmou presença;
 * - openAmount: soma das cobranças ainda não quitadas;
 * - pendingInvitationUntil: validade do convite ainda não aceito (#13).
 */
/** A consulta pediu esta coluna? Sem $select (ou com *), pediu todas. */
function selects(req, name) {
  const columns = req.query.SELECT.columns;
  return !columns || columns.some((c) => c === '*' || c.ref?.at(-1) === name);
}

async function addPlayerFigures(result, req) {
  const rows = [result].flat().filter((r) => r?.ID);
  if (!rows.length) return;
  const wants = (name) => selects(req, name);

  if (wants('statusCriticality')) for (const r of rows) r.statusCriticality = STATUS_CRITICALITY[r.status] ?? 0;

  // Controle dos campos da conta na tela (#51; Common.FieldControl): 1 = só
  // leitura, 3 = editável. Mesma regra do protectAccount.
  if (wants('accountFieldControl') || wants('personalFieldControl')) {
    const accounts = await SELECT.from('futebol.Players').columns('ID', 'account_ID').where({ ID: { in: rows.map((r) => r.ID) } });
    const accountOf = new Map(accounts.map((a) => [a.ID, a.account_ID]));
    const shared = await sharedAccounts([...accountOf.values()], currentGroup());
    // Conta excluída (#54): nada mais é editável.
    const accountIds = [...new Set([...accountOf.values()].filter(Boolean))];
    if (accountIds.length) {
      for (const a of await SELECT.from('futebol.Accounts').columns('ID').where({ ID: { in: accountIds }, deletedAt: { '!=': null } })) shared.add(a.ID);
    }
    for (const r of rows) {
      const account = accountOf.get(r.ID);
      r.accountFieldControl = account ? 1 : 3;
      r.personalFieldControl = account && shared.has(account) ? 1 : 3;
    }
  }

  const ids = rows.map((r) => r.ID);
  if (wants('openAmount')) {
    const sums = await SELECT.from('futebol.Charges')
      .columns('player_ID', 'sum(amount) as total')
      .where({ player_ID: { in: ids }, status: { in: OPEN_CHARGE } })
      .groupBy('player_ID');
    const byPlayer = new Map(sums.map((s) => [s.player_ID, Number(s.total)]));
    for (const r of rows) r.openAmount = byPlayer.get(r.ID) ?? 0;
  }

  if (wants('pendingInvitationUntil')) {
    const invitations = await SELECT.from('futebol.Invitations')
      .columns('player_ID', 'max(expiresAt) as until')
      .where({ player_ID: { in: ids }, acceptedAt: null, expiresAt: { '>': new Date().toISOString() } })
      .groupBy('player_ID');
    const byPlayer = new Map(invitations.map((i) => [i.player_ID, i.until]));
    for (const r of rows) r.pendingInvitationUntil = byPlayer.get(r.ID) ?? null;
  }

  if (wants('attendanceRate')) {
    const games = await SELECT.from('futebol.Events')
      .columns('ID', 'eventDate')
      .where({ status: 'COMPLETED', 'eventType.category': 'MATCH' });
    const confirmed = games.length
      ? await SELECT.from('futebol.Attendances')
          .columns('player_ID', 'event_ID')
          .where({ player_ID: { in: ids }, status: 'CONFIRMED', event_ID: { in: games.map((g) => g.ID) } })
      : [];
    const since = await SELECT.from('futebol.Players').columns('ID', 'createdAt').where({ ID: { in: ids } });
    const createdAt = new Map(since.map((p) => [p.ID, String(p.createdAt ?? '').slice(0, 10)]));
    for (const r of rows) {
      const played = games.filter((g) => g.eventDate >= (createdAt.get(r.ID) ?? '')).map((g) => g.ID);
      const went = confirmed.filter((a) => a.player_ID === r.ID && played.includes(a.event_ID)).length;
      r.attendanceRate = played.length ? Math.round((went / played.length) * 100) : null;
    }
  }
}

/**
 * Regras da seção 7.0 que dependem do estado final (o que já está gravado +
 * o que chegou agora). Cada erro aponta o campo, para a tela marcar.
 */
async function validateSettings(req, old) {
  const { data } = req;
  const elements = cds.model.definitions[ENTITY].elements;
  const value = (name) => normalize(elements[name], name in data ? data[name] : old[name]);

  // Campo com padrão nunca fica vazio: o código conta com ele.
  for (const name of Object.keys(defaults())) {
    if (name in data && data[name] == null) {
      req.error(400, 'Este campo não pode ficar vazio. Para voltar ao padrão, use "Restaurar padrões"', name);
    }
  }

  // Ligou o recurso? Então o que ele usa precisa estar preenchido.
  if (value('blockDelinquent')) {
    if (value('blockGraceDays') == null) req.error(400, 'Informe a tolerância em dias para bloquear', 'blockGraceDays');
    if (!(value('blockMinAmount') > 0)) req.error(400, 'Informe o valor mínimo em aberto para bloquear', 'blockMinAmount');
  }
  if (value('lateFee')) {
    if (!value('lateFeeType')) req.error(400, 'Escolha se a multa é percentual ou valor fixo', 'lateFeeType');
    if (!(value('lateFeeAmount') > 0)) req.error(400, 'Informe o valor da multa', 'lateFeeAmount');
    if (value('lateFeeType') === 'P' && value('lateFeeAmount') > 100) {
      req.error(400, 'A multa percentual não pode passar de 100%', 'lateFeeAmount');
    }
  }
  if (value('absenceFee') && !(value('absenceFeeAmount') > 0)) {
    req.error(400, 'Informe o valor da multa por falta', 'absenceFeeAmount');
  }
  if (!value('autoTeamCount') && value('fixedTeamCount') == null) {
    req.error(400, 'Informe o número fixo de times', 'fixedTeamCount');
  }
  if (value('ratingMethod') === 'LAST_N' && value('lastNGames') == null) {
    req.error(400, 'Informe quantos jogos entram no rating', 'lastNGames');
  }
  if ('timeZone' in data && data.timeZone != null && !isValidTimeZone(data.timeZone)) {
    req.error(400, 'Fuso horário inválido. Use o nome IANA, ex.: America/Sao_Paulo', 'timeZone');
  }
  const criteria = String(data.rankingTiebreaker ?? '').split(',').filter((c) => c.trim());
  if (criteria.length && criteria.length !== tiebreakers(data.rankingTiebreaker).length) {
    req.error(400, `Critério de desempate inválido. Use ${Object.keys(TIEBREAKERS).join(', ')}`, 'rankingTiebreaker');
  }
  if (value('termsVersion') < old.termsVersion) {
    req.error(400, 'A versão dos termos só pode aumentar', 'termsVersion');
  }

  // Chave PIX escolhida precisa existir e estar ativa.
  const pixIds = PIX_FIELDS.filter((f) => data[f] != null).map((f) => data[f]);
  if (pixIds.length) {
    const active = await SELECT.from('futebol.PixKeys').columns('ID').where({ ID: { in: pixIds }, active: true });
    const ok = new Set(active.map((k) => k.ID));
    for (const f of PIX_FIELDS) {
      if (data[f] != null && !ok.has(data[f])) req.error(400, 'Escolha uma chave PIX ativa', f);
    }
  }
}

/** [{ field, old, new }] só do que mudou de verdade. */
function diff(old, data) {
  const elements = cds.model.definitions[ENTITY].elements;
  const changes = [];
  for (const [field, raw] of Object.entries(data)) {
    if (NOT_AUDITED.has(field) || !(field in elements)) continue;
    if (field === 'logo') {
      changes.push({ field, old: old.logo ? '(imagem)' : null, new: raw ? '(nova imagem)' : null });
      continue;
    }
    const before = normalize(elements[field], old[field]);
    const after = normalize(elements[field], raw);
    if (before !== after) changes.push({ field, old: before, new: after });
  }
  return changes;
}
