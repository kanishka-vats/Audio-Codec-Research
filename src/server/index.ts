import { join, resolve } from 'node:path';
import { createApp } from './app.ts';
import { buildAssets } from './bundle.ts';
import { supabaseBackend } from './supabase.ts';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing ${name} in .env (see .env.example)`);
  return value;
}

const root = resolve(import.meta.dir, '..', '..');
const sessionSecret = required('SESSION_SECRET');
if (sessionSecret.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters');
const supabaseUrl = required('SUPABASE_URL');

const app = createApp(
  {
    ...supabaseBackend(supabaseUrl, required('SUPABASE_SECRET_KEY')),
    config: {
      adminUsername: required('ADMIN_USERNAME'),
      adminPassword: required('ADMIN_PASSWORD'),
      sessionSecret,
      publicBaseUrl: required('PUBLIC_BASE_URL').replace(/\/$/, ''),
      trustProxy: process.env.TRUST_PROXY === '1',
      consentPath: join(root, 'consent_form.md'),
      stimuliPath: join(root, '..', 'data', 'reading_orders.csv'),
    },
  },
  await buildAssets(),
  new URL(supabaseUrl).origin,
);

const server = Bun.serve({
  port: Number(process.env.PORT || 3000),
  fetch: (request, server) => app.fetch(request, { ip: server.requestIP(request)?.address }),
});
console.log(`Listening on http://localhost:${server.port}`);
