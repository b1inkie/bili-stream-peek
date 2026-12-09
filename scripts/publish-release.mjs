#!/usr/bin/env node
// 仅发布已签名且源码已推送的完整安装包；先草稿上传、核验摘要，再公开 Release。
import { parseArguments } from './prepare-update.mjs'
import { checkSource, githubRequest, loadRelease, releaseBody, REPOSITORY, resolveToken, verifyRemoteAsset } from './github-release.mjs'

const args = parseArguments(process.argv.slice(2))
const { manifest, file, installer, sha256 } = await loadRelease(args.version, args.arch ?? 'x64')
const commit = checkSource(args.version)
const token = resolveToken(), root = `/repos/${REPOSITORY}`, tag = `v${manifest.version}`
const repo = githubRequest(root, token)
if (!repo.permissions?.push) throw new Error('GitHub 凭据没有目标仓库写权限')
let release
try { release = githubRequest(`${root}/releases/tags/${tag}`, token) }
catch (error) { if (error.status !== 404) throw error }
// GitHub 的 tags 查询不返回未公开草稿；从带认证的 Release 列表恢复上次上传。
if (!release) {
  release = githubRequest(`${root}/releases?per_page=100`, token).find(item => item.tag_name === tag)
}
if (!release) {
  release = githubRequest(`${root}/releases`, token, { method: 'POST', body: {
    tag_name: tag, target_commitish: commit, name: `Bili Stream Peek ${manifest.version}`,
    body: releaseBody(manifest), draft: true, prerelease: false
  } })
}
if (release.prerelease || release.tag_name !== tag) throw new Error('现有 Release 不是目标稳定版本')
let asset = release.assets?.find(item => item.name === file.name)
if (!asset) {
  if (!release.draft) throw new Error('公开 Release 缺少附件；拒绝修改已发布版本')
  process.stdout.write(`上传 ${file.name}（${(file.size / 1048576).toFixed(1)} MiB）…\n`)
  asset = githubRequest(`${root}/releases/${release.id}/assets?name=${encodeURIComponent(file.name)}`, token, { method: 'POST', upload: installer })
}
verifyRemoteAsset(asset, file, sha256, release.draft)
if (release.draft) {
  release = githubRequest(`${root}/releases/${release.id}`, token, { method: 'PATCH', body: { target_commitish: commit, body: releaseBody(manifest), draft: false, make_latest: 'true' } })
}
verifyRemoteAsset(release.assets?.find(item => item.name === file.name), file, sha256)
process.stdout.write(`GitHub Release 已就绪：${release.html_url}\n`)
