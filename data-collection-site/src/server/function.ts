/** Vercel Function: every request is rewritten here. Bundled, with the client, by `scripts/build.ts`. */
import { join } from 'node:path';
import { loadAssets } from './bundle.ts';
import { createServerApp } from './from-env.ts';

const root = join(import.meta.dirname, '..');
const app = createServerApp(root, await loadAssets(join(root, 'dist')));

// The client address comes from the proxy header (TRUST_PROXY=1).
export default { fetch: (request: Request) => app.fetch(request, {}) };
