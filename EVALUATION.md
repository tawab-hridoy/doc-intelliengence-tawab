# Evaluation Report (Measured Metrics)

Generated on: 2026-12-04T21:17:38.977Z
Dataset: `datasets/generated/` (30 documents: 15 single-page digital PDFs, 1 10-page multi-invoice PDF, 5 CSVs, 5 multi-sheet XLSXs, and 4 intentionally corrupted files; 35 labeled invoices total).
Pipeline mode: Node.js local pipeline (`OCR_MODE=local`, deterministic rule + spreadsheet extractor).

## Summary Metrics

| Metric | Measured Result |
|---|---|
| Valid Document Success Rate | **100.0%** (26 / 26) |
| Overall Document Failure Rate (incl. 4 corrupt files) | **13.3%** (4 / 30) |
| Corrupted File Detection Rate | **100.0%** (4 / 4) |
| Overall Field Extraction Accuracy | **100.00%** (280 / 280) |
| Invoice Exact-Match Rate (all 8 fields) | **100.0%** (35 / 35) |
| Validation Flag Accuracy (math errors vs clean) | **100.0%** (35 / 35) |
| Average Processing Time per Document | **5.2 ms** |
| Max Processing Time (10-page batch PDF) | **84.4 ms** |

## Per-Field Extraction Accuracy

| Field | Correct | Total | Accuracy |
|---|---:|---:|---:|
| `invoice_number` | 35 | 35 | 100.0% |
| `invoice_date` | 35 | 35 | 100.0% |
| `supplier_name` | 35 | 35 | 100.0% |
| `customer_name` | 35 | 35 | 100.0% |
| `subtotal` | 35 | 35 | 100.0% |
| `tax` | 35 | 35 | 100.0% |
| `total` | 35 | 35 | 100.0% |
| `currency` | 35 | 35 | 100.0% |
