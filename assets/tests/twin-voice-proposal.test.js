import assert from 'node:assert/strict';
import { test } from 'node:test';
import { textProposal, normalizeTimedDirection } from '../js/modalities/source/voice/proposal.js';
import { createVoiceService } from '../js/modalities/source/voice/service.js';
import phrases from '../js/modalities/source/voice/phrases.js';

const orders = [
  ['Avanza durante diez segundos a la izquierda', 5, 10000],
  ['Avanza hacia la izquierda durante diez segundos', 5, 10000],
  ['Retrocede durante tres segundos hacia la derecha', 10, 3000],
  ['Haz lo contrario de retroceder y ve al lado opuesto de la derecha', 5, 5000],
  ['Recula por 700 milisegundos a mano izquierda', 6, 700],
  ['Échate para atrás durante un segundo y medio a tu derecha', 10, 1500],
];
test('conserva sintaxis compuesta, mueve un complemento de tiempo y prueba ambos modos', () => {
  for (const [text, code, duration] of orders) {
    assert.deepEqual(textProposal(text, phrases, 'extendido'), {
      valido: true, transcripcion: text, codigo: code, duracion_ms: duration,
    });
  }
  assert.equal(textProposal(orders[0][0], phrases, 'academico').valido, false);
  assert.equal(textProposal(orders[4][0], phrases, 'academico').valido, true);
  for (const text of ['No avances durante diez segundos a la izquierda', 'Avanza durante tres segundos a la izquierda y retrocede',
    'Avanza durante once segundos a la derecha', 'Ve a la izquierda o a la derecha', 'Avanza por 0 segundos a la izquierda',
    'Avanza durante tres segundos a la izquierda durante un segundo']) {
    assert.equal(textProposal(text, phrases, 'extendido').valido, false, text);
  }
});

test('el adaptador usa multipart y Bearer, y sólo recupera el diagnóstico sintáctico específico', async () => {
  const [transcripcion] = orders[0];
  let diagnostic = 'intencion_no_verificable';
  let calls = 0;
  const service = createVoiceService({ providerBase: 'https://example.test/voice', local: false,
    fetchImpl: async (url, options) => {
      calls++;
      assert.equal(url, 'https://example.test/voice/interpret');
      assert.equal(options.headers.Authorization, 'Bearer comprador-fixture');
      assert.equal(options.body.get('proveedor'), 'groq');
      assert.equal(options.body.get('modo'), 'extendido');
      assert.ok(options.body.get('audio').size > 0);
      return Response.json({ valido: false, transcripcion, codigo: null, duracion_ms: 0 },
        { headers: { 'X-Voice-Diagnostic': diagnostic } });
    },
  });
  const args = [new Blob(['audio ficticio'], { type: 'audio/webm' }), 'comprador-fixture', new AbortController().signal, 'extendido'];
  assert.equal(normalizeTimedDirection(transcripcion, phrases), 'avanza a la izquierda durante diez segundos');
  assert.equal((await service.interpret(...args)).proposal.codigo, 5);
  for (const reason of ['sin_permiso', 'rechazo_modelo', 'discrepancia_semantica', 'duracion_fuera_rango']) {
    diagnostic = reason;
    assert.equal((await service.interpret(...args)).proposal.valido, false);
  }
  assert.equal(calls, 5);
});
