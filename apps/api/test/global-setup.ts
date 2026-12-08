import { runMigrations } from '@ap/db';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';

declare module 'vitest' {
  export interface ProvidedContext {
    dbUrl: string;
  }
}

let container: StartedPostgreSqlContainer | undefined;

export default async function setup(project: { provide: (key: 'dbUrl', value: string) => void }) {
  container = await new PostgreSqlContainer('postgres:17-alpine').start();
  const url = container.getConnectionUri();
  await runMigrations(url);
  project.provide('dbUrl', url);
  return async () => {
    await container?.stop();
  };
}
