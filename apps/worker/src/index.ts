import { createDbClient, runMigrations } from '@tutoring/db';
import { createPlatformAdapters } from '@tutoring/adapters';
import { processNextJob } from './processor.js';

export * from './processor.js';

const isDirect = process.argv[1]?.endsWith('index.ts') || process.argv[1]?.endsWith('index.js');
if (isDirect) {
  (async () => {
    const adapters = createPlatformAdapters();
    const db = await createDbClient({
      pgliteDataDir: process.env.PGLITE_DATA_DIR ?? '.local-data/pglite',
    });
    await runMigrations(db);

    const pollMs = Number(process.env.WORKER_POLL_MS ?? 2000);
    console.log(`Lumina Background Worker started (poll=${pollMs}ms)`);

    let running = true;
    const shutdown = async () => {
      running = false;
      await db.close();
      process.exit(0);
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);

    while (running) {
      const res = await processNextJob(db, adapters);
      if (res.processed) {
        console.log(
          JSON.stringify({
            level: res.status === 'COMPLETED' ? 'info' : 'error',
            event: 'worker_job_processed',
            ...res,
          })
        );
      } else {
        await new Promise((r) => setTimeout(r, pollMs));
      }
    }
  })().catch((err) => {
    console.error('Worker fatal error:', err);
    process.exit(1);
  });
}
