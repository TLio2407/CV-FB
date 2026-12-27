import { GoogleGenAI } from '@google/genai';
import { normalizeReviewOutput } from './promptGuard.ts';
import type { StructuredCvReview } from './promptGuard.ts';

export type ProviderName = 'gemini' | 'groq' | 'openrouter';

export interface ProviderStatus {
  gemini: boolean;
  groq: boolean;
  openrouter: boolean;
}

export function getProviderStatus(): ProviderStatus {
  const isConfigured = (value: string | undefined): boolean =>
    Boolean(
      value &&
        value.trim() &&
        !/^(MY_|YOUR_|CHANGE_ME|TODO|PLACEHOLDER)/i.test(value.trim())
    );

  return {
    gemini: isConfigured(process.env.GEMINI_API_KEY),
    groq: isConfigured(process.env.GROQ_API_KEY),
    openrouter: isConfigured(process.env.OPENROUTER_API_KEY),
  };
}

export class AiServiceError extends Error {
  status: number;
  retryable: boolean;
  constructor(message: string, status = 502, retryable = true) {
    super(message);
    this.name = 'AiServiceError';
    this.status = status;
    this.retryable = retryable;
  }
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  // Standard rule-of-thumb approximation (~4 characters per token for English)
  return Math.ceil(text.length / 4);
}

const GEMINI_PRIMARY_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const GEMINI_FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL || 'gemini-helium';
const REVIEW_TIMEOUT_MS = 30_000;
const CHAT_TIMEOUT_MS = 35_000;

const CV_REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    verdict: {
      type: 'object',
      properties: {
        label: {
          type: 'string',
          enum: ['Strong Fit', 'Good Foundation', 'Needs Work', 'Critical Gaps'],
        },
        summary: { type: 'string' },
      },
      required: ['label', 'summary'],
    },
    strengths: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          detail: { type: 'string' },
        },
        required: ['title', 'detail'],
      },
    },
    fixes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          priority: { type: 'string', enum: ['High', 'Medium', 'Low'] },
          title: { type: 'string' },
          detail: { type: 'string' },
          action: { type: 'string' },
        },
        required: ['priority', 'title', 'detail', 'action'],
      },
    },
    rewrittenBullets: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          before: { type: 'string' },
          after: { type: 'string' },
          why: { type: 'string' },
        },
        required: ['before', 'after', 'why'],
      },
    },
    roleAlignmentNote: { type: 'string' },
    suggestedQuestions: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: ['verdict', 'strengths', 'fixes', 'rewrittenBullets', 'suggestedQuestions'],
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function classifyProviderError(err: unknown, provider: string): AiServiceError {
  if (err instanceof AiServiceError) return err;
  const e = err as { status?: number; statusCode?: number; name?: string; message?: string };
  const raw = String(e?.message || 'Unknown upstream error');
  const status = e?.status || e?.statusCode || 500;

  if (e?.name === 'AbortError' || /timeout|timed out/i.test(raw)) {
    return new AiServiceError(
      `The ${provider} service timed out. Please retry in a moment.`,
      504,
      true
    );
  }
  if (status === 429 || /RESOURCE_EXHAUSTED|rate.?limit|quota/i.test(raw)) {
    return new AiServiceError(
      `Free-tier rate limit reached on ${provider}. Wait a few seconds and retry.`,
      429,
      true
    );
  }
  if (status === 401 || status === 403 || /API_KEY_INVALID|PERMISSION_DENIED/i.test(raw)) {
    return new AiServiceError(
      `API key for ${provider} is missing, invalid, or lacks permission. Please check Settings > Secrets.`,
      403,
      false
    );
  }
  return new AiServiceError(`Temporary error from ${provider}: ${raw}`, status >= 400 ? status : 502, status >= 500);
}

function parseJsonLoose(raw: string): unknown {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    const unfenced = trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
    return JSON.parse(unfenced);
  }
}

async function withTimeout<T>(timeoutMs: number, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fn(controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

function getEnabledProviders(): ProviderName[] {
  const status = getProviderStatus();
  const order: ProviderName[] = [];
  if (status.gemini) order.push('gemini');
  if (status.groq) order.push('groq');
  if (status.openrouter) order.push('openrouter');
  return order;
}

function getOpenAiCompatConfig(provider: 'groq' | 'openrouter'): {
  url: string;
  apiKey: string;
  model: string;
  extraHeaders?: Record<string, string>;
} {
  if (provider === 'groq') {
    return {
      url: 'https://api.groq.com/openai/v1/chat/completions',
      apiKey: process.env.GROQ_API_KEY || '',
      model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
    };
  }
  return {
    url: 'https://openrouter.ai/api/v1/chat/completions',
    apiKey: process.env.OPENROUTER_API_KEY || '',
    model: process.env.OPENROUTER_MODEL || 'meta-llama/llama-3.3-70b-instruct:free',
    extraHeaders: {
      'X-Title': 'LensReview CV Reviewer',
    },
  };
}

async function runGeminiReview(
  systemInstruction: string,
  userPrompt: string,
  model = GEMINI_PRIMARY_MODEL
): Promise<{ text: string; inputTokens?: number; outputTokens?: number }> {
  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const interaction = await withTimeout(REVIEW_TIMEOUT_MS, async () =>
    ai.interactions.create({
      model,
      input: userPrompt,
      system_instruction: systemInstruction,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: CV_REVIEW_SCHEMA,
      },
      store: false,
    })
  );

  const text = interaction.output_text;
  if (!text) {
    throw new AiServiceError('Gemini returned an empty review response.', 502, true);
  }
  const usage = (interaction as unknown as {
    usage?: { total_input_tokens?: number; total_output_tokens?: number };
  }).usage;
  return {
    text,
    inputTokens: usage?.total_input_tokens,
    outputTokens: usage?.total_output_tokens,
  };
}

async function runOpenAiCompatReview(
  provider: 'groq' | 'openrouter',
  systemInstruction: string,
  userPrompt: string
): Promise<string> {
  const cfg = getOpenAiCompatConfig(provider);
  return withTimeout(REVIEW_TIMEOUT_MS, async (signal) => {
    const res = await fetch(cfg.url, {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
        ...(cfg.extraHeaders ?? {}),
      },
      body: JSON.stringify({
        model: cfg.model,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: `${systemInstruction}\nOutput strictly JSON matching keys: verdict, strengths, fixes, rewrittenBullets, roleAlignmentNote, suggestedQuestions.` },
          { role: 'user', content: userPrompt },
        ],
      }),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      const err = new Error(body || `HTTP ${res.status}`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) {
      throw new AiServiceError(`${provider} returned an empty response.`, 502, true);
    }
    return content;
  });
}

export interface ReviewGenerationResult {
  review: StructuredCvReview;
  provider: ProviderName;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
}

/**
 * Generates a structured CV review using Gemini free tier first, retrying once
 * with backoff on transient errors, then falling back to Groq or OpenRouter if configured.
 */
export async function generateStructuredReview(
  systemInstruction: string,
  userPrompt: string
): Promise<ReviewGenerationResult> {
  const providers = getEnabledProviders();
  if (providers.length === 0) {
    throw new AiServiceError(
      'No free AI provider API key is configured. Set GEMINI_API_KEY (or GROQ_API_KEY / OPENROUTER_API_KEY) in Settings > Secrets.',
      500,
      false
    );
  }

  let lastError: AiServiceError | null = null;

  for (const provider of providers) {
    const maxAttempts = provider === 'gemini' ? 2 : 1;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        if (provider === 'gemini') {
          const model = attempt === 1 ? GEMINI_PRIMARY_MODEL : GEMINI_FALLBACK_MODEL;
          const result = await runGeminiReview(systemInstruction, userPrompt, model);
          const parsed = parseJsonLoose(result.text);
          const review = normalizeReviewOutput(parsed);
          return {
            review,
            provider,
            estimatedInputTokens: result.inputTokens ?? estimateTokens(systemInstruction + userPrompt),
            estimatedOutputTokens: result.outputTokens ?? estimateTokens(result.text),
          };
        }

        const rawText = await runOpenAiCompatReview(provider, systemInstruction, userPrompt);
        const parsed = parseJsonLoose(rawText);
        const review = normalizeReviewOutput(parsed);
        return {
          review,
          provider,
          estimatedInputTokens: estimateTokens(systemInstruction + userPrompt),
          estimatedOutputTokens: estimateTokens(rawText),
        };
      } catch (err) {
        lastError = classifyProviderError(err, provider);
        if (!lastError.retryable || attempt === maxAttempts) {
          break;
        }
        await sleep(500 * attempt + Math.floor(Math.random() * 250));
      }
    }
  }

  throw (
    lastError ??
    new AiServiceError('All configured AI providers are temporarily unavailable. Please retry.', 503, true)
  );
}

export interface StreamCallbacks {
  onDelta: (chunk: string) => void;
  signal: AbortSignal;
}

async function streamGeminiChat(
  systemInstruction: string,
  userPrompt: string,
  callbacks: StreamCallbacks
): Promise<{ text: string; inputTokens?: number; outputTokens?: number }> {
  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);
  const onCallerAbort = () => controller.abort();
  callbacks.signal.addEventListener('abort', onCallerAbort, { once: true });

  let fullText = '';
  let inputTokens: number | undefined;
  let outputTokens: number | undefined;

  try {
    const stream = await ai.interactions.create({
      model: GEMINI_PRIMARY_MODEL,
      input: userPrompt,
      system_instruction: systemInstruction,
      stream: true,
      store: false,
    });

    for await (const event of stream) {
      if (controller.signal.aborted) break;
      if (
        event.event_type === 'step.delta' &&
        event.delta &&
        event.delta.type === 'text' &&
        event.delta.text
      ) {
        fullText += event.delta.text;
        callbacks.onDelta(event.delta.text);
      } else if (event.event_type === 'interaction.completed' && event.interaction) {
        const completed = event.interaction as unknown as {
          output_text?: unknown;
          usage?: { total_input_tokens?: number; total_output_tokens?: number };
          steps?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
        };
        if (typeof completed.usage?.total_input_tokens === 'number') {
          inputTokens = completed.usage.total_input_tokens;
        }
        if (typeof completed.usage?.total_output_tokens === 'number') {
          outputTokens = completed.usage.total_output_tokens;
        }
        if (!fullText) {
          let fallbackText = typeof completed.output_text === 'string' ? completed.output_text : '';
          if (!fallbackText && Array.isArray(completed.steps)) {
            fallbackText = completed.steps
              .filter((s) => s?.type === 'model_output' && Array.isArray(s.content))
              .flatMap((s) => s.content ?? [])
              .filter((c) => c?.type === 'text' && typeof c.text === 'string')
              .map((c) => c.text)
              .join('');
          }
          if (fallbackText.trim()) {
            fullText += fallbackText;
            callbacks.onDelta(fallbackText);
          }
        }
      }
    }
    return { text: fullText, inputTokens, outputTokens };
  } finally {
    clearTimeout(timeout);
    callbacks.signal.removeEventListener('abort', onCallerAbort);
  }
}

async function streamOpenAiCompatChat(
  provider: 'groq' | 'openrouter',
  systemInstruction: string,
  userPrompt: string,
  callbacks: StreamCallbacks
): Promise<string> {
  const cfg = getOpenAiCompatConfig(provider);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CHAT_TIMEOUT_MS);
  const onCallerAbort = () => controller.abort();
  callbacks.signal.addEventListener('abort', onCallerAbort, { once: true });

  let fullText = '';
  try {
    const res = await fetch(cfg.url, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
        ...(cfg.extraHeaders ?? {}),
      },
      body: JSON.stringify({
        model: cfg.model,
        stream: true,
        messages: [
          { role: 'system', content: systemInstruction },
          { role: 'user', content: userPrompt },
        ],
      }),
    });

    if (!res.ok || !res.body) {
      const body = await res.text().catch(() => '');
      const err = new Error(body || `HTTP ${res.status}`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    while (true) {
      if (controller.signal.aborted) break;
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload || payload === '[DONE]') continue;
        try {
          const parsed = JSON.parse(payload) as {
            choices?: Array<{ delta?: { content?: string } }>;
          };
          const chunk = parsed.choices?.[0]?.delta?.content;
          if (chunk) {
            fullText += chunk;
            callbacks.onDelta(chunk);
          }
        } catch {
          // Ignore malformed keepalive SSE fragments
        }
      }
    }

    return fullText;
  } finally {
    clearTimeout(timeout);
    callbacks.signal.removeEventListener('abort', onCallerAbort);
  }
}

export interface ChatStreamResult {
  provider: ProviderName;
  fullText: string;
  estimatedInputTokens: number;
  estimatedOutputTokens: number;
}

/**
 * Streams a follow-up chat reply with retry + automatic fallback across configured free providers
 * (only switches providers if no partial text has been emitted yet, avoiding garbled output).
 */
export async function streamChatReply(
  systemInstruction: string,
  userPrompt: string,
  callbacks: StreamCallbacks
): Promise<ChatStreamResult> {
  const providers = getEnabledProviders();
  if (providers.length === 0) {
    throw new AiServiceError(
      'No free AI provider API key is configured. Set GEMINI_API_KEY in Settings > Secrets.',
      500,
      false
    );
  }

  let lastError: AiServiceError | null = null;

  for (const provider of providers) {
    const maxAttempts = provider === 'gemini' ? 2 : 1;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      let emittedAny = false;
      const wrappedCallbacks: StreamCallbacks = {
        signal: callbacks.signal,
        onDelta: (chunk) => {
          emittedAny = true;
          callbacks.onDelta(chunk);
        },
      };

      try {
        let fullText = '';
        let reportedInputTokens: number | undefined;
        let reportedOutputTokens: number | undefined;

        if (provider === 'gemini') {
          const gemRes = await streamGeminiChat(systemInstruction, userPrompt, wrappedCallbacks);
          fullText = gemRes.text;
          reportedInputTokens = gemRes.inputTokens;
          reportedOutputTokens = gemRes.outputTokens;
        } else {
          fullText = await streamOpenAiCompatChat(
            provider,
            systemInstruction,
            userPrompt,
            wrappedCallbacks
          );
        }

        if (!callbacks.signal.aborted && !fullText.trim()) {
          throw new AiServiceError(
            `The ${provider} service returned an empty reply. Please retry.`,
            502,
            true
          );
        }

        return {
          provider,
          fullText,
          estimatedInputTokens: reportedInputTokens ?? estimateTokens(systemInstruction + userPrompt),
          estimatedOutputTokens: reportedOutputTokens ?? estimateTokens(fullText),
        };
      } catch (err) {
        if (callbacks.signal.aborted) {
          return {
            provider,
            fullText: '',
            estimatedInputTokens: estimateTokens(systemInstruction + userPrompt),
            estimatedOutputTokens: 0,
          };
        }
        lastError = classifyProviderError(err, provider);
        if (emittedAny) {
          // Don't splice a second provider mid-sentence after text already reached the user.
          throw lastError;
        }
        if (!lastError.retryable || attempt === maxAttempts) {
          break;
        }
        await sleep(450 * attempt + Math.floor(Math.random() * 200));
      }
    }
  }

  throw (
    lastError ??
    new AiServiceError('All configured AI providers are temporarily unavailable. Please retry.', 503, true)
  );
}
