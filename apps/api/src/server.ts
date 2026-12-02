import { createDbClient, seedDatabase } from '@tutoring/db';
import { createPlatformAdapters } from '@tutoring/adapters';
import { buildApiServer } from './app.js';

async function main() {
  const adapters = createPlatformAdapters();
  const db = await createDbClient({
    pgliteDataDir: process.env.PGLITE_DATA_DIR ?? '.local-data/pglite',
  });

  // In development, auto-run migrations and seed demo accounts if DB is fresh
  if (adapters.config.nodeEnv !== 'production') {
    await seedDatabase(db);
  }

  const app = await buildApiServer({ db, adapters, logger: true });
  const port = Number(process.env.PORT ?? 4000);
  const host = process.env.HOST ?? '0.0.0.0';

  await app.listen({ port, host });
  console.log(`VALK API (Value-Added Learning for Kids) listening on http://${host}:${port}`);

  const shutdown = async () => {
    await app.close();
    await db.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('Failed to start API server:', err);
  process.exit(1);
});
