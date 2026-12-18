#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = resolve(root, 'dist')
const bin = (name) => resolve(root, 'node_modules', '.bin', name)

function run(cmd, args, options = {}) {
  execFileSync(cmd, args, { cwd: root, stdio: 'inherit', ...options })
}

rmSync(dist, { recursive: true, force: true })
run(bin('vite'), ['build'])

// Content script: single self-contained IIFE with CSS inlined as text.
run(bin('esbuild'), [
  'src/content/main.js',
  '--bundle',
  '--format=iife',
  '--target=chrome110',
  '--loader:.css=text',
  '--minify',
  '--sourcemap',
  '--legal-comments=none',
  '--outfile=dist/assets/content.js',
])

// Background service worker: MV3 classic worker (no module flag in manifest).
run(bin('esbuild'), [
  'src/background/service-worker.js',
  '--bundle',
  '--format=iife',
  '--target=chrome110',
  '--minify',
  '--legal-comments=none',
  '--outfile=dist/src/background/service-worker.js',
])

const manifest = JSON.parse(readFileSync(resolve(dist, 'manifest.json'), 'utf8'))
const required = [
  manifest.background?.service_worker,
  manifest.action?.default_popup,
  ...(manifest.content_scripts || []).flatMap((entry) => entry.js || []),
  ...Object.values(manifest.icons || {}),
  ...Object.values(manifest.action?.default_icon || {}),
]
const missing = required.filter((file) => !file || !existsSync(resolve(dist, file)))
if (missing.length) {
  console.error('Build output is missing files referenced by manifest.json:')
  for (const file of missing) console.error(`  - ${file}`)
  process.exit(1)
}

const pages = ['src/popup/index.html', 'src/choice/index.html']
for (const page of pages) {
  if (!existsSync(resolve(dist, page))) {
    console.error(`Missing built page: ${page}`)
    process.exit(1)
  }
}

const contentSize = statSync(resolve(dist, 'assets/content.js')).size
console.log(`\nBuild OK · content.js ${(contentSize / 1024).toFixed(1)} kB · manifest v${manifest.version}`)
