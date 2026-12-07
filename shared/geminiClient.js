'use strict';

const DEFAULT_MODELS = ['gemini-3.5-flash', 'gemini-3.5-flash-lite'];
const DEFAULT_PER_MODEL_TIMEOUT_MS = 20000;
const DEFAULT_TOTAL_BUDGET_MS = 22000;
const MIN_FALLBACK_BUDGET_MS = 2500;
const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/models';

function parseModels(modelsEnv) {
  if (!modelsEnv || typeof modelsEnv !== 'string') {
    return [...DEFAULT_MODELS];
  }
  const parsed = modelsEnv
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  return parsed.length > 0 ? parsed : [...DEFAULT_MODELS];
}

function parsePositiveMs(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : fallback;
}

/**
 * Seleciona a configuração de thinking compatível com a geração do modelo:
 * - Gemini 2.x (ex.: gemini-2.5-flash): usa `thinkingBudget: 0`.
 * - Gemini 3+ (ex.: gemini-3.5-flash, gemini-3.5-flash-lite): usa `thinkingLevel: "MINIMAL"`.
 */
function buildThinkingConfig(model) {
  if (typeof model === 'string' && /^gemini-2\./i.test(model.trim())) {
    return { thinkingBudget: 0 };
  }
  return { thinkingLevel: 'MINIMAL' };
}

function extractTextFromGeminiResponse(payload) {
  const candidates = payload?.candidates;
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return null;
  }

  const parts = candidates[0]?.content?.parts;
  if (!Array.isArray(parts) || parts.length === 0) {
    return null;
  }

  const text = parts
    .map((part) => (typeof part?.text === 'string' ? part.text : ''))
    .join('\n')
    .trim();

  return text || null;
}

/**
 * Cliente REST para a Google Gemini API com fallback automático entre modelos,
 * thinkingConfig adaptativo (Gemini 3+ e 2.5), controle de orçamento via AbortSignal.timeout
 * e suporte a texto, Vision (inline_data) e Structured Outputs (responseSchema).
 */
async function generateContent({
  systemInstruction,
  parts,
  generationConfig = {},
  config = {},
  fetchImpl = globalThis.fetch
}) {
  const startedAt = Date.now();

  const apiKey = (config.apiKey ?? process.env.GEMINI_API_KEY ?? '').trim();
  if (!apiKey) {
    return {
      ok: false,
      text: null,
      modeloUtilizado: null,
      errorCode: 'GEMINI_UNAVAILABLE',
      message: 'GEMINI_API_KEY não configurada no ambiente da Lambda.',
      latenciaMs: Date.now() - startedAt
    };
  }

  if (typeof fetchImpl !== 'function') {
    return {
      ok: false,
      text: null,
      modeloUtilizado: null,
      errorCode: 'GEMINI_UNAVAILABLE',
      message: 'Runtime sem suporte a fetch nativo.',
      latenciaMs: Date.now() - startedAt
    };
  }

  if (!Array.isArray(parts) || parts.length === 0) {
    return {
      ok: false,
      text: null,
      modeloUtilizado: null,
      errorCode: 'INVALID_PAYLOAD',
      message: 'Conteúdo vazio para envio ao Gemini.',
      latenciaMs: Date.now() - startedAt
    };
  }

  const models = Array.isArray(config.models) && config.models.length > 0
    ? config.models
    : parseModels(process.env.GEMINI_MODELS);

  const perModelTimeoutMs = parsePositiveMs(
    config.timeoutMs ?? process.env.GEMINI_TIMEOUT_MS,
    DEFAULT_PER_MODEL_TIMEOUT_MS
  );
  const totalBudgetMs = parsePositiveMs(
    config.totalBudgetMs ?? process.env.TOTAL_BUDGET_MS,
    Math.max(perModelTimeoutMs, DEFAULT_TOTAL_BUDGET_MS)
  );
  const minFallbackBudgetMs = parsePositiveMs(
    config.minFallbackBudgetMs,
    MIN_FALLBACK_BUDGET_MS
  );

  let lastMessage = 'Serviço Gemini temporariamente indisponível.';

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const elapsed = Date.now() - startedAt;
    const remainingBudget = totalBudgetMs - elapsed;

    if (i > 0 && remainingBudget < minFallbackBudgetMs) {
      lastMessage = 'Orçamento de tempo esgotado antes de acionar modelo de fallback.';
      break;
    }

    const attemptTimeoutMs = Math.min(perModelTimeoutMs, Math.max(remainingBudget, 1));
    const url = `${GEMINI_API_BASE_URL}/${encodeURIComponent(model)}:generateContent`;

    const mergedGenerationConfig = {
      ...generationConfig,
      thinkingConfig: generationConfig.thinkingConfig ?? buildThinkingConfig(model)
    };

    const payload = {
      contents: [
        {
          role: 'user',
          parts
        }
      ],
      generationConfig: mergedGenerationConfig
    };

    if (typeof systemInstruction === 'string' && systemInstruction.trim().length > 0) {
      payload.system_instruction = {
        parts: [{ text: systemInstruction }]
      };
    }

    try {
      const response = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(attemptTimeoutMs)
      });

      if (!response.ok) {
        lastMessage = `Modelo ${model} respondeu HTTP ${response.status}.`;
        continue;
      }

      const data = await response.json();
      const text = extractTextFromGeminiResponse(data);

      if (!text) {
        lastMessage = `Modelo ${model} retornou resposta vazia.`;
        continue;
      }

      return {
        ok: true,
        text,
        modeloUtilizado: model,
        errorCode: null,
        message: null,
        latenciaMs: Date.now() - startedAt
      };
    } catch (error) {
      const isTimeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      lastMessage = isTimeout
        ? `Timeout ao consultar modelo ${model}.`
        : `Falha de rede ao consultar modelo ${model}.`;
    }
  }

  return {
    ok: false,
    text: null,
    modeloUtilizado: null,
    errorCode: 'GEMINI_UNAVAILABLE',
    message: lastMessage,
    latenciaMs: Date.now() - startedAt
  };
}

module.exports = {
  generateContent,
  parseModels,
  buildThinkingConfig,
  extractTextFromGeminiResponse,
  DEFAULT_MODELS,
  DEFAULT_PER_MODEL_TIMEOUT_MS,
  DEFAULT_TOTAL_BUDGET_MS,
  MIN_FALLBACK_BUDGET_MS
};
