import { build } from 'esbuild'
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = import.meta.dirname
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const PKG_ID = pkg.name
const outdir = join(root, 'lib')
mkdirSync(outdir, { recursive: true })

// Host half: plain ESM Cordis plugin; no third-party runtime dependencies.
await build({
  entryPoints: [join(root, 'src/index.ts')],
  outfile: join(outdir, 'index.js'),
  bundle: true, format: 'esm', platform: 'node', target: 'node22',
  define: { __PKG_VERSION__: JSON.stringify(pkg.version) },
  external: ['node:*'], logLevel: 'info',
})

// Client half: module-loader closure artifact loaded by the DSH web client.
await build({
  entryPoints: [join(root, 'src/client.tsx')],
  outfile: join(outdir, 'client.js'),
  bundle: true, format: 'cjs', platform: 'browser', target: ['chrome110', 'safari16'],
  jsx: 'automatic',
  external: ['react', 'react/jsx-runtime'],
  define: { __PKG_VERSION__: JSON.stringify(pkg.version) },
  banner: { js: `window.__ModuleLoader__.load({ id: ${JSON.stringify(PKG_ID)}, factory: (require) => {\nvar module = { exports: {} }; var exports = module.exports;` },
  footer: { js: 'return module.exports; } });' },
  logLevel: 'info',
})

console.log('[dsh-cloud-voice] build done: lib/index.js + lib/client.js')
