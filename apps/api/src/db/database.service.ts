import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Pool } from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { appConfig } from '../config/env';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { vector } = require('@electric-sql/pglite/vector');

export interface QueryResult<T = any> {
  rows: T[];
  rowCount: number;
}

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private pool: Pool | null = null;
  private pglite: PGlite | null = null;
  public isPgVectorEnabled = false;
  public driver: 'pglite' | 'postgres' = 'pglite';

  async onModuleInit(): Promise<void> {
    await this.init();
  }

  async init(overrideUrl?: string): Promise<void> {
    if (this.pool || this.pglite) return;

    const url = overrideUrl ?? appConfig.databaseUrl;
    if (url.startsWith('pglite://') || url === 'memory://') {
      this.driver = 'pglite';
      if (url === 'memory://') {
        this.pglite = await PGlite.create({ extensions: { vector } });
        this.logger.log('Initialized in-memory PGlite (PostgreSQL 16 + pgvector)');
      } else {
        const rawDir = url.replace('pglite://', '');
        const dataDir = path.isAbsolute(rawDir)
          ? rawDir
          : path.resolve(process.cwd(), rawDir);
        fs.mkdirSync(dataDir, { recursive: true });
        this.pglite = await PGlite.create({ dataDir, extensions: { vector } });
        this.logger.log(`Initialized PGlite at ${dataDir}`);
      }
    } else {
      this.driver = 'postgres';
      this.pool = new Pool({ connectionString: url });
      await this.pool.query('SELECT 1');
      this.logger.log('Connected to external PostgreSQL');
    }

    if (appConfig.dbAutoMigrate) {
      await this.runMigrations();
    }
    await this.detectPgVector();
  }

  async onModuleDestroy(): Promise<void> {
    await this.close();
  }

  async close(): Promise<void> {
    if (this.pool) {
      await this.pool.end();
      this.pool = null;
    }
    if (this.pglite) {
      await this.pglite.close();
      this.pglite = null;
    }
  }

  async query<T = any>(sql: string, params: any[] = []): Promise<QueryResult<T>> {
    if (this.pglite) {
      const res = await this.pglite.query<T>(sql, params);
      return { rows: res.rows, rowCount: res.affectedRows ?? res.rows.length };
    }
    if (this.pool) {
      const res = await this.pool.query<T>(sql, params);
      return { rows: res.rows, rowCount: res.rowCount ?? res.rows.length };
    }
    throw new Error('Database not initialized');
  }

  async exec(sql: string): Promise<void> {
    if (this.pglite) {
      await this.pglite.exec(sql);
      return;
    }
    if (this.pool) {
      await this.pool.query(sql);
      return;
    }
    throw new Error('Database not initialized');
  }

  async runMigrations(migrationsDir = appConfig.migrationsDir): Promise<void> {
    const resolvedDir = fs.existsSync(migrationsDir)
      ? migrationsDir
      : path.resolve(__dirname, '../../../../db/migrations');

    if (!fs.existsSync(resolvedDir)) {
      this.logger.warn(`Migrations directory not found: ${resolvedDir}`);
      return;
    }

    await this.exec(`
      CREATE TABLE IF NOT EXISTS _migrations (
        name text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      );
    `);

    const appliedRes = await this.query<{ name: string }>('SELECT name FROM _migrations');
    const applied = new Set(appliedRes.rows.map((r) => r.name));

    const files = fs
      .readdirSync(resolvedDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = fs.readFileSync(path.join(resolvedDir, file), 'utf8');
      this.logger.log(`Applying migration: ${file}`);
      await this.exec(sql);
      await this.query('INSERT INTO _migrations (name) VALUES ($1)', [file]);
    }
  }

  private async detectPgVector(): Promise<void> {
    try {
      const res = await this.query<{ ok: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM information_schema.columns
           WHERE table_name = 'text_chunks' AND column_name = 'embedding'
         ) AS ok`,
      );
      this.isPgVectorEnabled = Boolean(res.rows[0]?.ok);
      this.logger.log(`pgvector column active: ${this.isPgVectorEnabled}`);
    } catch {
      this.isPgVectorEnabled = false;
    }
  }
}
