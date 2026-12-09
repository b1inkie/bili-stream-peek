#!/usr/bin/env node
// 显式分成 prepare（本地测试/构建/签名）与 publish（上传/匿名复验/最后推清单）。
import { spawnSync } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { parseArguments } from './prepare-update.mjs'
import { checkSource, githubRequest, loadRelease, REPOSITORY, resolveToken, VERSION } from './github-release.mjs'

const [stage, version, ...rest] = process.argv.slice(2)
const args = parseArguments(rest), arch = args.arch ?? 'x64'
if (!['prepare', 'publish'].includes(stage) || !VERSION.test(version ?? '') || !['x64', 'arm64'].includes(arch)) {
  throw new Error('用法：node scripts/release-pipeline.mjs prepare|publish x.y.z [--notes-file docs/releases/x.y.z.md] [--arch x64|arm64]')
}
mkdirSync('_ai_work', { recursive: true })
const log = '_ai_work/release-pipeline.log'
appendFileSync(log, `\n${stage} ${version} ${new Date().toISOString()}\n`)
const run = (command, parameters) => {
  const label = `$ ${command} ${parameters.join(' ')}\n`
  process.stdout.write(label); appendFileSync(log, label)
  const result = spawnSync(command, parameters, { encoding: 'utf8', windowsHide: true,
    shell: process.platform === 'win32' && command === 'npm', maxBuffer: 64 * 1024 * 1024 })
  for (const output of [result.stdout, result.stderr]) if (output) { process.stdout.write(output); appendFileSync(log, output) }
  if (result.error || result.status !== 0) throw new Error(`${command} 失败（exit ${result.status}）；日志：${log}`)
}
const pkg = JSON.parse(await readFile('package.json', 'utf8'))
if (pkg.version !== version) throw new Error('package.json 版本必须先更新并审核；流水线不隐式修改源码')
if (stage === 'prepare') {
  const notes = args['notes-file'] ?? `docs/releases/${version}.md`
  await readFile(notes, 'utf8')
  await readFile('secrets/release-ed25519-private.pem', 'utf8')
  run('npm', ['test'])
  run('npm', ['run', 'build'])
  run(process.execPath, ['node_modules/electron-builder/cli.js', '--win', 'nsis', `--${arch}`, '--publish', 'never'])
  run(process.execPath, ['scripts/prepare-update.mjs', '--version', version, '--arch', arch,
    '--installer', `release/Bili-Stream-Peek-Setup-${version}-${arch}.exe`, '--private-key', 'secrets/release-ed25519-private.pem',
    '--notes-file', notes, '--output', 'release/updates/stable.json'])
  await loadRelease(version, arch)
  run('npm', ['test', '--', 'tests/updates-artifact.test.ts'])
  process.stdout.write(`本地发布产物已准备：${version}；提交并推送源代码后可执行 release:publish。\n`)
} else {
  checkSource(version)
  const { file } = await loadRelease(version, arch)
  run(process.execPath, ['scripts/publish-release.mjs', '--version', version, '--arch', arch])
  // 不带凭据下载实际公开附件，独立核对整包大小/hash，完成后才更新清单。
  run(process.execPath, ['scripts/verify-github-update.mjs', '--version', version, '--arch', arch])
  run(process.execPath, ['scripts/push-update-manifest.mjs', '--version', version, '--arch', arch])
  run(process.execPath, ['scripts/verify-github-update.mjs', '--version', version, '--arch', arch, '--manifest', 'true'])
  const latest = githubRequest(`/repos/${REPOSITORY}/releases/latest`, resolveToken())
  if (latest.tag_name !== `v${version}` || !latest.assets?.some(asset => asset.browser_download_url === file.url)) throw new Error('GitHub latest 未指向本次发布')
  process.stdout.write(`GitHub 发布及更新清单验证完成：${version}\n`)
}
