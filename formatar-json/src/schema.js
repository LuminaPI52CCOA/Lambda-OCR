'use strict';

const PERGUNTAS_COM_DETALHES = new Set([
  'q1_tratamento_medico',
  'q3_alergia_medicamento',
  'q8_tem_algum_habito',
  'q11_problema_cardiaco',
  'q12_pressao_arterial_normal'
]);

const PERGUNTAS_KEYS = [
  'q1_tratamento_medico',
  'q2_dores_cabeca_face_ouvido_articulacao',
  'q3_alergia_medicamento',
  'q4_reacao_anestesia_local',
  'q5_sensibilidade_dentes',
  'q6_range_dentes_apertamento',
  'q7_gengiva_sangra_frequencia',
  'q8_tem_algum_habito',
  'q9_diabetico_ou_historico_familiar',
  'q10_sangramento_excessivo_cortes',
  'q11_problema_cardiaco',
  'q12_pressao_arterial_normal',
  'q13_desmaio_ataques_epilepsia_convulsao',
  'q14_esta_gravida'
];

function buildQuestionSchema(hasDetails) {
  const properties = {
    resposta_sim: { type: 'BOOLEAN', nullable: true }
  };
  if (hasDetails) {
    properties.detalhes = { type: 'STRING', nullable: true };
  }
  return {
    type: 'OBJECT',
    required: hasDetails ? ['resposta_sim', 'detalhes'] : ['resposta_sim'],
    properties
  };
}

const perguntasProperties = {};
for (const key of PERGUNTAS_KEYS) {
  perguntasProperties[key] = buildQuestionSchema(PERGUNTAS_COM_DETALHES.has(key));
}

const GEMINI_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  required: ['ficha_anamnese'],
  properties: {
    ficha_anamnese: {
      type: 'OBJECT',
      required: ['metadados', 'perguntas', 'declaracao_veracidade'],
      properties: {
        metadados: {
          type: 'OBJECT',
          properties: {
            data_preenchimento: { type: 'STRING', nullable: true }
          }
        },
        perguntas: {
          type: 'OBJECT',
          required: [...PERGUNTAS_KEYS],
          properties: perguntasProperties
        },
        declaracao_veracidade: { type: 'BOOLEAN', nullable: true }
      }
    }
  }
};

function stripCodeFences(rawText) {
  return rawText
    .replace(/^\s*```(?:json)?\s*/i, '')
    .replace(/\s*```\s*$/i, '')
    .trim();
}

function normalizeNullableString(value) {
  if (value === null || value === undefined) {
    return { valid: true, value: null };
  }
  if (typeof value !== 'string') {
    return { valid: false, value: null };
  }
  const trimmed = value.trim();
  return { valid: true, value: trimmed.length > 0 ? trimmed : null };
}

function normalizeNullableBoolean(value) {
  if (value === null || value === undefined) {
    return { valid: true, value: null };
  }
  if (typeof value !== 'boolean') {
    return { valid: false, value: null };
  }
  return { valid: true, value };
}

/**
 * Valida e normaliza de forma determinística o JSON retornado pelo Gemini,
 * garantindo aderência total ao OcrRespostaDTO do Back-end.
 */
function parseAndValidateAnamneseJson(rawText) {
  if (typeof rawText !== 'string' || rawText.trim().length === 0) {
    return {
      valid: false,
      data: null,
      errorCode: 'SCHEMA_VALIDATION_FAILED',
      message: 'Resposta JSON vazia da etapa de formatação.'
    };
  }

  let parsed;
  try {
    parsed = JSON.parse(stripCodeFences(rawText));
  } catch (_err) {
    return {
      valid: false,
      data: null,
      errorCode: 'SCHEMA_VALIDATION_FAILED',
      message: 'JSON malformado retornado pela IA.'
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      valid: false,
      data: null,
      errorCode: 'SCHEMA_VALIDATION_FAILED',
      message: 'Objeto raiz inválido.'
    };
  }

  const ficha = parsed.ficha_anamnese;
  if (!ficha || typeof ficha !== 'object' || Array.isArray(ficha)) {
    return {
      valid: false,
      data: null,
      errorCode: 'SCHEMA_VALIDATION_FAILED',
      message: 'Campo obrigatório ficha_anamnese ausente ou inválido.'
    };
  }

  const rawPerguntas = ficha.perguntas;
  if (!rawPerguntas || typeof rawPerguntas !== 'object' || Array.isArray(rawPerguntas)) {
    return {
      valid: false,
      data: null,
      errorCode: 'SCHEMA_VALIDATION_FAILED',
      message: 'Campo obrigatório ficha_anamnese.perguntas ausente ou inválido.'
    };
  }

  const rawDataPreenchimento = ficha.metadados && typeof ficha.metadados === 'object'
    ? ficha.metadados.data_preenchimento
    : null;
  const dataPreenchimentoCheck = normalizeNullableString(rawDataPreenchimento);
  if (!dataPreenchimentoCheck.valid) {
    return {
      valid: false,
      data: null,
      errorCode: 'SCHEMA_VALIDATION_FAILED',
      message: 'Campo metadados.data_preenchimento com tipo inválido.'
    };
  }

  const veracidadeCheck = normalizeNullableBoolean(ficha.declaracao_veracidade);
  if (!veracidadeCheck.valid) {
    return {
      valid: false,
      data: null,
      errorCode: 'SCHEMA_VALIDATION_FAILED',
      message: 'Campo declaracao_veracidade com tipo inválido.'
    };
  }

  const normalizedPerguntas = {};
  for (const key of PERGUNTAS_KEYS) {
    const hasDetails = PERGUNTAS_COM_DETALHES.has(key);
    const rawItem = rawPerguntas[key];

    if (rawItem === undefined || rawItem === null) {
      normalizedPerguntas[key] = hasDetails
        ? { resposta_sim: null, detalhes: null }
        : { resposta_sim: null };
      continue;
    }

    if (typeof rawItem !== 'object' || Array.isArray(rawItem)) {
      return {
        valid: false,
        data: null,
        errorCode: 'SCHEMA_VALIDATION_FAILED',
        message: `Pergunta ${key} possui formato inválido.`
      };
    }

    const respCheck = normalizeNullableBoolean(rawItem.resposta_sim);
    if (!respCheck.valid) {
      return {
        valid: false,
        data: null,
        errorCode: 'SCHEMA_VALIDATION_FAILED',
        message: `Pergunta ${key}.resposta_sim deve ser boolean ou null.`
      };
    }

    if (hasDetails) {
      const detalhesCheck = normalizeNullableString(rawItem.detalhes);
      if (!detalhesCheck.valid) {
        return {
          valid: false,
          data: null,
          errorCode: 'SCHEMA_VALIDATION_FAILED',
          message: `Pergunta ${key}.detalhes deve ser string ou null.`
        };
      }
      normalizedPerguntas[key] = {
        resposta_sim: respCheck.value,
        detalhes: detalhesCheck.value
      };
    } else {
      normalizedPerguntas[key] = {
        resposta_sim: respCheck.value
      };
    }
  }

  return {
    valid: true,
    errorCode: null,
    message: null,
    data: {
      ficha_anamnese: {
        metadados: {
          data_preenchimento: dataPreenchimentoCheck.value
        },
        perguntas: normalizedPerguntas,
        declaracao_veracidade: veracidadeCheck.value
      }
    }
  };
}

module.exports = {
  PERGUNTAS_KEYS,
  PERGUNTAS_COM_DETALHES,
  GEMINI_RESPONSE_SCHEMA,
  parseAndValidateAnamneseJson
};
