'use strict';

const { generateContent } = require('../../shared/geminiClient');
const { GEMINI_RESPONSE_SCHEMA, parseAndValidateAnamneseJson } = require('./schema');
const { FORMATAR_SYSTEM_INSTRUCTION, buildFormatParts } = require('./promptBuilder');

function emitStructuredLog(entry) {
  console.log(JSON.stringify({
    event: 'ocr_formatar_json',
    correlationId: entry.correlationId ?? null,
    origem: entry.origem ?? null,
    ok: Boolean(entry.ok),
    modeloUtilizado: entry.modeloUtilizado ?? null,
    latenciaMs: entry.latenciaMs ?? 0,
    errorCode: entry.errorCode ?? null
  }));
}

function createHandler(deps = {}) {
  const geminiGenerateFn = deps.generateContent || generateContent;
  const validatorFn = deps.parseAndValidateAnamneseJson || parseAndValidateAnamneseJson;
  const logFn = deps.log || emitStructuredLog;

  return async function handler(event) {
    const startedAt = Date.now();
    const correlationId = typeof event?.correlationId === 'string' && event.correlationId.trim()
      ? event.correlationId.trim()
      : null;
    const origem = typeof event?.origem === 'string' && event.origem.trim()
      ? event.origem.trim()
      : null;

    try {
      if (!event || typeof event !== 'object' || typeof event.transcricaoCorrigida !== 'string' || event.transcricaoCorrigida.trim().length === 0) {
        const latenciaMs = Date.now() - startedAt;
        logFn({
          correlationId,
          origem,
          ok: false,
          modeloUtilizado: null,
          latenciaMs,
          errorCode: 'INVALID_PAYLOAD'
        });
        return {
          ok: false,
          correlationId,
          errorCode: 'INVALID_PAYLOAD',
          message: 'Campo transcricaoCorrigida é obrigatório e não pode ser vazio.'
        };
      }

      const geminiResult = await geminiGenerateFn({
        systemInstruction: FORMATAR_SYSTEM_INSTRUCTION,
        parts: buildFormatParts(event.transcricaoCorrigida),
        generationConfig: {
          temperature: 0.0,
          responseMimeType: 'application/json',
          thinkingConfig: { thinkingBudget: 0 },
          responseSchema: GEMINI_RESPONSE_SCHEMA
        }
      });

      if (!geminiResult?.ok || !geminiResult.text) {
        const latenciaMs = geminiResult?.latenciaMs ?? (Date.now() - startedAt);
        const errorCode = geminiResult?.errorCode || 'GEMINI_UNAVAILABLE';
        const message = geminiResult?.message || 'Gemini indisponível na etapa de formatação JSON.';
        logFn({
          correlationId,
          origem,
          ok: false,
          modeloUtilizado: geminiResult?.modeloUtilizado ?? null,
          latenciaMs,
          errorCode
        });
        return {
          ok: false,
          correlationId,
          errorCode,
          message
        };
      }

      const validation = validatorFn(geminiResult.text);
      const latenciaMs = Date.now() - startedAt;

      if (!validation?.valid || !validation.data) {
        const errorCode = validation?.errorCode || 'SCHEMA_VALIDATION_FAILED';
        const message = validation?.message || 'Falha na validação determinística do JSON gerado.';
        logFn({
          correlationId,
          origem,
          ok: false,
          modeloUtilizado: geminiResult.modeloUtilizado,
          latenciaMs,
          errorCode
        });
        return {
          ok: false,
          correlationId,
          errorCode,
          message
        };
      }

      logFn({
        correlationId,
        origem,
        ok: true,
        modeloUtilizado: geminiResult.modeloUtilizado,
        latenciaMs,
        errorCode: null
      });

      return {
        ok: true,
        correlationId,
        data: validation.data,
        metrics: {
          latenciaMs,
          modeloUtilizado: geminiResult.modeloUtilizado
        }
      };
    } catch (_error) {
      const latenciaMs = Date.now() - startedAt;
      logFn({
        correlationId,
        origem,
        ok: false,
        modeloUtilizado: null,
        latenciaMs,
        errorCode: 'GEMINI_UNAVAILABLE'
      });
      return {
        ok: false,
        correlationId,
        errorCode: 'GEMINI_UNAVAILABLE',
        message: 'Erro inesperado na Lambda Formatar JSON.'
      };
    }
  };
}

exports.handler = createHandler();
exports.createHandler = createHandler;
