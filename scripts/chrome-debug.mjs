#!/usr/bin/env node
// Start an isolated Chrome for Testing instance with the unpacked extension.
// It never touches the user's everyday Chrome profile or windows.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = resolve(root, 'dist')
const portFile = `${homedir()}/.cache/dyc-chrome-debug-port`
const defaultChrome = `${homedir()}/.cache/dyc-tools/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing`
const chrome = process.env.CHROME || defaultChrome

export function debugEndpoint() {
  if (existsSync(portFile)) return readFileSync(portFile, 'utf8').trim()
  return 'http://127.0.0.1:9222'
}

export async function debugVersion() {
  const response = await fetch(`${debugEndpoint()}/json/version`)
  if (!response.ok) throw new Error(`CDP status ${response.status}`)
  return response.json()
}

async function main() {
  if (!existsSync(chrome)) {
    console.error(`Chrome for Testing not found: ${chrome}`)
    console.error('Set CHROME=/path/to/Chrome, or download the matching mac build to ~/.cache/dyc-tools/.')
    process.exit(1)
  }
  if (!existsSync(`${dist}/manifest.json`)) {
    console.error('dist/manifest.json is missing. Run npm run build first.')
    process.exit(1)
  }
  try {
    const version = await debugVersion()
    console.log(`Debug Chrome is already running: ${version.Browser}`)
    console.log(`CDP: ${debugEndpoint()}`)
    return
  } catch { /* no listener; start below */ }

  const url = process.argv[2] || 'https://www.douyin.com/'
  const args = [
    '--remote-debugging-port=9222',
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${homedir()}/.cache/dyc-chrome-profile`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-session-crashed-bubble',
    '--disable-features=Translate,AutofillServerCommunication',
    '--auto-open-devtools-for-tabs',
    `--load-extension=${dist}`,
    '--new-window',
    url,
  ]
  const child = spawn(chrome, args, { detached: true, stdio: 'ignore' })
  child.unref()
  console.log(`Started Chrome for Testing (pid ${child.pid}) with ${dist}`)
  console.log(`Isolated profile: ${homedir()}/.cache/dyc-chrome-profile`)
  console.log(`CDP: http://127.0.0.1:9222`)
  for (let i = 0; i < 40; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250))
    try {
      const version = await debugVersion()
      console.log(`Ready: ${version.Browser}`)
      return
    } catch { /* waiting for startup */ }
  }
  console.error('Chrome did not open CDP within 10s. Check the app binary and profile directory.')
  process.exitCode = 1
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
