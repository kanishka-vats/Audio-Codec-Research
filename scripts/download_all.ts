/**
 * Downloads every clip listed in an exported clips.csv from Supabase Storage.
 *   bun run scripts/download_all.ts clips.csv [output-folder=downloads]
 * Files already present are skipped, so an interrupted run can be repeated.
 */
import { join } from 'node:path';
import { supabaseBackend } from '../src/server/supabase.ts';
import { parseCsv } from '../src/shared/csv.ts';

const [csvPath, outDir = 'downloads'] = process.argv.slice(2);
if (!csvPath) throw new Error('Usage: bun run scripts/download_all.ts clips.csv [output-folder]');
const { SUPABASE_URL, SUPABASE_SECRET_KEY } = process.env;
if (!SUPABASE_URL || !SUPABASE_SECRET_KEY) throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY must be set in .env');

const [header, ...rows] = parseCsv(await Bun.file(csvPath).text());
const column = header?.indexOf('storage_path') ?? -1;
if (column < 0) throw new Error('The CSV has no storage_path column');
const { files } = supabaseBackend(SUPABASE_URL, SUPABASE_SECRET_KEY);

let downloaded = 0;
const missing: string[] = [];
for (const row of rows) {
  const path = row[column];
  // The CSV may have been edited by hand: never write outside the output folder.
  if (!/^recordings\/(pilot|test)\/[\w-]+\/\w+\.wav$/.test(path)) throw new Error(`Unexpected storage path: ${path}`);
  const target = join(outDir, path);
  if (await Bun.file(target).exists()) continue;
  const bytes = await files.read(path);
  if (!bytes) { missing.push(path); continue; }
  await Bun.write(target, bytes);
  downloaded++;
}
console.log(`Downloaded ${downloaded} of ${rows.length} clips into ${outDir}`);
if (missing.length) {
  console.error(`Missing in storage:\n${missing.join('\n')}`);
  process.exit(1);
}
