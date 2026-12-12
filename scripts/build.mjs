import { build } from 'esbuild';
import { copyFile, mkdir } from 'node:fs/promises';

await mkdir('dist', { recursive: true });

// 1. Pure core ESM bundle (for unit tests and future multi-host reuse)
await build({
  entryPoints: ['src/core/index.ts'],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  outfile: 'dist/core.mjs',
});

// 2. SillyTavern Extension ESM bundle
await build({
  entryPoints: ['src/index.ts'],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  outfile: 'dist/index.js',
  sourcemap: false,
  minify: false,
});

// 3. Stylesheet
await copyFile('src/ui/style.css', 'dist/style.css');

console.log('[YamadaCoop] build complete -> dist/index.js, dist/style.css, dist/core.mjs');
