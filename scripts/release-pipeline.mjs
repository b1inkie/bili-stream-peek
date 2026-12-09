#!/usr/bin/env node
// 一次性发布流水线：提升版本 → 构建 NSIS → 分段签名 → 推清单 → 上传附件。
// 每一步的完整输出都追加到 _ai_work/release-pipeline.log，失败时也保留现场。
import { execFileSync } from 'node:child_process'
import { appendFileSync, writeFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'

const version = process.argv[2]
if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw new Error('用法：node scripts/release-pipeline.mjs 0.1.1')
const LOG = '_ai_work/release-pipeline.log'
writeFileSync(LOG, `发布 ${version} ${new Date().toISOString()}\n`)
const run = (command, args) => {
  const label = `\n$ ${command} ${args.join(' ')}\n`
  process.stdout.write(label); appendFileSync(LOG, label)
  try {
    const output = execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 })
    if (output) { process.stdout.write(output); appendFileSync(LOG, output) }
  } catch (error) {
    const detail = `\n[失败] ${command} ${args.join(' ')} (exit ${error.status})\n--- stdout ---\n${error.stdout ?? ''}\n--- stderr ---\n${error.stderr ?? ''}\n`
    process.stderr.write(detail); appendFileSync(LOG, detail)
    process.exit(1)
  }
}
const pkg = JSON.parse(await readFile('package.json', 'utf8'))
if (pkg.version !== version) {
  pkg.version = version
  await writeFile('package.json', JSON.stringify(pkg, null, 2) + '\n')
  process.stdout.write(`版本已更新为 ${version}\n`)
}
run('npm', ['run', 'build'])
run('npx', ['electron-builder', '--win', 'nsis', '--publish', 'never'])
run('node', ['scripts/prepare-update.mjs', '--version', version, '--arch', 'x64',
  '--installer', `release/Bili-Stream-Peek-Setup-${version}-x64.exe`,
  '--private-key', 'secrets/release-ed25519-private.pem',
  '--notes-file', '_ai_work/notes-0.1.0.md',
  '--output', 'release/updates/stable.json'])
run('node', ['scripts/push-update-manifest.mjs'])
run('node', ['scripts/publish-release.mjs', '--version', version, '--arch', 'x64'])
process.stdout.write(`\n发布完成：${version}\n`)
