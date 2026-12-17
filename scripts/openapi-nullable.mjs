// Kontrakt opisuje pola „wartość albo null” jako anyOf: [X, {type: "null"}]. swift-openapi-generator takich
// pól nie obsługuje i po cichu je pomija, więc przed generowaniem zamieniamy je na postać, którą rozumie:
// X z typem [X, "null"] (pole opcjonalne w Swift), a dla $ref i kilku wariantów pole przestaje być wymagane.
// Użycie: node scripts/openapi-nullable.mjs openapi.json
import { readFileSync, writeFileSync } from 'node:fs';

const file = process.argv[2];
const doc = JSON.parse(readFileSync(file, 'utf8'));
let changed = 0;

const isNull = (s) => s && typeof s === 'object' && s.type === 'null' && Object.keys(s).length <= 2;

/** Schemat bez gałęzi null; `optional` mówi, że pole trzeba zdjąć z listy wymaganych. */
function unwrap(schema) {
  if (!schema || typeof schema !== 'object' || !Array.isArray(schema.anyOf)) return null;
  const rest = schema.anyOf.filter((b) => !isNull(b));
  if (rest.length === schema.anyOf.length) return null;
  changed++;
  const { anyOf, ...meta } = schema;
  if (rest.length === 1) {
    const only = rest[0];
    if (typeof only.type === 'string' && !only.$ref)
      return { schema: { ...meta, ...only, type: [only.type, 'null'] }, optional: false };
    return { schema: { ...meta, ...only }, optional: true };
  }
  return { schema: { ...meta, anyOf: rest }, optional: true };
}

function walk(node) {
  if (Array.isArray(node)) return node.forEach(walk);
  if (!node || typeof node !== 'object') return;
  if (node.properties && typeof node.properties === 'object') {
    for (const [name, prop] of Object.entries(node.properties)) {
      const r = unwrap(prop);
      if (!r) continue;
      node.properties[name] = r.schema;
      if (r.optional && Array.isArray(node.required))
        node.required = node.required.filter((n) => n !== name);
    }
  }
  if (node.items) {
    const r = unwrap(node.items);
    if (r) node.items = r.schema;
  }
  for (const v of Object.values(node)) walk(v);
}

walk(doc);
writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
console.log(`openapi-nullable: ${changed} pól „albo null” zamienionych`);
