// Valores fixos dos enums nos smart controls (seção 4.0).
//
// Os status e tipos são `enum` no modelo, sem tabela. Para o SmartField mostrar
// um dropdown e o texto ("Ativo" em vez de ACTIVE), cada serviço que usar enum:
//   1. expõe `entity FixedValues as projection on futebol.FixedValues`;
//   2. declara `virtual null as <campo>_text : String(60)` na projeção;
//   3. chama register(this) no init().
// Este módulo responde o READ de FixedValues a partir do cds.model e preenche
// os <campo>_text depois de cada READ.
import cds from '@sap/cds';

const TEXT_SUFFIX = '_text';

let cachedRows = null;

/** Todas as listas do modelo: [{ list, code, text }], na ordem da definição. */
export function allValues(model = cds.model) {
  if (cachedRows && model === cds.model) return cachedRows;
  const rows = [];
  const add = (list, def) => {
    for (const [name, entry] of Object.entries(def.enum)) {
      rows.push({ list, code: String(entry.val ?? name), text: entry['@title'] ?? name });
    }
  };
  for (const def of Object.values(model.definitions)) {
    if (!def.name?.startsWith('futebol.')) continue;
    const short = def.name.slice('futebol.'.length);
    if (def.kind === 'type' && def.enum) add(short, def);
    // Enum direto no campo (ex.: Settings.whoDraws): list = Entidade.campo
    if (def.kind === 'entity' && !def.query) {
      for (const e of Object.values(def.elements ?? {})) {
        if (e.enum && !e.type?.startsWith('futebol.')) add(`${short}.${e.name}`, e);
      }
    }
  }
  if (model === cds.model) cachedRows = rows;
  return rows;
}

/** Texto do valor; o próprio código se não houver @title. */
function textOf(element, code) {
  if (code == null) return null;
  for (const [name, entry] of Object.entries(element.enum ?? {})) {
    if (String(entry.val ?? name) === String(code)) return entry['@title'] ?? name;
  }
  return code;
}

/**
 * Filtro simples do $filter: só igualdades ligadas por `and`, que é o que os
 * smart controls mandam (list eq 'PlayerStatus'). Outra condição: recusa com
 * 400, para não devolver linhas erradas sem avisar.
 */
function matcher(req, where) {
  if (!where?.length) return () => true;
  const conditions = [];
  for (let i = 0; i < where.length; i += 4) {
    const [left, op, right, joiner] = where.slice(i, i + 4);
    if (!left?.ref || op !== '=' || !right || !('val' in right) || (joiner && joiner !== 'and')) {
      req.reject(400, 'FixedValues aceita só filtros por igualdade (campo eq valor)');
    }
    conditions.push([left.ref.at(-1), String(right.val)]);
  }
  return (row) => conditions.every(([field, value]) => String(row[field]) === value);
}

function readFixedValues(req) {
  const { SELECT } = req.query;
  // Leitura por chave (FixedValues(list='...',code='...')) vem no from; $filter, no where.
  const keyWhere = SELECT.from?.ref?.[0]?.where;
  const matchesKey = matcher(req, keyWhere);
  const matchesFilter = matcher(req, SELECT.where);
  let rows = allValues().filter((r) => matchesKey(r) && matchesFilter(r));
  const total = rows.length;

  // GET .../FixedValues/$count: o CAP pede uma coluna só, { count(...) as $count }.
  if (SELECT.columns?.some((c) => c.as === '$count')) return [{ $count: total }];

  // $orderby (o SmartField pede "code asc"; sem $orderby o CAP ordena pela chave).
  for (const order of [...(SELECT.orderBy ?? [])].reverse()) {
    const field = order.ref?.at(-1);
    const direction = order.sort === 'desc' ? -1 : 1;
    rows = [...rows].sort((a, b) => direction * String(a[field]).localeCompare(String(b[field]), 'pt-BR'));
  }

  const offset = SELECT.limit?.offset?.val ?? 0;
  const top = SELECT.limit?.rows?.val;
  rows = rows.slice(offset, top == null ? undefined : offset + top);
  if (SELECT.one || keyWhere) return rows[0] ?? null;
  if (SELECT.count) rows.$count = total;
  return rows;
}

/** Campos com enum que têm o <campo>_text na entidade do serviço. */
function textFields(entity) {
  return Object.values(entity.elements)
    .filter((e) => e.name.endsWith(TEXT_SUFFIX) && e.virtual)
    .map((e) => entity.elements[e.name.slice(0, -TEXT_SUFFIX.length)])
    .filter((source) => source?.enum);
}

export function register(srv) {
  const { FixedValues } = srv.entities;
  if (FixedValues) srv.on('READ', FixedValues, readFixedValues);

  for (const entity of Object.values(srv.entities)) {
    const fields = textFields(entity);
    if (!fields.length) continue;

    // Pediu só o texto ($select=status_text)? Busca também o código, senão não há o que traduzir.
    srv.before('READ', entity, (req) => {
      const columns = req.query.SELECT.columns;
      if (!columns || columns.some((c) => c === '*')) return;
      const names = new Set(columns.map((c) => c.ref?.at(-1)));
      for (const f of fields) {
        if (names.has(f.name + TEXT_SUFFIX) && !names.has(f.name)) columns.push({ ref: [f.name] });
      }
    });

    srv.after('READ', entity, (result, req) => {
      const columns = req.query.SELECT.columns;
      const wanted = fields.filter(
        (f) => !columns || columns.some((c) => c === '*' || c.ref?.at(-1) === f.name + TEXT_SUFFIX),
      );
      for (const row of [result].flat()) {
        if (!row) continue;
        for (const f of wanted) if (f.name in row) row[f.name + TEXT_SUFFIX] = textOf(f, row[f.name]);
      }
    });
  }
}
