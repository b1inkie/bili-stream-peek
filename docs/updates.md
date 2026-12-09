# 软件更新与发布（Windows 安装版）

下载、Release 附件、签名更新清单与源代码统一放在 [GitHub 仓库](https://github.com/b1inkie/bili-stream-peek)。

## 固定更新源

- 下载入口：`https://github.com/b1inkie/bili-stream-peek/releases/latest`
- 签名清单：`https://raw.githubusercontent.com/b1inkie/bili-stream-peek/main/updates/stable.json`
- raw 读取失败时只尝试 GitHub 自身固定备用入口：`https://api.github.com/repos/b1inkie/bili-stream-peek/contents/updates/stable.json?ref=main`，使用原文 Accept，读取后仍验证同一 Ed25519 签名；签名失败不切源。
- 更新网络使用独立内存 Electron Session，跟随系统代理配置，无账号或浏览器 Cookie，不落持久缓存。
- 安装包：`https://github.com/b1inkie/bili-stream-peek/releases/download/v<version>/Bili-Stream-Peek-Setup-<version>-<arch>.exe`
- 发布完整 exe，不再切分。客户端保留 760MiB 安全上限。
- 仅跟随到固定 GitHub 内容域 `objects.githubusercontent.com` / `release-assets.githubusercontent.com` 的 HTTPS CDN 跳转，最多三次，不携带 Cookie 或上传凭据。初始请求必须是固定清单或本仓库附件。

清单使用 `{ payload: base64(JSON), signature: base64(Ed25519(payload)) }`。应用内置公钥校验版本、平台、架构、文件名、大小和整包 sha512。URL 中的 tag、文件名必须与已签名字段一致。

## 代码位置

| 文件 | 职责 |
| --- | --- |
| `src/main/updates/manifest.ts` | 固定源、清单 schema、Ed25519 验证、GitHub 附件及 CDN 白名单 |
| `src/main/updates/service.ts` | 检查、下载、取消、安装状态机与进度推送 |
| `src/main/updates/downloader.ts` | 受控匿名下载、大小/sha512/MZ 校验、失败清理半包 |
| `src/main/updates/engine.ts` | NSIS 安装启动，禁用差分、自动下载与退出自动安装 |
| `src/main/updates/config.ts` | 安装版和公钥门槛 |
| `scripts/prepare-update.mjs` | 本地完整包签名，不读取上传凭据 |
| `scripts/github-release.mjs` | 发布侧 GitHub API、凭据解析、产物与远程摘要校验 |
| `scripts/publish-release.mjs` | 创建草稿、上传附件、核对 sha256 后公开 Release |
| `scripts/verify-github-update.mjs` | 公开附件匿名下载/sha512 校验、raw 清单复验 |
| `scripts/push-update-manifest.mjs` | 附件就绪后，通过 Contents API 原子提交签名清单 |
| `scripts/release-pipeline.mjs` | prepare / publish 两阶段流水线 |

## 发布密钥与凭据

已有发布密钥必须继续使用。仅首次初始化时执行：

```sh
node scripts/prepare-update.mjs --init-keys secrets --write-config build/update-settings.json
```

`secrets/release-ed25519-private.pem` 只在本机或 CI Secrets 保存、离线备份，不得提交或打印。`build/update-settings.json` 只包含公钥，随安装包分发。已存在任一密钥时脚本拒绝覆盖。

发布脚本按顺序读取 `GH_TOKEN` / `GITHUB_TOKEN`、既有 `git config --global github.token`、已登录的 `gh auth token`、Git 凭据管理器中的 github.com 凭据。凭据需目标仓库 Contents 写权限。不会触发交互登录，不在客户端内置 Token；curl 经标准输入接收 Authorization，不把令牌放入进程参数或日志。

## 本地准备

1. 修改并审核 `package.json` 与 `package-lock.json` 的版本，使用高于既有已发布版本的严格 `x.y.z`。
2. 编写 `docs/releases/<version>.md`。
3. 仅在用户要求分发/验收安装包时执行：

```sh
npm run release:prepare -- 0.1.2
```

流水线依次执行测试、类型检查与 electron-vite 编译、NSIS 构建、签名、当前产物一致性测试。输出：

- `release/Bili-Stream-Peek-Setup-<version>-<arch>.exe`
- `release/updates/stable.json`
- `_ai_work/release-pipeline.log`

可选 `--notes-file <path>` 和 `--arch arm64`。失败不继续上传；日志追加保存。不会隐式修改版本，也不会重建密钥。

## 显式发布

本地验证完成后，先提交并推送源代码。工作区必须干净、位于 `main`，且 HEAD 等于 GitHub `main`；Release 绑定该确切提交。不要把安装包、私钥或令牌提交进 Git。

```sh
npm run release:publish -- 0.1.2
```

发布顺序：

1. 验证本地签名及安装包 hash。
2. 创建 draft Release，上传完整安装包。
3. 核对 GitHub 附件名称、大小、state 和 sha256；草稿阶段只兼容本仓库 `untagged-…` 临时 URL，公开后再次严格核对签名绑定的正式 URL。
4. 无凭据匿名下载公开附件，核对完整包大小与 sha512。
5. 通过 GitHub Contents API 更新 `main/updates/stable.json`，只提交该文件，不触碰本地暂存区。
6. 匿名读取 raw 清单（不可达时读取固定 GitHub API 备用入口），与本地签名信封逐字节比对。

已公开版本不覆盖，已存在附件只有摘要一致才可复用。API 的 401/403/网络失败均直接中止，只有 404 才按不存在处理。相同版本不同清单或版本回退均拒绝。清单推送成功后，执行 `git pull --ff-only` 获取远程生成的清单提交。

## 客户端行为与迁移

- 仅 Windows 正式安装版、公钥有效时启用更新；开发版、非安装版和缺公钥显示禁用原因。
- 启动 8 秒后检查，随后每 4 小时检查；发现更新显示关于入口红点。
- 下载和安装分别需要用户点击，安装还需二次确认；正常退出不安装。
- 安装前复验 → 停止媒体与账号会话、等待本地数据刷盘 → 再复验 → 启动安装器 → 退出；任何一步失败都保留当前程序。
- 更新后启动保持全部暂停，保留布局、账号仓和弹幕历史。
- 内置旧更新源的历史安装包需要从 GitHub 手动覆盖安装一次迁移版，之后才由 GitHub 检查和下载后续更新。

## 验收范围

自动回归覆盖源与 tag 绑定、超 95MiB 完整包、签名篡改、跳转白名单、取消与下载损坏拒绝、安装前刷盘失败保护。`release:publish` 还会做真实匿名附件下载与 raw 清单验证。

真实安装和旧版→新版覆盖升级需要单独记录；单元测试、electron-vite 编译或 NSIS 构建不代表已完成安装升级验收。无 Windows 代码签名证书时可能出现未知发布者/SmartScreen 提示。差分下载保持关闭。
