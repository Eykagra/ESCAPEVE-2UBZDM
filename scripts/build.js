import { build } from 'esbuild';

await build({
  entryPoints: ['src/main.jsx'],
  outfile: 'public/dist/app.js',
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: ['chrome110', 'edge110'],
  jsx: 'automatic',
  minify: true,
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'info',
});
