import { Injectable, Logger } from '@nestjs/common';
import { appConfig } from '../config/env';

@Injectable()
export class EmbeddingsService {
  private readonly logger = new Logger(EmbeddingsService.name);

  async embed(text: string): Promise<number[]> {
    const clean = (text || '').trim().slice(0, 6000);
    if (!clean) return new Array(appConfig.embedDim).fill(0);

    const provider = appConfig.embedProvider;
    try {
      if (provider === 'ollama') {
        return await this.embedOllama(clean);
      }
      if (provider === 'gemini' && appConfig.geminiApiKey) {
        return await this.embedGemini(clean);
      }
      if (provider === 'openai' && appConfig.openaiApiKey) {
        return await this.embedOpenAI(clean);
      }
    } catch (err: any) {
      this.logger.warn(
        `Embedding provider "${provider}" unavailable (${err.message}); using local semantic hash vector`,
      );
    }

    return this.localSemanticVector(clean, appConfig.embedDim);
  }

  private async embedOllama(text: string): Promise<number[]> {
    const resp = await fetch(`${appConfig.ollamaUrl}/api/embeddings`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: appConfig.ollamaEmbedModel, prompt: text }),
    });
    if (!resp.ok) throw new Error(`Ollama embed HTTP ${resp.status}`);
    const data: any = await resp.json();
    if (!Array.isArray(data.embedding)) throw new Error('Missing embedding array');
    return fitDimension(data.embedding, appConfig.embedDim);
  }

  private async embedGemini(text: string): Promise<number[]> {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${appConfig.geminiEmbedModel}:embedContent?key=${appConfig.geminiApiKey}`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content: { parts: [{ text }] } }),
    });
    if (!resp.ok) throw new Error(`Gemini embed HTTP ${resp.status}`);
    const data: any = await resp.json();
    return fitDimension(data?.embedding?.values || [], appConfig.embedDim);
  }

  private async embedOpenAI(text: string): Promise<number[]> {
    const resp = await fetch(`${appConfig.openaiBaseUrl}/embeddings`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${appConfig.openaiApiKey}`,
      },
      body: JSON.stringify({ model: appConfig.openaiEmbedModel, input: text }),
    });
    if (!resp.ok) throw new Error(`OpenAI embed HTTP ${resp.status}`);
    const data: any = await resp.json();
    return fitDimension(data?.data?.[0]?.embedding || [], appConfig.embedDim);
  }

  /**
   * Deterministic 768-dim L2-normalized feature-hashing vector over word unigrams,
   * bigrams, and character trigrams so semantic similarity still works offline.
   */
  localSemanticVector(text: string, dim = appConfig.embedDim): number[] {
    const vec = new Float64Array(dim);
    const tokens = text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((t) => t.length >= 2);

    const addFeature = (feat: string, weight: number) => {
      let h = 2166136261;
      for (let i = 0; i < feat.length; i++) {
        h ^= feat.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      const idx = Math.abs(h) % dim;
      const sign = (h & 1) === 0 ? 1 : -1;
      vec[idx] += sign * weight;
    };

    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      addFeature(`w:${tok}`, 1.0);
      if (i + 1 < tokens.length) {
        addFeature(`b:${tok}_${tokens[i + 1]}`, 0.7);
      }
      if (tok.length >= 4) {
        for (let j = 0; j <= tok.length - 3; j++) {
          addFeature(`c:${tok.slice(j, j + 3)}`, 0.25);
        }
      }
    }

    let norm = 0;
    for (let i = 0; i < dim; i++) norm += vec[i] * vec[i];
    norm = Math.sqrt(norm) || 1;
    return Array.from(vec, (v) => Number((v / norm).toFixed(6)));
  }
}

function fitDimension(vec: number[], dim: number): number[] {
  if (vec.length === dim) return vec;
  if (vec.length > dim) return vec.slice(0, dim);
  return [...vec, ...new Array(dim - vec.length).fill(0)];
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom > 0 ? dot / denom : 0;
}
