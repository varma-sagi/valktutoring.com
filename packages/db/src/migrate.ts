import { createDbClient, runMigrations } from './client.js';

async function main() {
  const db = await createDbClient({
    pgliteDataDir: process.env.PGLITE_DATA_DIR ?? '.local-data/pglite',
  });
  try {
    const applied = await runMigrations(db);
    console.log(
      applied.length > 0
        ? `Applied migrations: ${applied.join(', ')}`
        : 'All migrations already applied.'
    );
  } finally {
    await db.close();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
