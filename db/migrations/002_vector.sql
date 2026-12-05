-- 002_vector.sql : optional pgvector support.
-- If the extension is not installed (e.g. plain PostgreSQL on Windows), the
-- migration still succeeds and the API falls back to embedding_arr (real[])
-- with in-application cosine similarity.
DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS vector;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pgvector not available (%): semantic search uses the real[] fallback', SQLERRM;
  END;

  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'vector') THEN
    EXECUTE 'ALTER TABLE text_chunks ADD COLUMN IF NOT EXISTS embedding vector(768)';
    EXECUTE 'CREATE INDEX IF NOT EXISTS text_chunks_embedding_hnsw ON text_chunks USING hnsw (embedding vector_cosine_ops)';
  END IF;
END
$$;
