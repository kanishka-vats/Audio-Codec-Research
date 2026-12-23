import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

export interface Asset {
  body: Blob;
  type: string;
}

const CLIENT = join(import.meta.dir, '..', 'client');

/** Bundles the browser code in memory. Nothing from the server or `.env` is reachable from these entry points. */
export async function buildAssets(): Promise<Map<string, Asset>> {
  const result = await Bun.build({
    entrypoints: ['main.ts', 'admin.ts', 'worklet.ts'].map((f) => join(CLIENT, f)),
    naming: '[name].[ext]',
    target: 'browser',
    minify: true,
    throw: false,
  });
  if (!result.success) throw new AggregateError(result.logs, 'Client build failed');
  const assets = new Map<string, Asset>();
  for (const output of result.outputs) {
    const name = output.path.replace(/^\.\//, '');
    assets.set(name, { body: output, type: contentType(name) });
  }
  for (const name of ['index.html', 'admin.html', 'styles.css']) {
    assets.set(name, { body: Bun.file(join(CLIENT, name)), type: contentType(name) });
  }
  return assets;
}

function contentType(name: string): string {
  const type = name.endsWith('.html') ? 'text/html' : name.endsWith('.css') ? 'text/css' : 'text/javascript';
  return `${type}; charset=utf-8`;
}

/** Reads a bundle that `buildAssets` output was written to. */
export async function loadAssets(dir: string): Promise<Map<string, Asset>> {
  const names = await readdir(dir);
  return new Map(names.map((name) => [name, { body: Bun.file(join(dir, name)), type: contentType(name) }]));
}
