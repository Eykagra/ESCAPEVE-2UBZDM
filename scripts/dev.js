import { context } from 'esbuild';
import { spawn } from 'node:child_process';

const ctx = await context({
  entryPoints: ['src/main.jsx'], outfile: 'public/dist/app.js', bundle: true,
  format: 'esm', platform: 'browser', target: ['chrome110', 'edge110'],
  jsx: 'automatic', sourcemap: 'inline', logLevel: 'info',
  define: { 'process.env.NODE_ENV': '"development"' },
});
await ctx.rebuild();
await ctx.watch();
const server = spawn(process.execPath, ['--watch', '--env-file-if-exists=.env', 'server.js'], { stdio: 'inherit' });
let closing = false;
async function close(code = 0) {
  if (closing) return;
  closing = true;
  server.kill();
  await ctx.dispose();
  process.exit(code);
}
server.on('exit', code => void close(code || 0));
process.on('SIGINT', () => void close());
process.on('SIGTERM', () => void close());
