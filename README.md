# Lumina — Lambdas de OCR de Anamnese (`Lambda-OCR`)

Microserviços serverless (Node.js 20.x, **zero dependências npm em runtime**) que desacoplam o pipeline de IA da digitalização de fichas de anamnese do Back-end Spring Boot:

1. **`lumina-ocr-corrigir-transcricao-{env}` (`corrigir-transcricao/src/index.js`)**
   - Modo `TEXTRACT_TEXT`: limpa e normaliza texto bruto do AWS Textract, redigindo PII do cabeçalho (LGPD) e protegendo contra prompt injection.
   - Modo `S3_IMAGE_FALLBACK`: lê arquivo temporário de `ocr-temp/` no S3 (`<= 10 MB`), executa Gemini Vision e gera a transcrição clínica limpa.
   - Invoca sincronamente a Lambda `Formatar JSON` (`RequestResponse`) e retorna o envelope consolidado ao Back-end.
2. **`lumina-ocr-formatar-json-{env}` (`formatar-json/src/index.js`)**
   - Converte a transcrição limpa em JSON estrito das 14 perguntas da anamnese usando **Structured Outputs (`responseMimeType: "application/json"` + `responseSchema`)** do Gemini e validação determinística em código (`schema.js`).

## Comandos locais

```bash
npm install
npm test
npm run build:all
```
