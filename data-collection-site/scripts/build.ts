/** Deployment build: client bundle into dist/, server into dist-server/, and a copy of the stimuli. */
import { join } from 'node:path';
import { buildAssets } from '../src/server/bundle.ts';

const root = join(import.meta.dir, '..');
for (const [name, asset] of await buildAssets()) await Bun.write(join(root, 'dist', name), asset.body);
await Bun.build({ entrypoints: [join(root, 'src/server/function.ts')], outdir: join(root, 'dist-server'), target: 'bun' });
await Bun.write(join(root, 'deploy-data', 'reading_orders.csv'), Bun.file(join(root, '..', 'data', 'reading_orders.csv')));
// Vercel needs an output directory; everything else is served by the function.
await Bun.write(join(root, 'public', 'robots.txt'), 'User-agent: *\nDisallow: /\n');
if (!(await Bun.file(join(root, 'consent_form.md')).exists()))
  console.warn('WARNING: consent_form.md is not part of this deployment; participants will not be able to start.');
