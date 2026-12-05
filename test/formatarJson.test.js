const { test, describe } = require('node:test');
const assert = require('node:assert');

const {
  PERGUNTAS_KEYS,
  PERGUNTAS_COM_DETALHES,
  GEMINI_RESPONSE_SCHEMA,
  parseAndValidateAnamneseJson
} = require('../formatar-json/src/schema');
const { createHandler } = require('../formatar-json/src/index');

function buildFullValidJson(overrides = {}) {
  return JSON.stringify({
    ficha_anamnese: {
      metadados: { data_preenchimento: '03/12/2026' },
      perguntas: {
        q1_tratamento_medico: { resposta_sim: true, detalhes: 'Uso de Losartana' },
        q2_dores_cabeca_face_ouvido_articulacao: { resposta_sim: false },
        q3_alergia_medicamento: { resposta_sim: true, detalhes: 'Dipirona' },
        q4_reacao_anestesia_local: { resposta_sim: false },
        q5_sensibilidade_dentes: { resposta_sim: true },
        q6_range_dentes_apertamento: { resposta_sim: false },
        q7_gengiva_sangra_frequencia: { resposta_sim: false },
        q8_tem_algum_habito: { resposta_sim: false, detalhes: '   ' },
        q9_diabetico_ou_historico_familiar: { resposta_sim: false },
        q10_sangramento_excessivo_cortes: { resposta_sim: false },
        q11_problema_cardiaco: { resposta_sim: false, detalhes: null },
        q12_pressao_arterial_normal: { resposta_sim: false, detalhes: 'Hipertensão controlada' },
        q13_desmaio_ataques_epilepsia_convulsao: { resposta_sim: false },
        q14_esta_gravida: { resposta_sim: false },
        ...overrides
      },
      declaracao_veracidade: true
    }
  });
}

describe('Lambda 2 (Formatar JSON) - Schema e Validação Determinística', () => {
  test('GEMINI_RESPONSE_SCHEMA deve declarar todas as 14 perguntas e incluir detalhes em q1, q3, q8, q11 e q12', () => {
    const props = GEMINI_RESPONSE_SCHEMA.properties.ficha_anamnese.properties.perguntas.properties;
    assert.strictEqual(Object.keys(props).length, 14);

    for (const key of PERGUNTAS_KEYS) {
      assert.ok(props[key], `Faltando schema para ${key}`);
      assert.strictEqual(props[key].properties.resposta_sim.type, 'BOOLEAN');
      if (PERGUNTAS_COM_DETALHES.has(key)) {
        assert.strictEqual(props[key].properties.detalhes.type, 'STRING');
      }
    }

    assert.ok(props.q12_pressao_arterial_normal.properties.detalhes);
  });

  test('Deve converter e validar todas as 14 perguntas incluindo q12_pressao_arterial_normal.detalhes e normalizar strings vazias', () => {
    const result = parseAndValidateAnamneseJson(buildFullValidJson());

    assert.strictEqual(result.valid, true);
    const perguntas = result.data.ficha_anamnese.perguntas;
    assert.strictEqual(perguntas.q1_tratamento_medico.resposta_sim, true);
    assert.strictEqual(perguntas.q1_tratamento_medico.detalhes, 'Uso de Losartana');
    assert.strictEqual(perguntas.q8_tem_algum_habito.detalhes, null);
    assert.strictEqual(perguntas.q12_pressao_arterial_normal.resposta_sim, false);
    assert.strictEqual(perguntas.q12_pressao_arterial_normal.detalhes, 'Hipertensão controlada');
    assert.strictEqual(result.data.ficha_anamnese.metadados.data_preenchimento, '03/12/2026');
    assert.strictEqual(result.data.ficha_anamnese.declaracao_veracidade, true);
  });

  test('Deve preencher perguntas ausentes com resposta_sim: null (e detalhes: null quando aplicável)', () => {
    const partial = JSON.stringify({
      ficha_anamnese: {
        metadados: { data_preenchimento: '   ' },
        perguntas: {
          q1_tratamento_medico: { resposta_sim: null, detalhes: '' }
        },
        declaracao_veracidade: null
      }
    });

    const result = parseAndValidateAnamneseJson(partial);
    assert.strictEqual(result.valid, true);
    assert.strictEqual(result.data.ficha_anamnese.metadados.data_preenchimento, null);
    assert.strictEqual(result.data.ficha_anamnese.perguntas.q1_tratamento_medico.detalhes, null);
    assert.strictEqual(result.data.ficha_anamnese.perguntas.q12_pressao_arterial_normal.resposta_sim, null);
    assert.strictEqual(result.data.ficha_anamnese.perguntas.q12_pressao_arterial_normal.detalhes, null);
    assert.strictEqual(result.data.ficha_anamnese.perguntas.q14_esta_gravida.resposta_sim, null);
  });

  test('Deve rejeitar JSON malformado ou com tipos inválidos com SCHEMA_VALIDATION_FAILED', () => {
    assert.strictEqual(parseAndValidateAnamneseJson('{invalido').errorCode, 'SCHEMA_VALIDATION_FAILED');
    assert.strictEqual(parseAndValidateAnamneseJson('{"outro": 1}').errorCode, 'SCHEMA_VALIDATION_FAILED');

    const wrongType = buildFullValidJson({
      q1_tratamento_medico: { resposta_sim: 'sim', detalhes: 'abc' }
    });
    const res = parseAndValidateAnamneseJson(wrongType);
    assert.strictEqual(res.valid, false);
    assert.strictEqual(res.errorCode, 'SCHEMA_VALIDATION_FAILED');
  });
});

describe('Lambda 2 (Formatar JSON) - Handler', () => {
  test('Deve invocar Gemini com Structured Outputs (responseMimeType + responseSchema) e retornar JSON validado', async () => {
    let capturedGenerationConfig = null;
    const logs = [];

    const handler = createHandler({
      generateContent: async ({ generationConfig }) => {
        capturedGenerationConfig = generationConfig;
        return {
          ok: true,
          text: buildFullValidJson(),
          modeloUtilizado: 'gemini-2.5-flash',
          latenciaMs: 410
        };
      },
      log: (entry) => logs.push(entry)
    });

    const response = await handler({
      correlationId: 'corr-fmt-1',
      origem: 'TEXTRACT_TEXT',
      transcricaoCorrigida: '1. Tratamento médico: [MARCADO: SIM] - Uso de Losartana'
    });

    assert.strictEqual(response.ok, true);
    assert.strictEqual(response.correlationId, 'corr-fmt-1');
    assert.strictEqual(capturedGenerationConfig.responseMimeType, 'application/json');
    assert.strictEqual(capturedGenerationConfig.temperature, 0.0);
    assert.strictEqual(capturedGenerationConfig.thinkingConfig.thinkingBudget, 0);
    assert.deepStrictEqual(capturedGenerationConfig.responseSchema, GEMINI_RESPONSE_SCHEMA);
    assert.strictEqual(response.data.ficha_anamnese.perguntas.q12_pressao_arterial_normal.detalhes, 'Hipertensão controlada');
    assert.strictEqual(logs.length, 1);
    assert.strictEqual(logs[0].ok, true);
    assert.ok(!JSON.stringify(logs[0]).includes('Losartana'));
  });

  test('Deve retornar INVALID_PAYLOAD para transcricaoCorrigida vazia', async () => {
    const handler = createHandler({ log: () => {} });
    const response = await handler({ correlationId: 'corr-empty', transcricaoCorrigida: '   ' });
    assert.strictEqual(response.ok, false);
    assert.strictEqual(response.errorCode, 'INVALID_PAYLOAD');
  });

  test('Deve retornar SCHEMA_VALIDATION_FAILED se IA devolver payload corrompido', async () => {
    const handler = createHandler({
      generateContent: async () => ({
        ok: true,
        text: '{"ficha_anamnese": {"perguntas": "invalido"}}',
        modeloUtilizado: 'gemini-2.5-flash',
        latenciaMs: 120
      }),
      log: () => {}
    });

    const response = await handler({
      correlationId: 'corr-corrupt',
      origem: 'TEXTRACT_TEXT',
      transcricaoCorrigida: '1. Tratamento: [MARCADO: SIM]'
    });

    assert.strictEqual(response.ok, false);
    assert.strictEqual(response.errorCode, 'SCHEMA_VALIDATION_FAILED');
  });
});
