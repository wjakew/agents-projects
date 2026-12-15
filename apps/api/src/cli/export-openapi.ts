/**
 * Zapisuje kontrakt aplikacji (ADR-025) do pliku, z którego klient Swift generuje kod.
 * Użycie: pnpm --filter @ap/api openapi:export -- --out ../../agents-project-ios/Packages/APKit/Sources/APNetworking/openapi.json
 * Bez --out wypisuje dokument na standardowe wyjście.
 */
import { writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { buildAppOpenApi } from '../docs/openapi-app';

const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: { out: { type: 'string' } },
});
const json = `${JSON.stringify(buildAppOpenApi(), null, 2)}\n`;
if (values.out) {
  writeFileSync(values.out, json);
  console.log(`Zapisano kontrakt aplikacji: ${values.out}`);
} else {
  process.stdout.write(json);
}
