export default {
  async fetch(req, env) {
    const u = new URL(req.url);
    const p = u.pathname;
    if (req.headers.get('x-upload-token') !== env.TOKEN) {
      return new Response('forbidden', { status: 403 });
    }
    const key = u.searchParams.get('key');
    const uploadId = u.searchParams.get('uploadId');
    try {
      if (p === '/mpu') {
        if (!key) return new Response('key required', { status: 400 });
        const up = await env.BUCKET.createMultipartUpload(key, {
          httpMetadata: { contentType: 'application/octet-stream' }
        });
        return Response.json({ uploadId: up.uploadId, key: up.key });
      }
      if (p === '/part') {
        const n = Number(u.searchParams.get('n') || '0');
        if (!key || !uploadId || !n) return new Response('key/uploadId/n required', { status: 400 });
        if (!req.body) return new Response('body required', { status: 400 });
        const up = env.BUCKET.resumeMultipartUpload(key, uploadId);
        const part = await up.uploadPart(n, req.body);
        return Response.json({ partNumber: part.partNumber, etag: part.etag });
      }
      if (p === '/complete') {
        if (!key || !uploadId) return new Response('key/uploadId required', { status: 400 });
        const up = env.BUCKET.resumeMultipartUpload(key, uploadId);
        const body = await req.json();
        if (!body || !Array.isArray(body.parts)) return new Response('parts required', { status: 400 });
        const obj = await up.complete(body.parts);
        return Response.json({ key: obj.key, size: obj.size, etag: obj.etag });
      }
      if (p === '/abort') {
        const up = env.BUCKET.resumeMultipartUpload(key, uploadId);
        await up.abort();
        return Response.json({ aborted: true });
      }
      return new Response('not found', { status: 404 });
    } catch (e) {
      return new Response('err: ' + ((e && e.message) || String(e)), { status: 500 });
    }
  }
};
