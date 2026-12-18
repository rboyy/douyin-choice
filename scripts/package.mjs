#!/usr/bin/env node
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = resolve(root, 'dist')
const manifest = JSON.parse(readFileSync(resolve(dist, 'manifest.json'), 'utf8'))
const release = resolve(root, 'release')
const zipPath = resolve(release, `douyin-choice-${manifest.version}.zip`)

mkdirSync(release, { recursive: true })
rmSync(zipPath, { force: true })
execFileSync('zip', ['-r', '-q', '-X', zipPath, '.', '-x', '*.DS_Store'], { cwd: dist, stdio: 'inherit' })

const size = statSync(zipPath).size
console.log(`Packaged: release/douyin-choice-${manifest.version}.zip (${(size / 1024).toFixed(1)} kB)`)
