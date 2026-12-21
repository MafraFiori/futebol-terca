// Backup e renovação do banco gratuito do Render (issue #37; seção 9.5).
//
// Só pode existir um banco free por workspace: para renovar é preciso APAGAR o
// antigo antes de criar o novo. Por isso, nesta ordem:
//   prepare: manutenção ligada → dump → restaura o dump num Postgres descartável
//            e compara as contagens → criptografa. (O workflow guarda o arquivo.)
//   swap:    confere que nada mudou → apaga → cria → restaura → compara → aponta
//            o serviço para o banco novo → manutenção desligada.
// Falhou antes de apagar: resume() tira da manutenção e nada mudou. Falhou
// depois: fica em manutenção, com o dump guardado, e o caminho é restore().
//
// As funções recebem { api, pg, log, sleep } para os testes trocarem por falsos.

const MIN_PASSPHRASE = 20;
const REQUIRED = ['futebol_players', 'futebol_settings'];
const URGENT_AGE = 27; // com 30 dias de vida, daqui em diante qualquer dia serve
const DUE_AGE = 22;
const DAY = 86400_000;

/** Renovação agendada: a partir do 22º dia, longe de terça (nem segunda, nem quarta). */
export function isDue(createdAt, now = new Date(), timeZone = 'America/Sao_Paulo') {
  const age = Math.floor((now - new Date(createdAt)) / DAY);
  if (age >= URGENT_AGE) return true;
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short' }).format(now);
  return age >= DUE_AGE && !['Mon', 'Tue', 'Wed'].includes(weekday);
}

/** O repositório é público e o artifact também: a senha é a única proteção do dump. */
export function checkPassphrase(passphrase) {
  if ((passphrase ?? '').length < MIN_PASSPHRASE) throw new Error(`BACKUP_PASSPHRASE precisa de pelo menos ${MIN_PASSPHRASE} caracteres aleatórios`);
}

export function assertSameCounts(expected, actual, where) {
  const tables = new Set([...Object.keys(expected), ...Object.keys(actual)]);
  const different = [...tables].filter((t) => expected[t] !== actual[t]);
  if (different.length) throw new Error(`Contagem de linhas diferente ${where}: ${different.join(', ')}`);
}

function assertUsable(counts) {
  const missing = REQUIRED.filter((t) => !counts[t]);
  if (missing.length) throw new Error(`O dump não tem dados em ${missing.join(', ')}: não serve como backup`);
}

/** Restaura num Postgres descartável: só assim se sabe que o dump funciona. */
async function testDump({ pg, log }, version, file) {
  await pg.list(version, file);
  const counts = await pg.withScratchDatabase(version, async (url) => {
    await pg.restore(version, url, file);
    return pg.countRows(version, url);
  });
  assertUsable(counts);
  log(`Dump restaurado num banco de teste: ${Object.keys(counts).length} tabelas`);
  return counts;
}

async function requireDatabase(api, name) {
  const found = await api.findDatabase(name);
  if (!found) throw new Error(`Banco ${name} não encontrado no Render`);
  return api.database(found.id);
}

/** Backup diário, com o app no ar. */
export async function backup(ctx, { databaseName, file, passphrase }) {
  const { api, pg, log } = ctx;
  checkPassphrase(passphrase);
  const db = await requireDatabase(api, databaseName);
  const { externalConnectionString } = await api.connection(db.id);
  const plain = `${file}.plain`;
  try {
    await pg.dump(db.version, externalConnectionString, plain);
    await testDump(ctx, db.version, plain);
    await pg.encrypt(plain, file, passphrase);
  } finally {
    await pg.remove(plain);
  }
  log('Backup criptografado pronto');
}

/** 1ª parte da renovação. Nada é apagado. @returns estado para o swap, ou null se não é dia */
export async function prepare(ctx, { databaseName, serviceName, dump, file, passphrase, scheduled, settleMs = 60_000, saveState, now }) {
  const { api, pg, log, sleep } = ctx;
  checkPassphrase(passphrase);
  const db = await requireDatabase(api, databaseName);
  if (db.plan !== 'free') throw new Error(`O banco está no plano ${db.plan}, que não expira: não há o que renovar`);
  if (scheduled && !isDue(db.createdAt, now)) {
    log('Ainda não é dia de renovar');
    return null;
  }
  const service = await api.findService(serviceName);
  const state = { databaseId: db.id, serviceId: service.id, maintenance: true, deleted: false };
  await saveState(state);

  log('Ligando o modo manutenção');
  await api.setEnv(service.id, 'MAINTENANCE', 'true');
  await api.deploy(service.id);
  await sleep(settleMs); // a versão antiga ainda termina os pedidos em andamento

  const { externalConnectionString } = await api.connection(db.id);
  state.counts = await pg.countRows(db.version, externalConnectionString);
  await pg.dump(db.version, externalConnectionString, dump);
  assertSameCounts(state.counts, await testDump(ctx, db.version, dump), 'no dump');
  await pg.encrypt(dump, file, passphrase);
  await saveState(state);
  return state;
}

const creation = (old, databaseName) => ({
  name: databaseName,
  databaseName: 'futebol',
  plan: 'free',
  region: old.region,
  version: old.version,
  ownerId: old.owner.id,
  ipAllowList: old.ipAllowList,
  ...(old.environmentId && { environmentId: old.environmentId }),
});

/** Restaura no banco vazio, confere e põe o app no ar com ele. */
async function fillAndConnect({ api, pg, log }, { db, serviceId, dump, counts }) {
  await api.waitDatabase(db.id);
  const { externalConnectionString, internalConnectionString } = await api.connection(db.id);
  log('Restaurando os dados');
  await pg.restore(db.version, externalConnectionString, dump);
  assertSameCounts(counts, await pg.countRows(db.version, externalConnectionString), 'no banco novo');
  const createdAt = new Date(db.createdAt).toISOString().slice(0, 10);
  await pg.query(db.version, externalConnectionString, `update futebol_settings set dbcreatedat = '${createdAt}';`);
  log('Dados conferidos. Apontando o app para o banco novo');
  await api.setEnv(serviceId, 'DATABASE_URL', internalConnectionString);
  await api.setEnv(serviceId, 'MAINTENANCE', 'false');
  await api.deploy(serviceId);
  log('App no ar com o banco novo');
}

/** 2ª parte: só depois de o dump criptografado estar guardado. */
export async function swap(ctx, { databaseName, dump, state, saveState }) {
  const { api, pg, log } = ctx;
  if (!state?.counts || state.deleted) throw new Error('Rode o prepare antes do swap');
  const old = await api.database(state.databaseId);
  const { externalConnectionString } = await api.connection(old.id);
  assertSameCounts(state.counts, await pg.countRows(old.version, externalConnectionString), 'desde o dump');
  assertSameCounts(state.counts, await testDump(ctx, old.version, dump), 'no dump');

  state.deleted = true; // antes de apagar: na dúvida, o resume não pode religar o app
  await saveState(state);
  log('Apagando o banco antigo e criando o novo');
  await api.deleteDatabase(old.id);
  const db = await api.createDatabase(creation(old, databaseName));
  await fillAndConnect(ctx, { db, serviceId: state.serviceId, dump, counts: state.counts });
  state.maintenance = false;
  await saveState(state);
}

/** Depois de uma falha: religa o app, se o banco antigo ainda existe. */
export async function resume({ api, log }, { state, saveState }) {
  if (!state?.maintenance) return log('Nada a desfazer');
  if (state.deleted) {
    throw new Error('O banco antigo já foi apagado: o app fica em manutenção. Baixe o artifact e siga "Restaurar um backup" no README');
  }
  await api.setEnv(state.serviceId, 'MAINTENANCE', 'false');
  await api.deploy(state.serviceId);
  state.maintenance = false;
  await saveState(state);
  log('App de volta ao ar, com o banco antigo');
}

/** Restauração manual (runbook): cria o banco se faltar e só grava em banco vazio. */
export async function restoreBackup(ctx, { databaseName, serviceName, file, passphrase, ownerTemplate }) {
  const { api, pg } = ctx;
  const dump = `${file}.plain`;
  await pg.decrypt(file, dump, passphrase);
  try {
    const service = await api.findService(serviceName);
    const found = await api.findDatabase(databaseName);
    const version = found ? (await api.database(found.id)).version : ownerTemplate.version;
    const counts = await testDump(ctx, version, dump);
    let db = found && (await api.database(found.id));
    if (db) {
      await api.waitDatabase(db.id);
      const { externalConnectionString } = await api.connection(db.id);
      if (Object.keys(await pg.countRows(version, externalConnectionString)).length) {
        throw new Error(`O banco ${databaseName} não está vazio. Para trocar os dados dele pelos do backup, apague-o antes no painel do Render`);
      }
    } else {
      const region = service.serviceDetails?.region ?? ownerTemplate.region;
      db = await api.createDatabase(creation({ ...ownerTemplate, region, owner: { id: service.ownerId } }, databaseName));
    }
    await fillAndConnect(ctx, { db, serviceId: service.id, dump, counts });
  } finally {
    await pg.remove(dump);
  }
}
