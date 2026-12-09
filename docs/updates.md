# 软件更新（Windows 安装版）

## 本轮状态

已实现应用内更新流程与发布工具，并完成本地 NSIS 安装包构建与签名清单（含分段）校验；**尚未上传 Gitee 附件，也未做旧版→新版真实升级验收**。

## 组件

| 位置 | 职责 |
| --- | --- |
| `src/main/updates/manifest.ts` | 固定更新源、严格清单 schema、Ed25519 验证、Gitee 附件白名单、版本比较 |
| `src/main/updates/service.ts` | 更新状态机（检查/下载/校验/安装）、去重、取消、失败降级 |
| `src/main/updates/engine.ts` | 复用 `electron-updater` 的 NSIS 下载与安装器启动，禁用差分、自动下载与退出自动安装 |
| `src/main/updates/downloader.ts` | 完整包下载、大小/哈希/MZ 头校验、半包清理 |
| `src/main/updates/config.ts` | 读取随安装包分发的 `update-settings.json`（公钥）；缺失即禁用 |
| `src/renderer/src/AboutUpdate.tsx` | 关于页更新区域（纯展示，全部操作需点击） |

## 更新源

- 清单：`https://gitee.com/b1inkie/bili-stream-peek-releases/raw/main/updates/stable.json`
- 安装包：Gitee Release 附件，必须在 `https://gitee.com/b1inkie/bili-stream-peek-releases/...` 白名单路径下。
- 清单是签名信封：`{ payload: base64(JSON), signature: base64(Ed25519(payload)) }`。

## 一次性准备

1. 生成发布密钥（离线保存，私钥不得提交、不得上传、不得打印）：

   ```bash
   node scripts/prepare-update.mjs --init-keys secrets --write-config build/update-settings.json
   ```

   `secrets/release-ed25519-private.pem` 已被 `.gitignore` 忽略，必须离线备份，且不得提交、上传或打印；`--write-config` 只把公钥写入 `build/update-settings.json`（可提交）。密钥已存在时脚本拒绝覆盖。
2. 确认 `build/update-settings.json` 已包含 Ed25519 公钥（`--write-config` 会写入同一份内容；也可手工粘贴 `release-ed25519-public.pem`）：

   ```json
   { "installation": "nsis", "publicKey": "-----BEGIN PUBLIC KEY-----\n...\n-----END PUBLIC KEY-----" }
   ```

   该文件随安装包作为 `extraResources/update-settings.json` 分发；为空字符串或非 Ed25519 公钥时更新保持禁用。
3. 客户端不内置任何上传 Token；Gitee 上传凭据只放 CI/本机环境。

## 发布步骤

1. 提升 `package.json` 版本号（严格 `x.y.z`，与清单一致）。
2. 在明确的分发验收中执行打包：`npx electron-builder --win nsis --publish never`。
   产物名称由 `nsis.artifactName` 固定为 `Bili-Stream-Peek-Setup-<version>-<arch>.exe`。
3. 生成签名清单：

   ```bash
   node scripts/prepare-update.mjs \
     --version 0.2.0 --arch x64 \
     --installer release/Bili-Stream-Peek-Setup-0.2.0-x64.exe \
     --private-key secrets/release-ed25519-private.pem \
     --notes-file notes/0.2.0.md \
     --output release/updates/stable.json
   ```

4. 把 `release/` 下的安装包附件上传到 Gitee 对应 tag 的 Release（tag 形如 `v0.1.0`）：

   - 单文件模式：上传 `Bili-Stream-Peek-Setup-<version>-<arch>.exe`；
   - 分段模式（当前）：按脚本输出的顺序上传 `<安装包名>.part1`、`.part2`…，文件名不得改动，缺一段即无法安装。
5. 将 `release/updates/stable.json` 提交到 Gitee 分发仓库 `main` 分支的 `updates/` 目录（只放清单与说明，不放源码/安装包）。
6. 用未登录浏览器验证：
   - 清单 URL 直接返回 JSON（`{ "payload": ... }`），不是登录页/HTML；
   - 安装包 URL 免登录可下载、返回文件而非网页；
   - 附件大小不超过 100MiB（Gitee 社区版单附件限额）。

## 体积与 Gitee 限制

Gitee 社区版单附件上限 100MiB。当前安装包约 109MiB，**无法单文件上传**，因此发布工具会自动切分：

- `electronLanguages: ["zh-CN","en-US"]`：语言包从 49MiB 降到约 1.2MiB。
- 仅保留主进程真正 `require` 的运行时依赖：`electron-updater`、`qrcode`、`zod`；React/lucide/Radix/mpegts/react-rnd/zustand 由 Vite 打包进 renderer，改为 devDependencies（不进 asar）。
- `compression: "maximum"`。
- 超过阈值（默认 90MiB）时，脚本把安装包切成 `<安装包名>.part1/.part2…` 并在清单中写 `parts`；客户端按顺序下载、拼接、统一用整包 sha512 校验后再安装。单段与分段互斥。

分段文件同样必须上传到同一个 Release。若将来包体缩小到 95MiB 以内，会自动回到单文件模式。

## 应用图标与 exe 元数据

- 图标由 `scripts/generate-icon.mjs` 程序化生成：与标题栏 `brand-mark` 相同的 MonitorPlay 图形（`--accent` #aca0ff）配 `--accent-soft` 圆角底，输出 256/128/64/48/32/16 六种尺寸（PNG 载荷 ICO）到 `build/icon.ico`。
- `win.icon` 指向该文件，`signAndEditExecutable: true` 让 NSIS 产物写入正确的 ProductName/FileVersion/Company（此前显示 Electron 的 45.6.1 与 GitHub, Inc.）。无代码签名证书时只改资源、不做签名。
- 修改图标后必须重新打包、重新分段并重新生成签名清单（安装包哈希已变化）。

## 自动上传 Release 附件

创建 Gitee 私人令牌（勾选 projects 权限）后，任选一种方式配置，脚本按顺序读取且从不打印令牌：

1. 环境变量 `GITEE_TOKEN`（可 `setx GITEE_TOKEN <token>` 设为全局，重开终端生效）；
2. git 全局配置：`git config --global gitee.token <token>`；
3. 项目内 `secrets/gitee-token.txt`（已 gitignore）。

然后执行：

```bash
node scripts/publish-release.mjs --version 0.1.0 --arch x64
```

脚本会校验令牌账号与仓库所有者一致、清单与本地分段一致，创建或复用 tag 对应的 Release，并上传缺失的分段附件（已存在则跳过）。

全局环境变量和 git 全局配置对本机其他程序同样可见；令牌只需该仓库写权限，泄漏后可在 Gitee 随时撤销重建。

## 一条命令发布

版本号提升、构建、分段、签名、推清单、上传附件已串成一条流水线：

```bash
node scripts/release-pipeline.mjs 0.1.0
```

- 自动改写 `package.json` 版本并校验与清单一致；
- `scripts/prepare-update.mjs` 生成签名清单（超过 90MiB 自动分段）；
- `scripts/push-update-manifest.mjs` 用 git 推送 `updates/stable.json` 到 Gitee 分发仓库；
- `scripts/publish-release.mjs` 用令牌创建/复用 Release 并上传缺失分段。
- 每步完整输出写入 `_ai_work/release-pipeline.log`，失败保留现场。

已验证链路（0.1.0 → 0.1.0）：匿名读取签名清单、匿名下载两段附件、顺序拼接、整包 sha512 与 MZ 头校验、NSIS 静默覆盖安装。

## 客户端行为

- 仅已安装的 Windows 正式版、签名公钥有效时启用；开发版/非安装版/缺公钥显示禁用原因。
- 启动 8 秒后检查，随后每 4 小时检查；发现新版只在关于图标显示红点，不自动下载。
- 下载显示进度、可取消；取消或失败保留可重试状态，不会安装。
- 安装前：复验安装包 → 停止媒体/账号会话并刷盘 → 再复验 → 启动安装器 → 退出。任一步失败都不安装、不退出。
- 更新后启动沿用“全部暂停”规则。

## 尚未验证

- 真实 Gitee 附件的免登录直链、重定向与 Range 行为。
- 真实安装器升级（含运行中进程替换、快捷方式、卸载数据保留）。
- 无代码签名证书时 Windows SmartScreen/安装器信誉提示。
- 差分下载未启用（固定完整包）。

## 安全边界

- 清单签名是信任锚；仅 sha512 不足以防止镜像同时篡改清单与安装包。
- 不跟随重定向、不携带 Cookie；Gitee 若返回登录页会失败而不是执行。
- 不得为“能更新”而关闭校验、放宽到任意 URL 或内置上传凭据。
