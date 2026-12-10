import assert from 'node:assert/strict';
import { test } from 'node:test';
import { textProposal } from '../js/modalities/source/voice/proposal.js';
import phrases from '../js/modalities/source/voice/phrases.js';

const orders = [
  ['Avanza durante diez segundos a la izquierda', 5, 10000],
  ['Avanza hacia la izquierda durante diez segundos', 5, 10000],
  ['Retrocede durante tres segundos hacia la derecha', 10, 3000],
  ['Haz lo contrario de retroceder y ve al lado opuesto de la derecha', 5, 5000],
  ['Recula por 700 milisegundos a mano izquierda', 6, 700],
  ['Échate para atrás durante un segundo y medio a tu derecha', 10, 1500],
];

test('Voz comparte el diagnóstico pendiente y reutiliza la respuesta vigente', async () => {
  let calls = 0;
  let complete;
  const service = createVoiceService({ providerBase: 'https://example.test/voice', local: false,
    fetchImpl: () => {
      calls++;
      return new Promise(resolve => { complete = resolve; });
    },
  });
  const aborted = new AbortController();
  const cancelled = service.health(aborted.signal);
  const reading = service.health();
  aborted.abort();
  complete(Response.json({ status: 'ok', providers: { groq: {
    configurado: true, conectividad: 'respuesta_observada',
  } } }));
  await assert.rejects(cancelled, { name: 'AbortError' });
  assert.deepEqual(await reading, { configured: true, connectivity: 'respuesta_observada' });
  assert.deepEqual(await service.health(), await reading);
  assert.equal(calls, 1);
});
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

test('el adaptador usa multipart y Bearer y conserva todos los rechazos del servidor', async () => {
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
      return Response.json(diagnostic ? { valido: false, transcripcion, codigo: null, duracion_ms: 0 }
        : { valido: true, transcripcion, codigo: 5, duracion_ms: 10000 },
        { headers: { 'X-Voice-Diagnostic': diagnostic } });
    },
  });
  const args = [new Blob(['audio ficticio'], { type: 'audio/webm' }), 'comprador-fixture', new AbortController().signal, 'extendido'];
  const rejected = await service.interpret(...args);
  assert.equal(rejected.proposal.valido, false);
  assert.match(rejected.rejection, /servidor no pudo verificar/);
  for (const reason of ['sin_permiso', 'rechazo_modelo', 'discrepancia_semantica', 'duracion_fuera_rango']) {
    diagnostic = reason;
    assert.equal((await service.interpret(...args)).proposal.valido, false);
  }
  diagnostic = '';
  assert.deepEqual((await service.interpret(...args)).proposal, { valido: true, transcripcion, codigo: 5, duracion_ms: 10000 });
  assert.equal(calls, 6);
});

test('distingue configuración y conectividad observada, exige autorización y controla los errores HTTP', async () => {
  let status = 200;
  let calls = 0;
  const service = createVoiceService({ providerBase: 'https://example.test/voice', local: false,
    fetchImpl: async url => {
      calls++;
      if (url.endsWith('/health')) return Response.json({ status: 'ok',
        providers: { groq: { configurado: true, conectividad: 'no_verificada' } } });
      return new Response('respuesta opaca', { status });
    },
  });
  const signal = new AbortController().signal;
  const clip = new Blob(['audio ficticio'], { type: 'audio/webm' });
  assert.deepEqual(await service.health(signal), { configured: true, connectivity: 'no_verificada' });
  await assert.rejects(service.interpret(clip, '', signal, 'academico'), /comprador/);
  assert.equal(calls, 1);
  for (const [code, message] of [[401, /sesión de comprador/], [403, /unidad 1/], [429, /límite de solicitudes/],
    [502, /interpretación válida/], [503, /disponibles/], [504, /tiempo de espera/]]) {
    status = code;
    await assert.rejects(service.interpret(clip, 'comprador-fixture', signal, 'academico'), message);
  }
  status = 200;
  await assert.rejects(service.interpret(clip, 'comprador-fixture', signal, 'academico'), /respuesta no válida/);
});
import { createVoiceService } from '../js/modalities/source/voice/service.js';
