-- 001_init.sql : core schema for the Document Intelligence System
-- gen_random_uuid() is built into PostgreSQL >= 13.

CREATE TABLE IF NOT EXISTS documents (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  original_name   text        NOT NULL,
  storage_key     text        NOT NULL,          -- relative path inside STORAGE_DIR
  mime_type       text        NOT NULL,
  file_kind       text        NOT NULL CHECK (file_kind IN ('pdf','png','jpeg','tiff','xlsx','xls','csv')),
  sha256          char(64)    NOT NULL,
  size_bytes      bigint      NOT NULL CHECK (size_bytes >= 0),
  status          text        NOT NULL DEFAULT 'QUEUED'
                  CHECK (status IN ('QUEUED','PROCESSING','COMPLETED','NEEDS_REVIEW','FAILED')),
  source_type     text        CHECK (source_type IN ('digital_pdf','scanned_pdf','mixed_pdf','image','spreadsheet','csv')),
  page_count      integer,
  progress        real        NOT NULL DEFAULT 0,
  error           text,
  duplicate_of    uuid        REFERENCES documents(id) ON DELETE SET NULL,
  avg_ocr_confidence real,
  processing_ms   integer,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  processed_at    timestamptz
);
CREATE INDEX IF NOT EXISTS documents_sha256_idx     ON documents (sha256);
CREATE INDEX IF NOT EXISTS documents_status_idx     ON documents (status);
CREATE INDEX IF NOT EXISTS documents_created_at_idx ON documents (created_at DESC);

CREATE TABLE IF NOT EXISTS document_pages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id     uuid        NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  page_no         integer     NOT NULL,           -- 1-based page / frame / sheet index
  sheet_name      text,
  method          text        NOT NULL CHECK (method IN ('text','ocr','sheet','failed')),
  text            text        NOT NULL DEFAULT '',
  ocr_confidence  real,                            -- 0..100 (tesseract mean word confidence)
  error           text,
  UNIQUE (document_id, page_no)
);

CREATE TABLE IF NOT EXISTS processing_jobs (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id     uuid        NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  queue_job_id    text,
  trigger         text        NOT NULL DEFAULT 'upload' CHECK (trigger IN ('upload','reprocess','retry','recovery')),
  stage           text        NOT NULL DEFAULT 'queued',
  status          text        NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','active','completed','failed')),
  attempts        integer     NOT NULL DEFAULT 0,
  progress        real        NOT NULL DEFAULT 0,
  error           text,
  created_at      timestamptz NOT NULL DEFAULT now(),
  started_at      timestamptz,
  finished_at     timestamptz
);
CREATE INDEX IF NOT EXISTS processing_jobs_doc_idx    ON processing_jobs (document_id, created_at DESC);
CREATE INDEX IF NOT EXISTS processing_jobs_status_idx ON processing_jobs (status);

CREATE TABLE IF NOT EXISTS processing_events (
  id              bigserial PRIMARY KEY,
  document_id     uuid        NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  job_id          uuid        REFERENCES processing_jobs(id) ON DELETE SET NULL,
  level           text        NOT NULL DEFAULT 'info' CHECK (level IN ('info','warn','error')),
  event           text        NOT NULL,
  data            jsonb       NOT NULL DEFAULT '{}'::jsonb,
  at              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS processing_events_doc_idx ON processing_events (document_id, id);

CREATE TABLE IF NOT EXISTS invoices (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id      uuid        NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  seq              integer     NOT NULL DEFAULT 1,  -- order inside the document
  invoice_number   text,
  invoice_date     date,
  supplier_name    text,
  customer_name    text,
  subtotal         numeric(18,2),
  tax              numeric(18,2),
  total            numeric(18,2),
  currency         char(3),
  field_confidence jsonb       NOT NULL DEFAULT '{}'::jsonb,
  field_sources    jsonb       NOT NULL DEFAULT '{}'::jsonb,
  extraction_method text       NOT NULL DEFAULT 'rules',
  raw_extraction   jsonb       NOT NULL DEFAULT '{}'::jsonb,
  review_status    text        NOT NULL DEFAULT 'AUTO_APPROVED'
                   CHECK (review_status IN ('AUTO_APPROVED','NEEDS_REVIEW','APPROVED','REJECTED')),
  page_from        integer,
  page_to          integer,
  sheet_name       text,
  source_rows      text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  search_tsv       tsvector GENERATED ALWAYS AS (
                     to_tsvector('simple', coalesce(invoice_number,'') || ' ' || coalesce(supplier_name,'') || ' ' || coalesce(customer_name,''))
                   ) STORED
);
CREATE INDEX IF NOT EXISTS invoices_doc_idx       ON invoices (document_id, seq);
CREATE INDEX IF NOT EXISTS invoices_dup_idx       ON invoices (lower(supplier_name), invoice_number);
CREATE INDEX IF NOT EXISTS invoices_number_idx    ON invoices (upper(regexp_replace(coalesce(invoice_number,''), '[^A-Za-z0-9]', '', 'g')));
CREATE INDEX IF NOT EXISTS invoices_review_idx    ON invoices (review_status);
CREATE INDEX IF NOT EXISTS invoices_date_idx      ON invoices (invoice_date);
CREATE INDEX IF NOT EXISTS invoices_total_idx     ON invoices (total);
CREATE INDEX IF NOT EXISTS invoices_search_idx    ON invoices USING gin (search_tsv);

CREATE TABLE IF NOT EXISTS line_items (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id      uuid        NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  position        integer     NOT NULL,
  description     text,
  quantity        numeric(18,4),
  unit_price      numeric(18,4),
  amount          numeric(18,2)
);
CREATE INDEX IF NOT EXISTS line_items_invoice_idx ON line_items (invoice_id, position);

CREATE TABLE IF NOT EXISTS validation_issues (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id     uuid        NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  invoice_id      uuid        REFERENCES invoices(id) ON DELETE CASCADE,
  rule            text        NOT NULL,
  severity        text        NOT NULL CHECK (severity IN ('error','warning')),
  field           text,
  message         text        NOT NULL,
  details         jsonb       NOT NULL DEFAULT '{}'::jsonb,
  resolved        boolean     NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS validation_issues_invoice_idx ON validation_issues (invoice_id);
CREATE INDEX IF NOT EXISTS validation_issues_doc_idx     ON validation_issues (document_id);
CREATE INDEX IF NOT EXISTS validation_issues_rule_idx    ON validation_issues (rule) WHERE NOT resolved;

CREATE TABLE IF NOT EXISTS corrections (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_id      uuid        NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  field           text        NOT NULL,
  old_value       text,
  new_value       text,
  corrected_by    text        NOT NULL DEFAULT 'reviewer',
  reason          text,
  at              timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS corrections_invoice_idx ON corrections (invoice_id, at DESC);

CREATE TABLE IF NOT EXISTS text_chunks (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id     uuid        NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  invoice_id      uuid        REFERENCES invoices(id) ON DELETE CASCADE,
  page_no         integer,
  chunk_index     integer     NOT NULL,
  kind            text        NOT NULL DEFAULT 'page' CHECK (kind IN ('page','invoice_summary')),
  content         text        NOT NULL,
  embedding_arr   real[],                          -- fallback storage when pgvector is unavailable
  tsv             tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED
);
CREATE INDEX IF NOT EXISTS text_chunks_doc_idx ON text_chunks (document_id, chunk_index);
CREATE INDEX IF NOT EXISTS text_chunks_tsv_idx ON text_chunks USING gin (tsv);

CREATE TABLE IF NOT EXISTS cross_checks (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  invoice_a       uuid        NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  invoice_b       uuid        NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  document_a      uuid        NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  document_b      uuid        NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  kind            text        NOT NULL,            -- e.g. pdf-pdf, pdf-excel, pdf-image
  match_key       text        NOT NULL,
  match_score     real        NOT NULL,
  status          text        NOT NULL CHECK (status IN ('match','mismatch')),
  differences     jsonb       NOT NULL DEFAULT '[]'::jsonb,
  created_at      timestamptz NOT NULL DEFAULT now(),
  UNIQUE (invoice_a, invoice_b)
);
CREATE INDEX IF NOT EXISTS cross_checks_docs_idx ON cross_checks (document_a, document_b);
