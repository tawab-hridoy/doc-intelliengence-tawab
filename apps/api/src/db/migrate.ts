import { DatabaseService } from './database.service';

async function main() {
  const db = new DatabaseService();
  await db.init();
  await db.runMigrations();
  console.log(`Migrations complete (driver=${db.driver}, pgvector=${db.isPgVectorEnabled})`);
  await db.close();
}

main().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
