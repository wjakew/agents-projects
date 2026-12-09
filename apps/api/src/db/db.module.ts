import { createDb, type Db } from '@ap/db';
import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { type AppConfig, CONFIG, loadConfig } from '../config';

export const DB = Symbol('DB');
export const InjectDb = () => Inject(DB);
export const POOL = Symbol('POOL');
type Pool = ReturnType<typeof createDb>['pool'];

@Injectable()
class PoolCloser implements OnApplicationShutdown {
  constructor(@Inject(POOL) private readonly pool: Pool) {}
  async onApplicationShutdown() {
    await this.pool.end();
  }
}

@Global()
@Module({
  providers: [
    { provide: CONFIG, useFactory: () => loadConfig() },
    {
      provide: 'DB_HANDLE',
      inject: [CONFIG],
      useFactory: (cfg: AppConfig) => createDb(cfg.DATABASE_URL),
    },
    { provide: DB, inject: ['DB_HANDLE'], useFactory: (h: { db: Db }) => h.db },
    { provide: POOL, inject: ['DB_HANDLE'], useFactory: (h: { pool: Pool }) => h.pool },
    PoolCloser,
  ],
  exports: [CONFIG, DB, POOL],
})
export class DbModule {}
