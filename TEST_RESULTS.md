# Automated Test Results

Command: `npm test` (`apps/api/test/pipeline.spec.ts`)
Environment: Node.js v24.19.0, Jest + ts-jest, Supertest, in-memory PGlite (PostgreSQL 16 + pgvector).

## Summary

- **Test Suites**: 1 passed, 1 total
- **Tests**: **7 passed, 7 total**
- **Status**: PASS

## Test Cases

| Suite | Test Case | Result |
|---|---|---|
| Unit Tests | `detectFileKind identifies PDF, PNG, CSV and rejects unsupported types` | PASS |
| Unit Tests | `rule extractor extracts structured invoice JSON without inventing missing values` | PASS |
| Unit Tests | `spreadsheet extractor handles multi-row grouped invoices` | PASS |
| Unit Tests | `validation catches missing fields, negative values, and math inconsistencies` | PASS |
| Integration Tests | `rejects unauthenticated requests and allows public /api/health` | PASS |
| Integration Tests | `uploads PDF & Excel, extracts, validates, searches, cross-verifies, and handles manual correction` | PASS |
| Integration Tests | `handles corrupted PDF cleanly as FAILED and supports reprocess endpoint` | PASS |

Additional Python OCR service tests are in `services/ocr/test_ocr.py` (`pytest`).
