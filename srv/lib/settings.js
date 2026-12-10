// Leitura centralizada da Central de Configurações (issue #11; seção 7.0).
//
// Nenhum handler usa constante de regra de negócio: todos chamam
// settings.get('<campo do Settings>'). A linha é lida uma vez e fica em cache
// na memória; qualquer gravação no Settings limpa o cache (watch() no banco e
// o after UPDATE do AdminService), então mudar um parâmetro vale na hora, sem
// reiniciar o servidor.
import cds from '@sap/cds';

const { SELECT } = cds.ql;

export const ENTITY = 'futebol.Settings';

// Fora do cache e do get(): imagem e dados de controle.
const SKIP = new Set(['ID', 'logo', 'createdAt', 'createdBy', 'modifiedAt', 'modifiedBy']);

let cache = null; // Promise da linha já normalizada

function definition() {
  const entity = (cds.db?.model ?? cds.model)?.definitions[ENTITY];
  if (!entity) throw new Error(`Modelo sem ${ENTITY}: o CAP ainda não carregou`);
  return entity;
}

/** Elementos do Settings que viram parâmetro (sem associações, imagem e controle). */
function parameters() {
  return Object.values(definition().elements).filter((e) => !SKIP.has(e.name) && !e.isAssociation);
}

/** Padrões do modelo ({ campo: valor }), ou seja, os `default` da seção 7.0. */
export function defaults() {
  const result = {};
  for (const e of parameters()) if (e.default && 'val' in e.default) result[e.name] = e.default.val;
  return result;
}

/** Decimal pode chegar como texto (Postgres, OData V2): no código é sempre número. */
export function normalize(element, value) {
  if (value == null) return null;
  if (element?.type === 'cds.Decimal') return Number(value);
  return value;
}

async function load() {
  const row = await cds.db.run(SELECT.one.from(ENTITY, 1));
  if (!row) throw new Error('Settings sem a linha ID = 1 (o seed roda no served)');
  const values = {};
  for (const e of parameters()) values[e.name] = normalize(e, row[e.name]);
  return Object.freeze(values);
}

/** Todos os parâmetros de uma vez (somente leitura). */
export function getAll() {
  if (!cache) {
    const pending = load();
    cache = pending;
    // Falhou (banco fora do ar)? Não guarda o erro: a próxima chamada tenta de novo.
    pending.catch(() => {
      if (cache === pending) cache = null;
    });
  }
  return cache;
}

/** Valor de um parâmetro. Nome errado é bug de código, então lança na hora. */
export async function get(name) {
  const all = await getAll();
  if (!(name in all)) throw new Error(`Parâmetro desconhecido: ${name}`);
  return all[name];
}

/** Limpa o cache: a próxima leitura vai ao banco. */
export function invalidate() {
  cache = null;
}

/**
 * Limpa o cache em toda gravação no Settings feita pelo banco (seed, AdminService,
 * scripts) e de novo quando a transação termina: assim uma leitura feita no meio
 * da transação, antes do commit, não deixa o valor antigo no cache.
 */
export function watch(db) {
  db.after(['INSERT', 'UPSERT', 'UPDATE', 'DELETE'], ENTITY, () => invalidateNowAndAtEnd());
}

export function invalidateNowAndAtEnd() {
  invalidate();
  cds.context?.on?.('done', invalidate);
}
