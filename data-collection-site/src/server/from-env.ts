import { join } from 'node:path';
import { createApp } from './app.ts';
import type { Asset } from './bundle.ts';
import { supabaseBackend } from './supabase.ts';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name} (see .env.example)`);
  return value;
}

/** The production app: Supabase backend, settings from the environment. `root` holds package.json. */
export function createServerApp(root: string, assets: Map<string, Asset>) {
  const sessionSecret = required('SESSION_SECRET');
  if (sessionSecret.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters');
  const supabaseUrl = required('SUPABASE_URL');
  return createApp(
    {
      ...supabaseBackend(supabaseUrl, required('SUPABASE_SECRET_KEY')),
      config: {
        adminUsername: required('ADMIN_USERNAME'),
        adminPassword: required('ADMIN_PASSWORD'),
        sessionSecret,
        publicBaseUrl: required('PUBLIC_BASE_URL').replace(/\/$/, ''),
        trustProxy: process.env.TRUST_PROXY === '1',
        consentPath: join(root, 'consent_form.md'),
        // A deployment cannot read outside its folder, so the build takes a copy.
        stimuliPath: process.env.VERCEL
          ? join(root, 'deploy-data', 'reading_orders.csv')
          : join(root, '..', 'data', 'reading_orders.csv'),
      },
    },
    assets,
    new URL(supabaseUrl).origin,
  );
}
