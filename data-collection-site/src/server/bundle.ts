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
    assets.set(output.path.replace(/^\.\//, ''), { body: output, type: 'text/javascript; charset=utf-8' });
  }
  for (const [name, type] of [['index.html', 'text/html'], ['admin.html', 'text/html'], ['styles.css', 'text/css']]) {
    assets.set(name, { body: Bun.file(join(CLIENT, name)), type: `${type}; charset=utf-8` });
  }
  return assets;
}
