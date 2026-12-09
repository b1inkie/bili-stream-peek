// GitHub 发布专用能力。上传凭据只通过 curl 标准输入传递，不进入参数、日志或客户端。
import { execFileSync } from 'node:child_process'
import { createHash, createPublicKey, verify } from 'node:crypto'
import { createReadStream, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'

export const REPOSITORY = 'b1inkie/bili-stream-peek'
export const REPOSITORY_URL = `https://github.com/${REPOSITORY}`
export const MANIFEST_URL = `https://raw.githubusercontent.com/${REPOSITORY}/main/updates/stable.json`
export const MANIFEST_API_URL = `https://api.github.com/repos/${REPOSITORY}/contents/updates/stable.json?ref=main`
export const VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/
export function git(args, options = {}) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }, ...options }).trim()
}
export function resolveToken() {
  const env = process.env.GH_TOKEN?.trim() || process.env.GITHUB_TOKEN?.trim()
  if (env) return env
  for (const [command, args, input] of [
    ['git', ['config', '--global', '--get', 'github.token']],
    ['gh', ['auth', 'token']],
    ['git', ['credential', 'fill'], 'protocol=https\nhost=github.com\n\n']
  ]) {
    try {
      const output = execFileSync(command, args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
        timeout: 15000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' } }).trim()
      const token = input ? /^password=(.+)$/m.exec(output)?.[1]?.trim() : output
      if (token) return token
    } catch { /* 只尝试已有凭据，不触发交互登录。 */ }
  }
  throw new Error('缺少 GitHub 发布凭据：配置 GH_TOKEN/GITHUB_TOKEN，或使用已登录的 GitHub CLI / Git 凭据管理器')
}
export function githubRequest(path, token, { method = 'GET', body, upload } = {}) {
  if (!/^\/[A-Za-z0-9/_.?=&%-]+$/.test(path) || /[\r\n"\\]/.test(token)) throw new Error('GitHub 请求参数无效')
  const host = upload ? 'https://uploads.github.com' : 'https://api.github.com'
  const args = ['--silent', '--show-error', '--proto', '=https', '--connect-timeout', '20', '--max-time', upload ? '3600' : '120',
    '--config', '-', '--request', method, '--header', 'Accept: application/vnd.github+json', '--header', 'X-GitHub-Api-Version: 2022-11-28',
    '--header', 'User-Agent: bili-stream-peek-release', '--write-out', '\n%{http_code}', `${host}${path}`]
  let temporary
  if (upload) args.push('--header', 'Content-Type: application/octet-stream', '--data-binary', `@${resolve(upload)}`)
  else if (body !== undefined) {
    mkdirSync('_ai_work', { recursive: true })
    temporary = mkdtempSync('_ai_work/github-request-')
    const bodyPath = resolve(temporary, 'body.json')
    writeFileSync(bodyPath, JSON.stringify(body), { mode: 0o600 })
    args.push('--header', 'Content-Type: application/json', '--data-binary', `@${bodyPath}`)
  }
  let output
  try {
    output = execFileSync('curl', args, { input: `header = "Authorization: Bearer ${token}"\n`, encoding: 'utf8', windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 8 * 1024 * 1024 })
  } catch { throw new Error('GitHub 请求传输失败；未发布更新清单，可检查网络后重试') }
  finally { if (temporary) rmSync(temporary, { recursive: true, force: true }) }
  const boundary = output.lastIndexOf('\n'), status = Number(output.slice(boundary + 1))
  let data
  try { data = JSON.parse(output.slice(0, boundary)) } catch { throw new Error(`GitHub 未返回 JSON（HTTP ${status}）`) }
  if (status < 200 || status >= 300) {
    const error = new Error(`GitHub API 请求失败（HTTP ${status}）`)
    error.status = status
    throw error
  }
  return data
}
export async function digestFile(path, algorithm) {
  const hash = createHash(algorithm)
  for await (const bytes of createReadStream(path)) hash.update(bytes)
  return hash.digest(algorithm === 'sha512' ? 'base64' : 'hex')
}
export async function loadRelease(version, arch = 'x64') {
  if (!VERSION.test(version ?? '') || !['x64', 'arm64'].includes(arch)) throw new Error('版本或架构无效')
  const envelope = JSON.parse(await readFile('release/updates/stable.json', 'utf8'))
  const settings = JSON.parse(await readFile('build/update-settings.json', 'utf8'))
  const key = createPublicKey(settings.publicKey), bytes = Buffer.from(envelope.payload, 'base64')
  if (key.asymmetricKeyType !== 'ed25519' || bytes.toString('base64') !== envelope.payload
    || !verify(null, bytes, key, Buffer.from(envelope.signature, 'base64'))) throw new Error('发布清单签名校验失败')
  const manifest = JSON.parse(bytes.toString('utf8')), file = manifest.files?.find(item => item.arch === arch)
  const name = `Bili-Stream-Peek-Setup-${version}-${arch}.exe`
  if (manifest.schema !== 1 || manifest.appId !== 'local.bili.stream.peek' || manifest.channel !== 'stable'
    || manifest.version !== version || manifest.files.length !== 1 || file?.name !== name || file.platform !== 'win32' || file.parts
    || file.url !== `${REPOSITORY_URL}/releases/download/v${version}/${name}` || !Number.isSafeInteger(file.size)
    || file.size < 1024 || file.size > 760 * 1024 * 1024) throw new Error('签名清单与当前 GitHub 发布不一致')
  const installer = resolve('release', name), info = await stat(installer)
  if (!info.isFile() || info.size !== file.size || await digestFile(installer, 'sha512') !== file.sha512) throw new Error('安装包与签名清单不一致')
  const sha256 = await digestFile(installer, 'sha256')
  return { envelope, manifest, file, installer, sha256 }
}
export function checkSource(version) {
  if (git(['branch', '--show-current']) !== 'main' || git(['status', '--porcelain'])) throw new Error('发布前请先提交源代码；工作区必须干净且位于 main')
  if (git(['remote', 'get-url', 'origin']) !== `${REPOSITORY_URL}.git`) throw new Error('origin 不是指定的 GitHub 仓库')
  const head = git(['rev-parse', 'HEAD'])
  const remote = git(['ls-remote', 'origin', 'refs/heads/main']).split(/\s/)[0]
  if (head !== remote) throw new Error('请先把本次源代码推送到 GitHub main；Release 必须绑定已推送的提交')
  return head
}
export function verifyRemoteAsset(asset, file, sha256, draft = false) {
  const temporaryPrefix = `${REPOSITORY_URL}/releases/download/untagged-`
  const draftURL = draft && typeof asset?.browser_download_url === 'string'
    && asset.browser_download_url.startsWith(temporaryPrefix)
    && /^[a-f0-9]+\/[A-Za-z0-9._-]+$/.test(asset.browser_download_url.slice(temporaryPrefix.length))
    && asset.browser_download_url.endsWith(`/${file.name}`)
  if (!asset || asset.name !== file.name || asset.size !== file.size || asset.state !== 'uploaded'
    || (!draftURL && asset.browser_download_url !== file.url) || asset.digest !== `sha256:${sha256}`) throw new Error('GitHub 附件与本地签名安装包不一致；拒绝覆盖已发布附件')
}
export function releaseBody(manifest) {
  const file = manifest.files[0]
  return `## 下载\n\n[Windows ${file.arch} 安装包](${file.url})\n\n下载完整 exe 后直接安装。\n\n## 更新说明\n\n${manifest.notes}\n\n## 校验\n\n- 文件大小：${file.size} 字节\n- SHA-512：\`${file.sha512}\`\n- [Ed25519 签名更新清单](${MANIFEST_URL})\n\n安装后启动保持全部暂停。下载与应用内更新均通过本 GitHub 仓库提供。`
}
