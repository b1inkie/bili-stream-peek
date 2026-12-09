#!/usr/bin/env node
// Release 完整公开后才更新 main/updates/stable.json；通过 Contents API 原子提交，不混入本地暂存区。
import { parseArguments } from './prepare-update.mjs'
import { checkSource, githubRequest, loadRelease, REPOSITORY, resolveToken, verifyRemoteAsset } from './github-release.mjs'

const args = parseArguments(process.argv.slice(2))
const { envelope, manifest, file, sha256 } = await loadRelease(args.version, args.arch ?? 'x64')
const head = checkSource(args.version), token = resolveToken(), root = `/repos/${REPOSITORY}`
const release = githubRequest(`${root}/releases/tags/v${manifest.version}`, token)
if (release.draft || release.prerelease) throw new Error('Release 尚未公开为稳定版本，拒绝发布清单')
verifyRemoteAsset(release.assets?.find(item => item.name === file.name), file, sha256)
let current
try { current = githubRequest(`${root}/contents/updates/stable.json?ref=main`, token) }
catch (error) { if (error.status !== 404) throw error }
const content = Buffer.from(JSON.stringify(envelope) + '\n').toString('base64')
if (current?.content?.replace(/\s/g, '') === content) {
  process.stdout.write(`GitHub 更新清单已是 ${manifest.version}，无需改动\n`)
} else {
  if (current?.content) {
    const previous = JSON.parse(Buffer.from(current.content, 'base64').toString('utf8'))
    const version = JSON.parse(Buffer.from(previous.payload, 'base64').toString('utf8')).version
    const compare = (a, b) => { const left = a.split('.').map(Number), right = b.split('.').map(Number); for (let i = 0; i < 3; i++) if (left[i] !== right[i]) return Math.sign(left[i] - right[i]); return 0 }
    if (compare(manifest.version, version) <= 0) throw new Error('拒绝覆盖同版本清单或回退已发布版本')
  }
  if (githubRequest(`${root}/git/ref/heads/main`, token).object.sha !== head) throw new Error('GitHub main 已变化，请同步源码后重试')
  githubRequest(`${root}/contents/updates/stable.json`, token, { method: 'PUT', body: {
    message: `chore: publish GitHub update manifest ${manifest.version}`, branch: 'main', content, ...(current ? { sha: current.sha } : {})
  } })
  process.stdout.write(`签名更新清单已发布到 GitHub：${manifest.version}\n`)
}
