// Vercel compiles TypeScript file by file and cannot follow our `.ts` import paths, so the build bundles the server.
export { default } from '../dist-server/function.js';
