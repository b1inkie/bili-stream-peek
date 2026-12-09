#!/usr/bin/env node
// 把已生成的签名清单推到 Gitee 分发仓库的 updates/ 目录（仅清单与说明，不含安装包）。
import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const repo = 'https://gitee.com/b1inkie/bili-stream-peek-releases.git'
import { readFile } from 'node:fs/promises'
const envelope = await readFile('release/updates/stable.json', 'utf8')
const version = JSON.parse(Buffer.from(JSON.parse(envelope).payload, 'base64').toString('utf8')).version
const directory = await mkdtemp(join(tmpdir(), 'peek-gitee-manifest-'))
const git = (args) => execFileSync('git', ['-c', 'user.name=b1inkie', '-c', 'user.email=zinsserlan@126.com', ...args], { cwd: directory, stdio: 'inherit', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } })
try {
  git(['clone', '--depth', '1', repo, '.'])
  git(['checkout', '-B', 'main', 'origin/main'])
  await mkdir(join(directory, 'updates'), { recursive: true })
  await cp(resolve('release/updates/stable.json'), join(directory, 'updates/stable.json'))
  await writeFile(join(directory, 'updates/VERSION'), `${version}\n`)
  git(['add', 'updates'])
  try { git(['commit', '-m', `chore: publish update manifest ${version}`]) } catch { process.stdout.write('清单无变化，跳过提交\n'); process.exit(0) }
  git(['push', 'origin', 'main'])
  process.stdout.write(`清单已推送：${version}\n`)
} finally { await rm(directory, { recursive: true, force: true }) }
