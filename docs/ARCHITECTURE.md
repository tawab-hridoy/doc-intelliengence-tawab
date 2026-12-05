# Architecture & Database Schema

## System Architecture

```mermaid
flowchart LR
  UI["Next.js 15 Web UI<br/>(apps/web)"] -->|"REST + Proxy (x-api-key)"| API["NestJS REST API<br/>(apps/api)"]
  API --> PG[("PostgreSQL 16 + pgvector<br/>(PGlite embedded or external PG)")]
  API --> FS[("File Storage<br/>(data/uploads)")]
  API -->|"enqueue job"| Q["Job Queue<br/>(In-Process or Redis/BullMQ)"]
  Q --> W["Background Worker<br/>(PipelineService)"]
  W -->|"OCR_MODE=local"| LOCAL["Node Pipeline<br/>(pdf-parse, jimp, tesseract.js, xlsx)"]
  W -->|"OCR_MODE=http"| PY["Python OCR Service<br/>(FastAPI, PyMuPDF, OpenCV, Tesseract, pandas)"]
  W -->|"Structured JSON + Embeddings"| LLM["LLM & Embedding Provider<br/>(Ollama / Gemini / OpenAI + Rule Fallback)"]
  W --> PG
```

## Database Schema

Defined in `db/migrations/001_init.sql` and `db/migrations/002_vector.sql`:

- `documents`: file metadata, SHA-256 deduplication hash, MIME type, source type (`digital_pdf`, `scanned_pdf`, `mixed_pdf`, `image`, `spreadsheet`, `csv`), status (`QUEUED`, `PROCESSING`, `COMPLETED`, `NEEDS_REVIEW`, `FAILED`), page count, progress, processing duration.
- `document_pages`: per-page / per-sheet extracted text, extraction method (`text`, `ocr`, `sheet`, `failed`), OCR confidence score.
- `processing_jobs`: background job lifecycle, retries, attempts, stage, error trace.
- `processing_events`: append-only event log powering live progress and auditability.
- `invoices`: structured financial extraction (`invoice_number`, `invoice_date`, `supplier_name`, `customer_name`, `subtotal`, `tax`, `total`, `currency`), per-field confidence and source attribution, `review_status`, and generated `tsvector` full-text index.
- `line_items`: normalized invoice line items (`description`, `quantity`, `unit_price`, `amount`).
- `validation_issues`: rule violations (`missing_required_field`, `negative_amount`, `line_item_math_mismatch`, `line_items_subtotal_mismatch`, `subtotal_tax_total_mismatch`, `unusual_tax_rate`, `duplicate_invoice`, `duplicate_file`, `low_ocr_confidence`, `low_field_confidence`).
- `corrections`: immutable audit log of every manual edit made by a reviewer.
- `text_chunks`: chunked document text + invoice summaries with `tsvector` (keyword) and `vector(768)` HNSW index / `real[]` fallback (semantic search).
- `cross_checks`: PDF↔PDF and PDF↔Excel cross-verification results with exact field-level differences.

## Design Decisions

1. **Zero-Install Mode + Full Docker Mode**: Out of the box, the system runs in pure Node.js using `@electric-sql/pglite` (real PostgreSQL 16 + `pgvector` in WASM), an in-process async job queue, and pure-JS PDF/OCR/Excel parsers. Switching 3 environment variables (`DATABASE_URL`, `QUEUE_MODE=bullmq`, `OCR_MODE=http`) seamlessly switches to external PostgreSQL, Redis/BullMQ workers, and the Python FastAPI OCR microservice.
2. **Never-Hallucinate Extraction**: The LLM prompt and JSON schema explicitly require `null` for missing/uncertain values, and every field is cross-checked against a deterministic rule-based extractor.
3. **Security**: Magic-byte file inspection, upload size/count limits, path-traversal protection, Helmet headers, global rate limiting (`@nestjs/throttler`), API key authentication (`ApiKeyGuard`), server-side API proxy in Next.js so keys never reach the browser, and parameterized SQL queries.
