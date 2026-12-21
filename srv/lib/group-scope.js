// Isolamento entre grupos (multi-grupo, seção 11.3 da especificação; #48).
//
// Toda entidade de dados do grupo tem a coluna group_ID (aspect grouped no
// db/schema.cds). Em vez de cada consulta filtrar à mão (e um esquecimento
// mostrar dados de outro grupo), um handler no cds.db faz isso para todas:
//
// - leitura, atualização e exclusão ganham "where group_ID = <grupo atual>";
// - inclusão recebe o group_ID do grupo atual (inclusive nos filhos de uma
//   inclusão em cascata) e é recusada se vier com outro grupo;
// - inclusão e atualização que apontam para um registro de outro grupo
//   (ex.: cobrança com o player_ID de alguém de outro grupo) são recusadas,
//   senão um join pelo caminho (player.fullName) mostraria o dado alheio.
//
// O grupo atual vem, nesta ordem, de forGroup()/allGroups() (jobs, seed, login)
// ou do usuário da request (req.user.attr.group, preenchido em auth.js).
// Sem grupo, a consulta a dado de grupo falha (falha fechada): nunca devolve
// "todos os grupos" por engano. Quem precisa de todos pede allGroups().
import { AsyncLocalStorage } from 'node:async_hooks';
import cds from '@sap/cds';

const { SELECT } = cds.ql;
const scope = new AsyncLocalStorage();
const LOG = cds.log('group-scope');

// Nos testes, o código fora de request (preparar dados, chamar uma função da
// srv/lib direto) roda no grupo de teste, criado pelo seed (srv/server.js).
// Request HTTP nunca usa esse atalho, nem nos testes: lá vale a mesma regra de
// produção (sem grupo, falha), para os testes pegarem o código que esquece o grupo.
export const TEST_GROUP = '00000000-0000-4000-8000-000000000001';
const testFallback = () => cds.env.profiles?.includes('test') && !cds.context?.http;

/** Roda fn no grupo indicado (jobs, seed, depois de achar o grupo no login). */
// O `await` dentro do run é necessário: uma consulta do CAP (SELECT, INSERT...)
// só executa quando alguém faz await nela. Sem ele, fn devolveria a consulta e
// ela rodaria depois, fora do grupo.
export function forGroup(groupId, fn) {
  if (!groupId) throw new Error('forGroup sem grupo');
  return scope.run({ group: groupId }, async () => await fn());
}

/** Roda fn sem filtro de grupo: só para código de sistema que precisa de vários grupos. */
export function allGroups(fn) {
  return scope.run({ all: true }, async () => await fn());
}

/** Grupo atual, ou null. */
export function currentGroup() {
  const store = scope.getStore();
  if (store?.all) return null;
  if (store?.group) return store.group;
  const fromUser = cds.context?.user?.attr?.group;
  if (fromUser) return fromUser;
  return testFallback() ? TEST_GROUP : null;
}

const isAll = () => !!scope.getStore()?.all;

/** A entidade tem dados de grupo? (tabela, view ou projeção com group_ID) */
export const isGrouped = (entity) => !!entity?.elements?.group_ID;

/** Entidade de onde a projeção (ou view simples) lê, até a tabela. */
export function baseOf(entity) {
  const defs = cds.model?.definitions ?? {};
  let current = entity;
  for (let i = 0; i < 10 && current; i++) {
    const from = current.query?.SELECT?.from ?? current.projection?.from;
    const name = from?.ref?.[0];
    const next = typeof name === 'string' ? defs[name] : name?.id && defs[name.id];
    if (!next) return current;
    current = next;
  }
  return current;
}

/**
 * Projeção que lê de uma tabela de grupo mas não leva o group_ID não teria
 * como ser filtrada: lista as entidades nessa situação (o teste confere que
 * não há nenhuma, e o handler recusa a consulta).
 */
export function unscopableEntities(model = cds.model) {
  return Object.values(model.definitions)
    .filter((d) => d.kind === 'entity' && !isGrouped(d) && isGrouped(baseOf(d)))
    .map((d) => d.name);
}

function groupOrFail(target) {
  const group = currentGroup();
  if (group) return group;
  const error = new Error(`Acesso a ${target.name} sem grupo atual (use forGroup ou allGroups)`);
  LOG.error(error.message);
  throw error;
}

/** Associações gerenciadas da entidade para outra entidade de grupo: [{ fk, target }]. */
function groupedRefs(entity) {
  const refs = [];
  for (const e of Object.values(entity.elements)) {
    if (!e.isAssociation || e.isComposition || e.on || e.name === 'group') continue;
    const target = e._target;
    if (!isGrouped(target) || !e.keys?.length) continue;
    refs.push({ name: e.name, fk: `${e.name}_${e.keys[0].ref[0]}`, key: e.keys[0].ref[0], target: target.name });
  }
  return refs;
}

/**
 * Preenche o group_ID nas linhas (e nos filhos das composições) e recusa linha
 * de outro grupo. Junta os IDs referenciados por associação, por entidade alvo.
 */
function stamp(entity, rows, group, refs) {
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    if (isGrouped(entity)) {
      if (row.group_ID != null && row.group_ID !== group) throw groupError();
      if (row.group && typeof row.group === 'object' && row.group.ID !== group) throw groupError();
      delete row.group;
      row.group_ID = group;
      // Registro que nasce neste mesmo comando (pai de uma inclusão em cascata):
      // o filho aponta para ele, que ainda não está no banco.
      const key = Object.values(entity.elements).find((e) => e.key && !e.isAssociation)?.name;
      if (key && row[key] != null) ((refs[`new:${entity.name}`] ??= new Set())).add(row[key]);
      for (const r of groupedRefs(entity)) {
        const value = row[r.fk] ?? (row[r.name]?.[r.key] || null);
        if (value != null) ((refs[r.target] ??= { key: r.key, ids: new Set() }).ids).add(value);
      }
    }
    for (const e of Object.values(entity.elements)) {
      if (!e.isComposition || row[e.name] == null) continue;
      stamp(e._target, [row[e.name]].flat(), group, refs);
    }
  }
}

const groupError = () => Object.assign(new Error('Registro de outro grupo'), { code: 'GROUP_MISMATCH', statusCode: 404 });

/** Confere que todo ID referenciado existe no grupo atual (a leitura já é filtrada). */
async function checkRefs(tx, refs) {
  for (const [target, ref] of Object.entries(refs)) {
    if (target.startsWith('new:')) continue;
    const { key, ids } = ref;
    const created = refs[`new:${target}`];
    const list = [...ids].filter((id) => !created?.has(id));
    if (!list.length) continue;
    const found = await tx.run(SELECT.from(target).columns(key).where({ [key]: { in: list } }));
    if (found.length !== list.length) {
      const missing = list.filter((id) => !found.some((f) => f[key] === id));
      throw Object.assign(new Error(`Registro não encontrado: ${target.split('.').pop()} ${missing[0]}`), {
        code: 'GROUP_MISMATCH',
        statusCode: 404,
      });
    }
  }
}

/** Liga o filtro no cds.db. Chamado uma vez, no bootstrap (srv/server.js). */
export function enable(db = cds.db) {
  // function, e não arrow: `this` é a transação, que enxerga o que ela já gravou.
  db.before('*', async function (req) {
    const target = req.target;
    if (!target || isAll()) return;
    if (!isGrouped(target)) {
      if (target.query || target.projection) {
        if (isGrouped(baseOf(target))) throw new Error(`${target.name} lê dados de grupo sem o group_ID: inclua o group na projeção`);
      }
      return;
    }
    const q = req.query;
    if (!q || typeof q !== 'object') return;
    const group = groupOrFail(target);

    if (q.SELECT || q.DELETE) {
      q.where({ group_ID: group });
    } else if (q.UPDATE) {
      q.where({ group_ID: group });
      const refs = {};
      const data = q.UPDATE.data ?? q.UPDATE.with;
      if (data && typeof data === 'object') {
        if ('group_ID' in data && data.group_ID !== group) throw groupError();
        // Só os valores simples: expressões (contador + 1) não apontam para registro.
        const plain = Object.fromEntries(Object.entries(data).filter(([, v]) => v === null || typeof v !== 'object' || Array.isArray(v) || !('ref' in v || 'func' in v || 'xpr' in v || 'val' in v)));
        stamp(target, [plain], group, refs);
        delete plain.group_ID;
        for (const e of Object.values(target.elements)) {
          if (e.isComposition && Array.isArray(data[e.name])) stamp(e._target, data[e.name], group, refs);
        }
      }
      await checkRefs(this, refs);
    } else if (q.INSERT || q.UPSERT) {
      const insert = q.INSERT ?? q.UPSERT;
      if (insert.as) throw new Error('INSERT ... AS SELECT em dado de grupo não é suportado pelo group-scope');
      if (insert.rows || insert.values) {
        // Colunas + valores: acrescenta a coluna group_ID.
        const columns = insert.columns ?? [];
        const index = columns.indexOf('group_ID');
        const rows = insert.rows ?? [insert.values];
        if (index >= 0) {
          if (rows.some((r) => r[index] !== group)) throw groupError();
        } else {
          columns.push('group_ID');
          insert.columns = columns;
          for (const r of rows) r.push(group);
        }
        return;
      }
      // Carimba no próprio objeto, como o CAP faz com createdAt e os IDs: quem
      // reaproveita o objeto em outro grupo precisa passar uma cópia (seed.js).
      const refs = {};
      stamp(target, [insert.entries ?? []].flat(), group, refs);
      await checkRefs(this, refs);
    }
  });
}
