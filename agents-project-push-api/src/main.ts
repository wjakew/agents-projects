import { ApnsClient } from './apns';
import { buildApp } from './app';
import { ClientRegistry } from './clients';
import { loadConfig } from './config';

async function main() {
  const cfg = loadConfig();
  const clients = new ClientRegistry(cfg.pepper, cfg.clientsFile);
  const apns = new ApnsClient(cfg.apnsOrigin);
  const app = buildApp({ apns, creds: cfg.apns, clients, logger: true });

  process.on('SIGHUP', () => {
    try {
      app.log.info({ clients: clients.reload() }, 'clients.reloaded');
    } catch (e) {
      app.log.error({ err: (e as Error).message }, 'clients.reload_failed');
    }
  });
  const stop = async () => {
    await app.close();
    apns.close();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);

  await app.listen({ port: cfg.port, host: cfg.host });
  app.log.info({ clients: clients.size, bundleId: cfg.apns.bundleId }, 'relay.started');
}

main().catch((e) => {
  console.error((e as Error).message);
  process.exit(1);
});
