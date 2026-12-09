#!/usr/bin/env node
// 匿名实网验收：受控 GitHub CDN 跳转，下载公开附件并核对签名清单中的整包摘要。
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArguments } from './prepare-update.mjs'
import { digestFile, loadRelease, MANIFEST_URL, MANIFEST_API_URL } from './github-release.mjs'

const args = parseArguments(process.argv.slice(2))
const { envelope, file } = await loadRelease(args.version, args.arch ?? 'x64')
const directory = await mkdtemp('_ai_work/github-verify-')
async function downloadPublic(url, target) {
  const headers = join(directory, 'headers.txt')
  let current = url
  for (let hop = 0; hop <= 3; hop++) {
    const parsed = new URL(current)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port || parsed.hash
      || !['github.com', 'api.github.com', 'raw.githubusercontent.com', 'release-assets.githubusercontent.com', 'objects.githubusercontent.com'].includes(parsed.hostname)
      || (parsed.hostname === 'github.com' && current !== file.url)
      || (parsed.hostname === 'raw.githubusercontent.com' && current !== MANIFEST_URL)
      || (parsed.hostname === 'api.github.com' && current !== MANIFEST_API_URL)) throw new Error('匿名验收遇到不受信任的跳转')
    let status
    try {
      status = Number(execFileSync('curl', ['--silent', '--show-error', '--proto', '=https', '--connect-timeout', '20', '--max-time', '1800',
        '--dump-header', headers, '--output', target, '--write-out', '%{http_code}', '--header', 'Accept: application/vnd.github.raw+json', '--header', 'User-Agent: bili-stream-peek-release-verifier', current],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }))
    } catch { throw new Error('匿名下载传输失败；保留日志与未完成的本地验收文件') }
    if ([301, 302, 303, 307, 308].includes(status)) {
      const locations = [...(await readFile(headers, 'utf8')).matchAll(/^location:\s*(.+)$/gim)]
      if (!locations.length || hop === 3) throw new Error('匿名下载跳转过多或缺少地址')
      current = new URL(locations.at(-1)[1].trim(), current).href
      continue
    }
    if (status !== 200) throw new Error(`匿名读取 GitHub 失败（HTTP ${status}）`)
    return
  }
}
try {
  if (args.manifest === 'true') {
    const target = join(directory, 'stable.json')
    try { await downloadPublic(MANIFEST_URL, target) }
    catch { process.stdout.write('raw 暂不可达，验证 GitHub API 固定备用清单入口\n'); await downloadPublic(MANIFEST_API_URL, target) }
    const remote = JSON.parse(await readFile(target, 'utf8'))
    if (remote.payload !== envelope.payload || remote.signature !== envelope.signature) throw new Error('GitHub 清单与本次签名清单不一致')
    process.stdout.write(`匿名读取 GitHub 签名清单通过：${args.version}\n`)
  } else {
    const target = join(directory, file.name)
    await downloadPublic(file.url, target)
    if ((await stat(target)).size !== file.size || await digestFile(target, 'sha512') !== file.sha512) throw new Error('公开安装包与本地签名清单不一致')
    process.stdout.write(`GitHub 安装包匿名下载与 SHA-512 校验通过：${file.name}\n`)
  }
  await rm(directory, { recursive: true, force: true })
} catch (error) {
  throw new Error(`${error.message}；验收文件：${directory}`)
}
