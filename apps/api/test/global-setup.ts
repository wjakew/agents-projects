import { runMigrations } from '@ap/db';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';

declare module 'vitest' {
  export interface ProvidedContext {
    dbUrl: string;
    redisUrl: string;
  }
}

let container: StartedPostgreSqlContainer | undefined;
let redis: StartedRedisContainer | undefined;

export default async function setup(project: {
  provide: (key: 'dbUrl' | 'redisUrl', value: string) => void;
}) {
  [container, redis] = await Promise.all([
    new PostgreSqlContainer('postgres:17-alpine').start(),
    new RedisContainer('redis:7-alpine').start(),
  ]);
  project.provide('redisUrl', redis.getConnectionUrl());
  const url = container.getConnectionUri();
  await runMigrations(url);
  project.provide('dbUrl', url);
  return async () => {
    await Promise.all([container?.stop(), redis?.stop()]);
  };
}
