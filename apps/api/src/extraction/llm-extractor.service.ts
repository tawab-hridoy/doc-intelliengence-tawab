import { Injectable, Logger } from '@nestjs/common';
import { appConfig } from '../config/env';
import {
  extractInvoiceFromTextRules,
  normalizeCurrency,
  normalizeDate,
  parseNumber,
} from './rules-extractor';
import { ExtractedInvoice, ExtractedLineItem } from './types';

export const INVOICE_EXTRACTION_SYSTEM_PROMPT = `You are a financial document information extraction engine.
Extract invoice fields from the provided document text and return ONLY valid JSON matching the schema.

CRITICAL RULES:
1. Extract ONLY values explicitly present in the document text.
2. If a field is missing, unreadable, or uncertain, return null. NEVER invent, guess, or calculate missing values.
3. Format invoice_date as YYYY-MM-DD if present, else null.
4. Format currency as a 3-letter ISO-4217 code (e.g., USD, EUR, GBP) if present, else null.
5. Return numbers (not formatted strings) for subtotal, tax, total, quantity, unit_price, and amount.
6. Provide a confidence score between 0.0 and 1.0 for each extracted field in field_confidence.`;

const JSON_SCHEMA = {
  type: 'object',
  properties: {
    invoice_number: { type: ['string', 'null'] },
    invoice_date: { type: ['string', 'null'] },
    supplier_name: { type: ['string', 'null'] },
    customer_name: { type: ['string', 'null'] },
    subtotal: { type: ['number', 'null'] },
    tax: { type: ['number', 'null'] },
    total: { type: ['number', 'null'] },
    currency: { type: ['string', 'null'] },
    line_items: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          description: { type: ['string', 'null'] },
          quantity: { type: ['number', 'null'] },
          unit_price: { type: ['number', 'null'] },
          amount: { type: ['number', 'null'] },
        },
        required: ['description', 'quantity', 'unit_price', 'amount'],
      },
    },
    field_confidence: {
      type: 'object',
      additionalProperties: { type: 'number' },
    },
  },
  required: [
    'invoice_number',
    'invoice_date',
    'supplier_name',
    'customer_name',
    'subtotal',
    'tax',
    'total',
    'currency',
    'line_items',
  ],
};

@Injectable()
export class LlmExtractorService {
  private readonly logger = new Logger(LlmExtractorService.name);

  async extractFromText(text: string): Promise<ExtractedInvoice> {
    const ruleResult = extractInvoiceFromTextRules(text);
    const provider = appConfig.llmProvider;

    if (provider === 'rules' || provider === 'none' || !text.trim()) {
      return ruleResult;
    }

    const truncated = text.slice(0, appConfig.llmMaxInputChars);
    let llmRaw: Record<string, any> | null = null;

    try {
      if (provider === 'ollama') {
        llmRaw = await this.callOllama(truncated);
      } else if (provider === 'gemini' && appConfig.geminiApiKey) {
        llmRaw = await this.callGemini(truncated);
      } else if (provider === 'openai' && appConfig.openaiApiKey) {
        llmRaw = await this.callOpenAI(truncated);
      }
    } catch (err: any) {
      this.logger.warn(
        `LLM provider "${provider}" unavailable (${err.message}); using rule-based extraction`,
      );
      return ruleResult;
    }

    if (!llmRaw) return ruleResult;
    return this.mergeLlmAndRules(llmRaw, ruleResult);
  }

  private async callOllama(text: string): Promise<Record<string, any>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), appConfig.llmTimeoutMs);
    try {
      const resp = await fetch(`${appConfig.ollamaUrl}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: appConfig.ollamaModel,
          stream: false,
          format: JSON_SCHEMA,
          options: { temperature: 0 },
          messages: [
            { role: 'system', content: INVOICE_EXTRACTION_SYSTEM_PROMPT },
            { role: 'user', content: `Document text:\n\n${text}` },
          ],
        }),
        signal: controller.signal,
      });
      if (!resp.ok) {
        throw new Error(`Ollama HTTP ${resp.status}`);
      }
      const data: any = await resp.json();
      const content = data?.message?.content;
      if (!content) throw new Error('Empty Ollama response');
      return JSON.parse(content);
    } finally {
      clearTimeout(timer);
    }
  }

  private async callGemini(text: string): Promise<Record<string, any>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), appConfig.llmTimeoutMs);
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${appConfig.geminiModel}:generateContent?key=${appConfig.geminiApiKey}`;
      const resp = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: INVOICE_EXTRACTION_SYSTEM_PROMPT }] },
          contents: [{ role: 'user', parts: [{ text: `Document text:\n\n${text}` }] }],
          generationConfig: {
            temperature: 0,
            responseMimeType: 'application/json',
          },
        }),
        signal: controller.signal,
      });
      if (!resp.ok) throw new Error(`Gemini HTTP ${resp.status}`);
      const data: any = await resp.json();
      const content = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!content) throw new Error('Empty Gemini response');
      return JSON.parse(content);
    } finally {
      clearTimeout(timer);
    }
  }

  private async callOpenAI(text: string): Promise<Record<string, any>> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), appConfig.llmTimeoutMs);
    try {
      const resp = await fetch(`${appConfig.openaiBaseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${appConfig.openaiApiKey}`,
        },
        body: JSON.stringify({
          model: appConfig.openaiModel,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: INVOICE_EXTRACTION_SYSTEM_PROMPT },
            { role: 'user', content: `Document text:\n\n${text}` },
          ],
        }),
        signal: controller.signal,
      });
      if (!resp.ok) throw new Error(`OpenAI HTTP ${resp.status}`);
      const data: any = await resp.json();
      const content = data?.choices?.[0]?.message?.content;
      if (!content) throw new Error('Empty OpenAI response');
      return JSON.parse(content);
    } finally {
      clearTimeout(timer);
    }
  }

  private mergeLlmAndRules(
    llm: Record<string, any>,
    rules: ExtractedInvoice,
  ): ExtractedInvoice {
    const conf: Record<string, number> = {};
    const sources: Record<string, 'llm' | 'rules'> = {};
    const llmConf: Record<string, number> = llm.field_confidence || {};

    const pick = <T>(
      field: string,
      llmVal: T | null,
      ruleVal: T | null,
    ): T | null => {
      if (llmVal !== null && llmVal !== undefined && llmVal !== '') {
        sources[field] = 'llm';
        const base = typeof llmConf[field] === 'number' ? llmConf[field] : 0.85;
        // Boost confidence when LLM and deterministic rules agree
        conf[field] =
          ruleVal !== null && String(ruleVal).toLowerCase() === String(llmVal).toLowerCase()
            ? Math.min(0.99, Math.max(base, 0.95))
            : base;
        return llmVal;
      }
      if (ruleVal !== null && ruleVal !== undefined && ruleVal !== '') {
        sources[field] = 'rules';
        conf[field] = rules.field_confidence[field] ?? 0.75;
        return ruleVal;
      }
      return null;
    };

    const llmItems: ExtractedLineItem[] = Array.isArray(llm.line_items)
      ? llm.line_items
          .map((item: any) => ({
            description: item?.description ? String(item.description).trim() : null,
            quantity: parseNumber(item?.quantity),
            unit_price: parseNumber(item?.unit_price),
            amount: parseNumber(item?.amount),
          }))
          .filter(
            (i: ExtractedLineItem) =>
              i.description !== null || i.amount !== null || i.quantity !== null,
          )
      : [];

    const lineItems = llmItems.length > 0 ? llmItems : rules.line_items;
    if (lineItems.length > 0) {
      sources.line_items = llmItems.length > 0 ? 'llm' : 'rules';
      conf.line_items = llmItems.length > 0 ? 0.85 : 0.8;
    }

    return {
      invoice_number: pick('invoice_number', llm.invoice_number ?? null, rules.invoice_number),
      invoice_date: pick('invoice_date', normalizeDate(llm.invoice_date), rules.invoice_date),
      supplier_name: pick('supplier_name', llm.supplier_name ?? null, rules.supplier_name),
      customer_name: pick('customer_name', llm.customer_name ?? null, rules.customer_name),
      subtotal: pick('subtotal', parseNumber(llm.subtotal), rules.subtotal),
      tax: pick('tax', parseNumber(llm.tax), rules.tax),
      total: pick('total', parseNumber(llm.total), rules.total),
      currency: pick('currency', normalizeCurrency(llm.currency), rules.currency),
      line_items: lineItems,
      field_confidence: conf,
      field_sources: sources,
      extraction_method: 'llm+rules',
      raw_extraction: llm,
    };
  }
}
