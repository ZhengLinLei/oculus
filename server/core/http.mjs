export function json(response, status, value, headers = {}) {
  response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  response.end(JSON.stringify(value));
}

/**
 * Reads a request body of at most `limit` bytes. Resolves null as soon as the body is known to be larger,
 * without reading the rest; answer with `rejectOversized`, which closes the connection.
 */
export function readBody(request, limit) {
  const declared = Number(request.headers?.['content-length']);
  if (Number.isFinite(declared) && declared > limit) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const onData = chunk => {
      size += chunk.length;
      if (size <= limit) return chunks.push(chunk);
      request.off('data', onData);
      request.pause();
      resolve(null);
    };
    request.on('data', onData);
    request.once('end', () => resolve(Buffer.concat(chunks)));
    request.once('error', reject);
  });
}

export function rejectOversized(request, response, error) {
  json(response, 413, { error }, { Connection: 'close' });
  response.once?.('finish', () => request.destroy?.());
}
