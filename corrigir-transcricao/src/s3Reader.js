'use strict';

const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
const ALLOWED_PREFIX = 'ocr-temp/';
const ALLOWED_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.pdf'];
const ALLOWED_CONTENT_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'application/pdf'
]);
const DEFAULT_S3_TIMEOUT_MS = 8000;

/**
 * Valida estritamente os metadados de leitura no S3 para impedir path traversal
 * ou acesso indevido a outros prefixos de mídias clínicas.
 */
function validateS3Input(s3Input) {
  if (!s3Input || typeof s3Input !== 'object') {
    return { valid: false, message: 'Objeto s3 ausente no payload S3_IMAGE_FALLBACK.' };
  }

  const bucket = typeof s3Input.bucket === 'string' ? s3Input.bucket.trim() : '';
  const key = typeof s3Input.key === 'string' ? s3Input.key.trim() : '';
  const contentType = typeof s3Input.contentType === 'string' ? s3Input.contentType.trim().toLowerCase() : '';

  if (!bucket || !/^[a-z0-9.-]{3,63}$/.test(bucket)) {
    return { valid: false, message: 'Nome de bucket S3 inválido.' };
  }

  if (!key || !key.startsWith(ALLOWED_PREFIX)) {
    return { valid: false, message: 'Chave S3 deve iniciar com o prefixo permitido ocr-temp/.' };
  }

  if (key.includes('..') || key.includes('\\') || /[\x00-\x1f\x7f]/.test(key)) {
    return { valid: false, message: 'Chave S3 contém sequência proibida.' };
  }

  const lowerKey = key.toLowerCase();
  const hasAllowedExtension = ALLOWED_EXTENSIONS.some((ext) => lowerKey.endsWith(ext));
  if (!hasAllowedExtension) {
    return { valid: false, message: 'Extensão do arquivo S3 não permitida.' };
  }

  if (!ALLOWED_CONTENT_TYPES.has(contentType)) {
    return { valid: false, message: 'Content-Type não permitido para fallback Vision.' };
  }

  return {
    valid: true,
    bucket,
    key,
    contentType
  };
}

async function bodyToBuffer(body) {
  if (!body) {
    return Buffer.alloc(0);
  }
  if (Buffer.isBuffer(body)) {
    return body;
  }
  if (body instanceof Uint8Array) {
    return Buffer.from(body);
  }
  if (typeof body.transformToByteArray === 'function') {
    const bytes = await body.transformToByteArray();
    return Buffer.from(bytes);
  }
  if (Symbol.asyncIterator in body) {
    const chunks = [];
    let total = 0;
    for await (const chunk of body) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > MAX_FILE_BYTES) {
        throw new Error('FILE_TOO_LARGE');
      }
      chunks.push(buf);
    }
    return Buffer.concat(chunks);
  }
  throw new Error('UNSUPPORTED_S3_BODY');
}

class S3Reader {
  constructor(options = {}) {
    this._customClient = options.client || null;
    this._customGetObjectCommand = options.GetObjectCommand || null;
    this._cachedSdkClient = null;
    this._cachedRegion = null;
  }

  _getS3Sdk() {
    if (this._customClient && this._customGetObjectCommand) {
      return {
        client: this._customClient,
        GetObjectCommand: this._customGetObjectCommand
      };
    }

    const { S3Client, GetObjectCommand } = require('@aws-sdk/client-s3');
    const region = process.env.AWS_REGION || 'us-east-1';

    if (!this._cachedSdkClient || this._cachedRegion !== region) {
      this._cachedSdkClient = new S3Client({ region });
      this._cachedRegion = region;
    }

    return {
      client: this._customClient || this._cachedSdkClient,
      GetObjectCommand: this._customGetObjectCommand || GetObjectCommand
    };
  }

  async readObject({ bucket, key, timeoutMs = DEFAULT_S3_TIMEOUT_MS }) {
    const { client, GetObjectCommand } = this._getS3Sdk();
    const command = new GetObjectCommand({ Bucket: bucket, Key: key });

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await client.send(command, { abortSignal: controller.signal });

      if (typeof response?.ContentLength === 'number' && response.ContentLength > MAX_FILE_BYTES) {
        return {
          ok: false,
          errorCode: 'INVALID_PAYLOAD',
          message: 'Arquivo temporário excede o limite de 10 MB.'
        };
      }

      const buffer = await bodyToBuffer(response?.Body);
      if (buffer.length === 0) {
        return {
          ok: false,
          errorCode: 'S3_READ_ERROR',
          message: 'Arquivo temporário no S3 está vazio.'
        };
      }
      if (buffer.length > MAX_FILE_BYTES) {
        return {
          ok: false,
          errorCode: 'INVALID_PAYLOAD',
          message: 'Arquivo temporário excede o limite de 10 MB.'
        };
      }

      return {
        ok: true,
        buffer
      };
    } catch (error) {
      if (error?.message === 'FILE_TOO_LARGE') {
        return {
          ok: false,
          errorCode: 'INVALID_PAYLOAD',
          message: 'Arquivo temporário excede o limite de 10 MB.'
        };
      }
      return {
        ok: false,
        errorCode: 'S3_READ_ERROR',
        message: 'Falha ao ler arquivo temporário no S3.'
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

const s3Reader = new S3Reader();

module.exports = s3Reader;
module.exports.S3Reader = S3Reader;
module.exports.validateS3Input = validateS3Input;
module.exports.MAX_FILE_BYTES = MAX_FILE_BYTES;
