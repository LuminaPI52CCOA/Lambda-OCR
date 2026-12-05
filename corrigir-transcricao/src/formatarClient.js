'use strict';

const DEFAULT_FORMATAR_TIMEOUT_MS = 26000;

function parsePositiveMs(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.trunc(parsed) : fallback;
}

class FormatarJsonClient {
  constructor(options = {}) {
    this._customClient = options.client || null;
    this._customInvokeCommand = options.InvokeCommand || null;
    this._cachedSdkClient = null;
    this._cachedRegion = null;
  }

  _getLambdaSdk() {
    if (this._customClient && this._customInvokeCommand) {
      return {
        client: this._customClient,
        InvokeCommand: this._customInvokeCommand
      };
    }

    const { LambdaClient, InvokeCommand } = require('@aws-sdk/client-lambda');
    const region = process.env.AWS_REGION || 'us-east-1';

    if (!this._cachedSdkClient || this._cachedRegion !== region) {
      this._cachedSdkClient = new LambdaClient({ region });
      this._cachedRegion = region;
    }

    return {
      client: this._customClient || this._cachedSdkClient,
      InvokeCommand: this._customInvokeCommand || InvokeCommand
    };
  }

  /**
   * Invoca sincronamente a Lambda 2 (Formatar JSON) via RequestResponse com teto rígido via AbortController.
   */
  async formatarJson({ correlationId, origem, transcricaoCorrigida, functionName, timeoutMs }) {
    const targetFunctionName = (functionName ?? process.env.FORMATAR_JSON_LAMBDA_NAME ?? '').trim();
    if (!targetFunctionName) {
      return {
        ok: false,
        errorCode: 'GEMINI_UNAVAILABLE',
        message: 'FORMATAR_JSON_LAMBDA_NAME não configurado.'
      };
    }

    const effectiveTimeoutMs = parsePositiveMs(
      timeoutMs ?? process.env.FORMATAR_TIMEOUT_MS,
      DEFAULT_FORMATAR_TIMEOUT_MS
    );

    const { client, InvokeCommand } = this._getLambdaSdk();
    const payload = {
      correlationId: correlationId || null,
      origem: origem || null,
      transcricaoCorrigida
    };

    const command = new InvokeCommand({
      FunctionName: targetFunctionName,
      InvocationType: 'RequestResponse',
      Payload: Buffer.from(JSON.stringify(payload), 'utf8')
    });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), effectiveTimeoutMs);

    try {
      const response = await client.send(command, { abortSignal: controller.signal });

      if (response?.FunctionError) {
        return {
          ok: false,
          errorCode: 'GEMINI_UNAVAILABLE',
          message: `Erro na Lambda Formatar JSON (${response.FunctionError}).`
        };
      }

      if (!response?.Payload) {
        return {
          ok: false,
          errorCode: 'SCHEMA_VALIDATION_FAILED',
          message: 'Resposta vazia da Lambda Formatar JSON.'
        };
      }

      const parsed = JSON.parse(Buffer.from(response.Payload).toString('utf8'));
      return parsed;
    } catch (error) {
      const isTimeout = error?.name === 'AbortError' || error?.name === 'TimeoutError';
      return {
        ok: false,
        errorCode: 'GEMINI_UNAVAILABLE',
        message: isTimeout
          ? 'Timeout ao invocar a Lambda Formatar JSON.'
          : 'Falha ao invocar a Lambda Formatar JSON.'
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

const formatarJsonClient = new FormatarJsonClient();

module.exports = formatarJsonClient;
module.exports.FormatarJsonClient = FormatarJsonClient;
module.exports.DEFAULT_FORMATAR_TIMEOUT_MS = DEFAULT_FORMATAR_TIMEOUT_MS;
