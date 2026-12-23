/**
 * The real app on an in-memory database, for trying the UI without touching Supabase.
 * Everything is lost on exit. Admin login: admin / test-password.
 *   bun run test/dev-server.ts
 */
import { buildAssets } from '../src/server/bundle.ts';
import { testApp } from './memory-backend.ts';

const port = Number(process.env.PORT || 3100);
const origin = `http://localhost:${port}`;
const { app, stored } = testApp({ publicBaseUrl: origin }, await buildAssets(), origin);

Bun.serve({
  port,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (!pathname.startsWith('/mem/')) return app.fetch(request, { ip: 'dev' });
    const path = decodeURIComponent(pathname.slice(5));
    if (request.method === 'PUT') {
      stored.set(path, new Uint8Array(await request.arrayBuffer()));
      return Response.json({});
    }
    const bytes = stored.get(path);
    return bytes ? new Response(bytes.slice(), { headers: { 'content-type': 'audio/wav' } }) : new Response(null, { status: 404 });
  },
});
console.log(`Test server (in-memory data) on ${origin}`);
