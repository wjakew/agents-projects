import { randomUUID } from 'node:crypto';
import { hashKey, newKey } from './clients';

/*
 * node dist/cli.js client:create "<nazwa>"
 * Wypisuje nowy klucz (tylko raz, do przekazania instancji) i wpis do pliku klientów (PUSH_CLIENTS_FILE).
 */
function main(argv: string[]) {
  const [cmd, ...rest] = argv;
  const name = rest.join(' ').trim();
  if (cmd !== 'client:create' || !name) {
    console.error('Użycie: node dist/cli.js client:create "<nazwa klienta>"');
    process.exit(2);
  }
  const pepper = process.env.PUSH_KEY_PEPPER;
  if (!pepper || pepper.length < 32) {
    console.error('Ustaw PUSH_KEY_PEPPER (co najmniej 32 znaki), ten sam co w przekaźniku.');
    process.exit(2);
  }
  const key = newKey();
  const entry = { id: randomUUID(), name, keyHash: hashKey(pepper, key), enabled: true, ratePerMinute: 600 };
  console.log(`Klucz klienta (pokazywany tylko raz, przekaż go administratorowi instancji):\n\n  ${key}\n`);
  console.log(`Dopisz do pliku klientów (PUSH_CLIENTS_FILE) i wyślij SIGHUP albo zrestartuj przekaźnik:\n`);
  console.log(JSON.stringify(entry, null, 2));
}

main(process.argv.slice(2));
