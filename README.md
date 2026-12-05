# AI-Powered Document Intelligence System

End-to-end system for ingesting financial documents (**PDF, JPG, PNG, TIFF, XLSX, XLS, CSV**), extracting structured invoice JSON without hallucinating missing values, validating financial calculations & duplicates, running **PDF↔PDF and PDF↔Excel cross-verification**, and searching documents via **keyword + semantic vector search**.

## Quick Start (Zero-Install Node-Only Mode — Windows / macOS / Linux)

Requires only **Node.js >= 20** (no Docker, Postgres, Redis, or Python required):

```bash
npm install
npm run dev
```

- **Web UI**: http://localhost:3000
- **Backend API**: http://localhost:4000/api/health
- **Database**: Embedded PostgreSQL 16 + `pgvector` via PGlite (`data/pgdata`)
- **AI Models (optional)**: If [Ollama](https://ollama.com) is running locally with `qwen2.5:7b` and `nomic-embed-text`, it is used automatically; otherwise the system falls back cleanly to deterministic rule-based extraction and local semantic hashing vectors.

```bash
# Optional: pull local Ollama models
ollama pull qwen2.5:7b
ollama pull nomic-embed-text
```

## Full Stack Mode (Docker Compose: PostgreSQL + pgvector, Redis/BullMQ, Python FastAPI OCR)

```bash
cp .env.example .env
# Edit .env: set DATABASE_URL=postgres://..., QUEUE_MODE=bullmq, OCR_MODE=http
docker compose up --build
```

## Running Tests & Evaluation

```bash
# Automated unit + integration + API tests (Jest)
npm test

# Generate labeled dataset & run measured evaluation report (writes EVALUATION.md)
npm run eval
```

## Key API Endpoints

All endpoints (except `/api/health`) require `x-api-key: <API_KEY>` (default `dev-local-key-change-me`).

| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/api/documents` | Upload multiple files (`multipart/form-data`, field `files`) |
| `GET` | `/api/documents` | List documents with status/type/keyword filters |
| `GET` | `/api/documents/:id` | Document details, pages, invoices, jobs, events |
| `GET` | `/api/documents/:id/events` | Server-Sent Events live progress stream |
| `POST` | `/api/documents/:id/reprocess` | Re-run a failed or completed job |
| `GET` | `/api/invoices/:id` | Extracted invoice, line items, validation issues, audit log |
| `PATCH` | `/api/invoices/:id` | Save manual corrections (audited + re-validated) |
| `GET` | `/api/review-queue` | Invoices flagged `NEEDS_REVIEW` |
| `GET` | `/api/search?q=&mode=hybrid` | Keyword, semantic, or hybrid search |
| `POST` | `/api/cross-verify` | Run PDF↔PDF and PDF↔Excel cross-verification |
| `GET` | `/api/metrics` | System processing & validation metrics |

## Documentation

- [Architecture & Database Schema](docs/ARCHITECTURE.md)
- [Evaluation Report](EVALUATION.md)
- [AI Prompts & Disclosure](AI_DISCLOSURE.md)
