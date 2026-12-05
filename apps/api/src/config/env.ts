import * as path from 'node:path';
import * as fs from 'node:fs';
import * as dotenv from 'dotenv';

// Load root .env if present
const candidateEnvPaths = [
  path.resolve(process.cwd(), '.env'),
  path.resolve(process.cwd(), '../../.env'),
  path.resolve(__dirname, '../../../../.env'),
];
for (const envPath of candidateEnvPaths) {
  if (fs.existsSync(envPath)) {
    dotenv.config({ path: envPath });
    break;
  }
}

function intEnv(key: string, fallback: number): number {
  const v = process.env[key];
  if (!v) return fallback;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

function floatEnv(key: string, fallback: number): number {
  const v = process.env[key];
  if (!v) return fallback;
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
}

function boolEnv(key: string, fallback: boolean): boolean {
  const v = process.env[key];
  if (!v) return fallback;
  return v.toLowerCase() === 'true' || v === '1';
}

export const appConfig = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: intEnv('API_PORT', 4000),
  apiKeys: (process.env.API_KEYS || 'dev-local-key-change-me')
    .split(',')
    .map((k) => k.trim())
    .filter(Boolean),
  corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:3000',
  rateLimitTtlMs: intEnv('RATE_LIMIT_TTL_MS', 60000),
  rateLimitMax: intEnv('RATE_LIMIT_MAX', 300),
  uploadRateLimitMax: intEnv('UPLOAD_RATE_LIMIT_MAX', 30),

  databaseUrl: process.env.DATABASE_URL || 'pglite://../../data/pgdata',
  dbAutoMigrate: boolEnv('DB_AUTO_MIGRATE', true),
  migrationsDir: path.resolve(
    process.cwd(),
    process.env.MIGRATIONS_DIR || '../../db/migrations',
  ),

  queueMode: (process.env.QUEUE_MODE || 'inprocess') as 'inprocess' | 'bullmq',
  redisUrl: process.env.REDIS_URL || 'redis://localhost:6379',
  runWorkerInApi: boolEnv('RUN_WORKER_IN_API', true),
  workerConcurrency: intEnv('WORKER_CONCURRENCY', 2),
  jobAttempts: intEnv('JOB_ATTEMPTS', 3),
  jobBackoffMs: intEnv('JOB_BACKOFF_MS', 3000),

  storageDir: path.resolve(
    process.cwd(),
    process.env.STORAGE_DIR || '../../data/uploads',
  ),
  maxUploadMb: intEnv('MAX_UPLOAD_MB', 250),
  maxFilesPerUpload: intEnv('MAX_FILES_PER_UPLOAD', 50),

  ocrMode: (process.env.OCR_MODE || 'local') as 'local' | 'http',
  ocrServiceUrl: process.env.OCR_SERVICE_URL || 'http://localhost:8001',
  ocrPageBatch: intEnv('OCR_PAGE_BATCH', 25),
  ocrConcurrency: intEnv('OCR_CONCURRENCY', 4),
  ocrTimeoutMs: intEnv('OCR_TIMEOUT_MS', 600000),
  ocrLang: process.env.OCR_LANG || 'eng',

  llmProvider: (process.env.LLM_PROVIDER || 'ollama') as
    | 'ollama'
    | 'gemini'
    | 'openai'
    | 'rules'
    | 'none',
  llmConcurrency: intEnv('LLM_CONCURRENCY', 2),
  llmTimeoutMs: intEnv('LLM_TIMEOUT_MS', 120000),
  llmMaxInputChars: intEnv('LLM_MAX_INPUT_CHARS', 14000),
  ollamaUrl: process.env.OLLAMA_URL || 'http://localhost:11434',
  ollamaModel: process.env.OLLAMA_MODEL || 'qwen2.5:7b',
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  geminiModel: process.env.GEMINI_MODEL || 'gemini-2.0-flash',
  openaiApiKey: process.env.OPENAI_API_KEY || '',
  openaiModel: process.env.OPENAI_MODEL || 'gpt-4o-mini',
  openaiBaseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',

  embedProvider: (process.env.EMBED_PROVIDER || 'ollama') as
    | 'ollama'
    | 'gemini'
    | 'openai'
    | 'local'
    | 'none',
  ollamaEmbedModel: process.env.OLLAMA_EMBED_MODEL || 'nomic-embed-text',
  geminiEmbedModel: process.env.GEMINI_EMBED_MODEL || 'text-embedding-004',
  openaiEmbedModel: process.env.OPENAI_EMBED_MODEL || 'text-embedding-3-small',
  embedDim: intEnv('EMBED_DIM', 768),

  reviewConfidenceThreshold: floatEnv('REVIEW_CONFIDENCE_THRESHOLD', 0.6),
  ocrConfidenceThreshold: floatEnv('OCR_CONFIDENCE_THRESHOLD', 60),
  amountTolerance: floatEnv('AMOUNT_TOLERANCE', 0.01),
  maxTaxRate: floatEnv('MAX_TAX_RATE', 0.3),
  dateOrder: (process.env.DATE_ORDER || 'DMY') as 'DMY' | 'MDY',
};
