import { runMigrations } from './index';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('Brak DATABASE_URL');
  process.exit(1);
}
runMigrations(url)
  .then(() => console.log('Migracje wykonane'))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
