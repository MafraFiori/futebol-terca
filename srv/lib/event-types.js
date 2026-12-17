// Cadastro de tipos de evento (issue #25; seção 7.0.1): Configurações → Tipos
// de evento. O tipo traz os padrões que pré-preenchem o evento (ícone, cor,
// cobrança, faixas de preço, convidados, vagas, prazos). Mudar o tipo depois não
// mexe nos eventos já criados (os valores foram copiados).
import cds from '@sap/cds';
import { audit } from './audit.js';

const { SELECT } = cds.ql;
const TYPES = 'futebol.EventTypes';
const COLOR = /^#[0-9a-fA-F]{6}$/;

const keyOf = (req) => {
  const key = req.params.at(-1);
  return key?.ID ?? key;
};

export function register(srv) {
  const { EventTypes, EventTypePrices } = srv.entities;

  srv.before(['CREATE', 'UPDATE'], EventTypes, checkType);
  srv.before('DELETE', EventTypes, async (req) => {
    const id = keyOf(req);
    const used = await SELECT.one.from('futebol.Events').columns('ID').where({ eventType_ID: id });
    if (used) return req.reject(409, 'Este tipo já tem eventos. Em vez de apagar, desative-o');
    if (await isLastActiveMatch(id)) return req.reject(409, 'É preciso manter pelo menos um tipo de jogo ativo');
  });
  srv.after(['CREATE', 'UPDATE', 'DELETE'], EventTypes, async (_result, req) => {
    const action = { CREATE: 'CREATE_EVENT_TYPE', UPDATE: 'UPDATE_EVENT_TYPE', DELETE: 'DELETE_EVENT_TYPE' }[req.event];
    const id = req.event === 'CREATE' ? req.data.ID : keyOf(req);
    const details = {};
    for (const f of ['name', 'category', 'defaultChargeMode', 'active']) if (f in req.data) details[f] = req.data[f];
    await audit(action, 'EventTypes', id, details);
  });

  srv.before(['CREATE', 'UPDATE'], EventTypePrices, (req) => checkPrice(req, req.data));
}

// Faixa de preço: vale tanto avulsa quanto dentro do tipo (deep insert/update,
// em que o CAP não chama os handlers da entidade filha).
function checkPrice(req, data) {
  if ('description' in data && !String(data.description ?? '').trim()) req.error(400, 'Informe o nome da faixa', 'description');
  if ('amount' in data && (data.amount == null || Number(data.amount) < 0)) {
    req.error(400, 'O valor da faixa não pode ser negativo (use 0 para grátis)', 'amount');
  }
}

async function checkType(req) {
  const { data } = req;
  const before = req.event === 'UPDATE' ? await SELECT.one.from(TYPES, keyOf(req)) : null;
  if (req.event === 'UPDATE' && !before) return req.reject(404, 'Tipo de evento não encontrado');

  if ('name' in data || req.event === 'CREATE') {
    data.name = String(data.name ?? '').trim();
    if (!data.name) req.error(400, 'Informe o nome do tipo', 'name');
  }
  if (req.event === 'CREATE' && !data.category) req.error(400, 'Escolha a categoria (jogo ou social)', 'category');
  if (data.color && !COLOR.test(data.color)) req.error(400, 'Cor no formato #RRGGBB (ex.: #1B8A3A)', 'color');
  if (data.icon && !String(data.icon).startsWith('sap-icon://')) req.error(400, 'Ícone no formato sap-icon://nome', 'icon');
  for (const f of ['defaultMaxGuests', 'defaultSlots', 'confirmationDeadlineHours', 'paymentDeadlineDays']) {
    if (data[f] != null && Number(data[f]) < 0) req.error(400, 'O valor não pode ser negativo', f);
  }
  if ((data.category ?? before?.category) === 'MATCH' && data.defaultPaymentTiming) data.defaultPaymentTiming = null; // só social (#39)
  for (const p of data.defaultPrices ?? []) checkPrice(req, p);
  if (data.limitSlots && 'defaultSlots' in data && !(Number(data.defaultSlots) > 0)) {
    req.error(400, 'Com limite de vagas, informe quantas', 'defaultSlots');
  }

  if (before) {
    // A categoria decide vagas por posição e votação: não muda depois de usada.
    if ('category' in data && data.category !== before.category) {
      const used = await SELECT.one.from('futebol.Events').columns('ID').where({ eventType_ID: before.ID });
      if (used) req.error(400, 'A categoria não muda depois que o tipo tem eventos', 'category');
    }
    if (data.active === false && before.active !== false && (await isLastActiveMatch(before.ID))) {
      req.error(409, 'É preciso manter pelo menos um tipo de jogo ativo', 'active');
    }
  }
}

/** O tipo é o único jogo ativo? (Sem nenhum, o Novo evento não tem padrão.) */
async function isLastActiveMatch(id) {
  const type = await SELECT.one.from(TYPES).columns('category', 'active').where({ ID: id });
  if (type?.category !== 'MATCH' || type.active === false) return false;
  const others = await SELECT.one.from(TYPES).columns('ID').where({ category: 'MATCH', active: true, ID: { '!=': id } });
  return !others;
}
