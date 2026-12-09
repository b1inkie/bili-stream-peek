#!/usr/bin/env node
// 用 Gitee 私人令牌发布 Release 附件（分段安装包）。令牌只从环境变量读取，绝不打印。
// 用法：GITEE_TOKEN=xxxx node scripts/publish-release.mjs --version 0.1.0 --arch x64
import { readFile, stat } from 'node:fs/promises'
import { resolve } from 'node:path'

const OWNER = 'b1inkie'
const REPO = 'bili-stream-peek-releases'
const API = 'https://gitee.com/api/v5'

function args(argv) {
  const out = { arch: 'x64' }
  for (let i = 0; i < argv.length; i += 2) out[argv[i].replace(/^--/, '')] = argv[i + 1]
  return out
}
async function api(path, token, init = {}) {
  const response = await fetch(`${API}${path}`, { ...init, headers: { Authorization: `token ${token}`, 'User-Agent': 'bili-stream-peek-release', ...(init.headers ?? {}) }, signal: AbortSignal.timeout(180000) })
  const text = await response.text()
  let body
  try { body = JSON.parse(text) } catch { body = text }
  if (!response.ok) throw new Error(`Gitee API ${path} 失败：HTTP ${response.status} ${typeof body === 'object' ? body?.message ?? '' : ''}`)
  return body
}

const { version, arch } = args(process.argv.slice(2))
if (!/^\d+\.\d+\.\d+$/.test(version ?? '')) throw new Error('用法：--version x.y.z [--arch x64]')
/** 令牌来源优先级：环境变量 → git 全局配置 gitee.token → 项目内 secrets/gitee-token.txt；均不打印。 */
async function resolveToken() {
  const fromEnv = process.env.GITEE_TOKEN?.trim()
  if (fromEnv) return fromEnv
  try {
    const { execFileSync } = await import('node:child_process')
    const configured = execFileSync('git', ['config', '--global', '--get', 'gitee.token'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    if (configured) return configured
  } catch { /* 未配置全局 git 令牌 */ }
  try {
    const { readFile: read } = await import('node:fs/promises')
    const stored = (await read('secrets/gitee-token.txt', 'utf8')).trim()
    if (stored) return stored
  } catch { /* 未放置令牌文件 */ }
  throw new Error('未找到 Gitee 令牌：可设置环境变量 GITEE_TOKEN、git 全局配置 gitee.token，或写入 secrets/gitee-token.txt')
}
const token = await resolveToken()

const tag = `v${version}`
const name = `Bili-Stream-Peek-Setup-${version}-${arch}.exe`
const manifest = JSON.parse(await readFile('release/updates/stable.json', 'utf8'))
const payload = JSON.parse(Buffer.from(manifest.payload, 'base64').toString('utf8'))
const file = payload.files.find(item => item.arch === arch)
if (!file || payload.version !== version) throw new Error('清单与版本/架构不符，先重新生成清单')
const attachments = file.parts?.length
  ? file.parts.map(part => decodeURIComponent(new URL(part.url).pathname.split('/').at(-1)))
  : [name]
for (const attachment of attachments) await stat(resolve('release', attachment))

const login = await api('/user', token)
if (login.login !== OWNER) throw new Error(`令牌账号是 ${login.login}，与目标仓库所有者不一致`)

let release
try {
  release = await api(`/repos/${OWNER}/${REPO}/releases/tags/${tag}`, token)
} catch {
  release = null
}
// Gitee 对不存在的 tag 返回 200 + null，需要按“缺失”处理。
if (!release) {
  release = await api(`/repos/${OWNER}/${REPO}/releases`, token, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tag_name: tag, name: `Bili Stream Peek ${version}`, body: payload.notes, target_commitish: 'main', prerelease: false })
  })
}

const existing = new Set((await api(`/repos/${OWNER}/${REPO}/releases/${release.id}/attach_files`, token).catch(() => []) ?? []).map(item => item.name))
for (const attachment of attachments) {
  if (existing.has(attachment)) { process.stdout.write(`跳过已存在：${attachment}\n`); continue }
  const data = new FormData()
  data.append('file', new Blob([await readFile(resolve('release', attachment))]), attachment)
  await api(`/repos/${OWNER}/${REPO}/releases/${release.id}/attach_files`, token, { method: 'POST', body: data })
  process.stdout.write(`已上传：${attachment}\n`)
}
process.stdout.write(`Release ${tag} 完成，共 ${attachments.length} 个附件。\n`)
