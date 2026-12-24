import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vitest/config';

/** Writes sw.js with the list of files to keep for use without a connection. */
const offline = {
  name: 'offline',
  apply: 'build' as const,
  generateBundle(this: { emitFile: (f: { type: 'asset'; fileName: string; source: string }) => void }, _options: unknown, bundle: Record<string, unknown>) {
    const code = readFileSync('src/sw.js', 'utf8');
    const files = ['./', ...Object.keys(bundle).filter((f) => f.startsWith('assets/')).map((f) => `./${f}`), './manifest.webmanifest', './icon.svg', './icon-192.png'];
    const version = createHash('sha256').update(code + files.join()).digest('hex').slice(0, 12);
    this.emitFile({ type: 'asset', fileName: 'sw.js', source: `const VERSION = '${version}';\nconst FILES = ${JSON.stringify(files)};\n${code}` });
  },
};

export default defineConfig({
  base: './',
  build: { target: 'es2022' },
  worker: { format: 'es' },
  plugins: [offline],
  test: { include: ['tests/**/*.test.ts'], environment: 'node' },
});
