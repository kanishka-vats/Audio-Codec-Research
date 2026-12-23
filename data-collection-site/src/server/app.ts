import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import { adminRoutes } from './admin.ts';
import type { Asset } from './bundle.ts';
import type { Deps, Env } from './context.ts';
import { listenerRoutes } from './listening.ts';
import { participantRoutes } from './participant.ts';

export function createApp(deps: Deps, assets: Map<string, Asset>, storageOrigin: string) {
  const app = new Hono<Env>();
  const csp = [
    "default-src 'self'",
    `connect-src 'self' ${storageOrigin}`,
    `media-src 'self' blob: ${storageOrigin}`,
    "style-src 'self' https://fonts.googleapis.com",
    'font-src https://fonts.gstatic.com',
    "frame-ancestors 'none'",
  ].join('; ');

  app.use('*', async (c, next) => {
    await next();
    c.header('content-security-policy', csp);
    c.header('x-content-type-options', 'nosniff');
    c.header('referrer-policy', 'no-referrer');
    c.header('cache-control', 'no-store');
  });

  app.onError((error, c) => {
    if (error instanceof HTTPException) return c.json({ error: error.message }, error.status);
    console.error(`${c.req.method} ${c.req.path}: ${error.stack ?? error.message}`);
    return c.json({ error: 'Something went wrong on the server' }, 500);
  });

  // Audio goes straight to storage; only the admin's listening import sends large bodies here.
  app.use('/api/p/*', bodyLimit({ maxSize: 64 * 1024 }));
  app.use('/api/l/*', bodyLimit({ maxSize: 64 * 1024 }));
  app.route('/api/p', participantRoutes(deps));
  app.route('/api/l', listenerRoutes(deps));
  app.route('/api/admin', adminRoutes(deps));

  const serve = (name: string) => {
    const asset = assets.get(name);
    return asset ? new Response(asset.body, { headers: { 'content-type': asset.type } }) : new Response('Not found', { status: 404 });
  };
  app.get('/', () => serve('index.html'));
  app.get('/k', () => serve('index.html'));
  app.get('/pilot', () => serve('index.html'));
  app.get('/admin', () => serve('admin.html'));
  app.get('/assets/:name', (c) => serve(c.req.param('name')));
  return app;
}
