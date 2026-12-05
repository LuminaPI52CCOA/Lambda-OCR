'use strict';

const { generateContent } = require('../../shared/geminiClient');
const {
  CORRIGIR_TEXTO_SYSTEM_INSTRUCTION,
  VISION_SYSTEM_INSTRUCTION,
  buildTextCorrectionParts,
  buildVisionParts
} = require('./promptBuilder');
const s3Reader = require('./s3Reader');
const { validateS3Input } = require('./s3Reader');
const formatarClient = require('./formatarClient');

const ALLOWED_MODES = new Set(['TEXTRACT_TEXT', 'S3_IMAGE_FALLBACK']);

function emitStructuredLog(entry) {
  console.log(JSON.stringify({
    event: 'ocr_corrigir_transcricao',
    correlationId: entry.correlationId ?? null,
    origem: entry.origem ?? null,
    ok: Boolean(entry.ok),
    modeloUtilizado: entry.modeloUtilizado ?? null,
    latenciaMs: entry.latenciaMs ?? 0,
    errorCode: entry.errorCode ?? null
  }));
}

function buildErrorResponse({ correlationId, errorCode, message, origem, modeloUtilizado, startedAt, logFn }) {
  const latenciaMs = Date.now() - startedAt;
  logFn({
    correlationId,
    origem,
    ok: false,
    modeloUtilizado: modeloUtilizado ?? null,
    latenciaMs,
    errorCode
  });
  return {
    ok: false,
    correlationId: correlationId ?? null,
    errorCode,
    message
  };
}

function createHandler(deps = {}) {
  const geminiGenerateFn = deps.generateContent || generateContent;
  const s3ReaderImpl = deps.s3Reader || s3Reader;
  const formatarClientImpl = deps.formatarClient || formatarClient;
  const logFn = deps.log || emitStructuredLog;

  return async function handler(event) {
    const startedAt = Date.now();
    const correlationId = typeof event?.correlationId === 'string' && event.correlationId.trim()
      ? event.correlationId.trim()
      : null;
    const mode = typeof event?.mode === 'string' ? event.mode.trim() : null;

    try {
      if (!event || typeof event !== 'object' || !ALLOWED_MODES.has(mode)) {
        return buildErrorResponse({
          correlationId,
          origem: mode,
          errorCode: 'INVALID_PAYLOAD',
          message: 'Campo mode inválido. Use TEXTRACT_TEXT ou S3_IMAGE_FALLBACK.',
          startedAt,
          logFn
        });
      }

      let systemInstruction;
      let parts;

      if (mode === 'TEXTRACT_TEXT') {
        if (typeof event.ocrText !== 'string' || event.ocrText.trim().length === 0) {
          return buildErrorResponse({
            correlationId,
            origem: mode,
            errorCode: 'INVALID_PAYLOAD',
            message: 'Campo ocrText é obrigatório e não pode ser vazio no modo TEXTRACT_TEXT.',
            startedAt,
            logFn
          });
        }
        systemInstruction = CORRIGIR_TEXTO_SYSTEM_INSTRUCTION;
        parts = buildTextCorrectionParts(event.ocrText);
      } else {
        const s3Validation = validateS3Input(event.s3);
        if (!s3Validation.valid) {
          return buildErrorResponse({
            correlationId,
            origem: mode,
            errorCode: 'INVALID_PAYLOAD',
            message: s3Validation.message,
            startedAt,
            logFn
          });
        }

        const s3Result = await s3ReaderImpl.readObject({
          bucket: s3Validation.bucket,
          key: s3Validation.key
        });

        if (!s3Result?.ok || !s3Result.buffer) {
          return buildErrorResponse({
            correlationId,
            origem: mode,
            errorCode: s3Result?.errorCode || 'S3_READ_ERROR',
            message: s3Result?.message || 'Erro ao ler arquivo temporário no S3.',
            startedAt,
            logFn
          });
        }

        systemInstruction = VISION_SYSTEM_INSTRUCTION;
        parts = buildVisionParts(s3Result.buffer, s3Validation.contentType);
      }

      const etapa1StartedAt = Date.now();
      const etapa1Result = await geminiGenerateFn({
        systemInstruction,
        parts,
        generationConfig: {
          temperature: 0.1,
          thinkingConfig: { thinkingBudget: 0 }
        }
      });
      const etapa1Ms = Date.now() - etapa1StartedAt;

      if (!etapa1Result?.ok || !etapa1Result.text) {
        return buildErrorResponse({
          correlationId,
          origem: mode,
          errorCode: etapa1Result?.errorCode || 'GEMINI_UNAVAILABLE',
          message: etapa1Result?.message || 'Falha ao normalizar transcrição via Gemini.',
          modeloUtilizado: etapa1Result?.modeloUtilizado,
          startedAt,
          logFn
        });
      }

      const etapa2StartedAt = Date.now();
      const etapa2Result = await formatarClientImpl.formatarJson({
        correlationId,
        origem: mode,
        transcricaoCorrigida: etapa1Result.text
      });
      const etapa2Ms = etapa2Result?.metrics?.latenciaMs ?? (Date.now() - etapa2StartedAt);

      if (!etapa2Result?.ok || !etapa2Result.data) {
        return buildErrorResponse({
          correlationId,
          origem: mode,
          errorCode: etapa2Result?.errorCode || 'SCHEMA_VALIDATION_FAILED',
          message: etapa2Result?.message || 'Falha na etapa de formatação JSON.',
          modeloUtilizado: etapa1Result.modeloUtilizado,
          startedAt,
          logFn
        });
      }

      const totalMs = Date.now() - startedAt;
      logFn({
        correlationId,
        origem: mode,
        ok: true,
        modeloUtilizado: etapa1Result.modeloUtilizado,
        latenciaMs: totalMs,
        errorCode: null
      });

      return {
        ok: true,
        correlationId,
        origem: mode,
        data: etapa2Result.data,
        metrics: {
          etapa1Ms,
          etapa1Modelo: etapa1Result.modeloUtilizado,
          etapa2Ms,
          etapa2Modelo: etapa2Result.metrics?.modeloUtilizado ?? null,
          totalMs
        }
      };
    } catch (_error) {
      return buildErrorResponse({
        correlationId,
        origem: mode,
        errorCode: 'GEMINI_UNAVAILABLE',
        message: 'Erro inesperado na Lambda Corrigir Transcrição.',
        startedAt,
        logFn
      });
    }
  };
}

exports.handler = createHandler();
exports.createHandler = createHandler;
