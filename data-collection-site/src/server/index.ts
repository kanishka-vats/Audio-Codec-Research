import { resolve } from 'node:path';
import { buildAssets } from './bundle.ts';
import { createServerApp } from './from-env.ts';

const app = createServerApp(resolve(import.meta.dir, '..', '..'), await buildAssets());
const server = Bun.serve({
  port: Number(process.env.PORT || 3000),
  fetch: (request, server) => app.fetch(request, { ip: server.requestIP(request)?.address }),
});
console.log(`Listening on http://localhost:${server.port}`);
