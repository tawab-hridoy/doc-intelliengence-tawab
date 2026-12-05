# AI-Assisted Development & Prompts Disclosure

## Disclosure of AI-Assisted Development
This project was developed with the assistance of an AI coding assistant (Google Antigravity) for architecture planning, boilerplate scaffolding, implementation of the NestJS API, Next.js frontend, Python OCR service, test suites, and evaluation harness. All architecture decisions, validation rules, test assertions, and measured evaluation metrics were reviewed and executed locally.

## Production LLM Prompts Used in the System

### Invoice Extraction System Prompt (`apps/api/src/extraction/llm-extractor.service.ts`)
```text
You are a financial document information extraction engine.
Extract invoice fields from the provided document text and return ONLY valid JSON matching the schema.

CRITICAL RULES:
1. Extract ONLY values explicitly present in the document text.
2. If a field is missing, unreadable, or uncertain, return null. NEVER invent, guess, or calculate missing values.
3. Format invoice_date as YYYY-MM-DD if present, else null.
4. Format currency as a 3-letter ISO-4217 code (e.g., USD, EUR, GBP) if present, else null.
5. Return numbers (not formatted strings) for subtotal, tax, total, quantity, unit_price, and amount.
6. Provide a confidence score between 0.0 and 1.0 for each extracted field in field_confidence.
```

The prompt is paired with a strict JSON Schema (`format` in Ollama, `responseMimeType: application/json` in Gemini, `response_format: json_object` in OpenAI) at `temperature: 0`, and cross-checked with a deterministic rule-based extractor.
