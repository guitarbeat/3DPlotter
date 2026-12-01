import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAX_TRACE_IMAGE_BYTES,
  traceImageBufferToSvg,
  type ServerTraceRequestOptions,
} from './src/server/traceService';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, tracer: 'vtracer' });
  });

  app.post('/api/trace', express.json({ limit: '11mb' }), (req, res) => {
    try {
      const body = req.body as {
        imageBase64?: unknown;
        options?: ServerTraceRequestOptions;
      };
      if (!body || typeof body.imageBase64 !== 'string' || body.imageBase64.length === 0) {
        res.status(400).json({ error: 'Missing imageBase64 payload.' });
        return;
      }

      const stripped = body.imageBase64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
      const buffer = Buffer.from(stripped, 'base64');
      if (buffer.length === 0 || buffer.length > MAX_TRACE_IMAGE_BYTES) {
        res.status(413).json({ error: 'Image must be non-empty and at most 8 MB.' });
        return;
      }

      const opts: ServerTraceRequestOptions =
        body.options && typeof body.options === 'object' ? body.options : {};

      const result = traceImageBufferToSvg(buffer, opts);
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Vector tracing failed.';
      res.status(400).json({ error: message });
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`X2D Craft Studio server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start X2D Craft Studio server:', err);
  process.exit(1);
});
