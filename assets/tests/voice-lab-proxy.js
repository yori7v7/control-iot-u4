const limit = 2 * 1024 * 1024 + 8192;

export async function relayVoiceLab(request, response, pathname, port) {
  const health = pathname === '/voice/lab/health' && request.method === 'GET';
  const interpret = pathname === '/voice/lab/interpret' && request.method === 'POST';
  if (!health && !interpret) return false;
  const unavailable = () => response.writeHead(503, { 'Content-Type': 'application/json' })
    .end(JSON.stringify({ detail: 'Laboratorio local de voz no disponible.' }));
  const incoming = request.headers.host;
  const allowed = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!allowed.includes(incoming) || (interpret && (request.headers.origin !== `http://${incoming}` ||
      request.headers['sec-fetch-site'] !== 'same-origin'))) {
    response.writeHead(403).end();
    return true;
  }
  const controller = new AbortController();
  response.once('close', () => controller.abort());
  try {
    const headers = { Origin: 'http://127.0.0.1:8002' };
    const options = { method: request.method, headers, redirect: 'error',
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(interpret ? 45000 : 2400)]) };
    if (interpret) {
      if (!request.headers['content-type']?.startsWith('multipart/form-data;')) {
        response.writeHead(415).end();
        return true;
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > limit) {
          response.writeHead(413).end();
          return true;
        }
        chunks.push(chunk);
      }
      headers['Content-Type'] = request.headers['content-type'];
      options.body = Buffer.concat(chunks, size);
    }
    const upstream = await fetch('http://127.0.0.1:8002' + pathname, options);
    const data = await upstream.text();
    const forwarded = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    const diagnostic = upstream.headers.get('X-Voice-Diagnostic');
    if (diagnostic) forwarded['X-Voice-Diagnostic'] = diagnostic;
    response.writeHead(upstream.status, forwarded).end(data);
  } catch {
    if (!response.destroyed) unavailable();
  }
  return true;
}
