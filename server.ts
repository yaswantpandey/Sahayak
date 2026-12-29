import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import { createApp } from './server/app.ts';
import { jobsStore } from './server/jobsStore.ts';
import { attachRealtimeServer } from './server/realtime.ts';

const PORT = Number(process.env.PORT ?? 3000);
const isProd = process.env.NODE_ENV === 'production';

async function startServer(): Promise<void> {
  const app = createApp();
  // Mount Vite middleware in dev, static dist in production
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);
  attachRealtimeServer(httpServer, (userId, role, jobId) =>
    jobsStore.canUserAccessJob(userId, role, jobId)
  );

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Sahayak server (HTTP + Socket.IO) listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Sahayak server:', err);
  process.exit(1);
});
