# 可复用 B 站多账号模块

本轮仅实现登录与账号管理，**不实现进房、弹幕、互动或带登录的取流**。默认 Peek 的 `LiveService` 不引用本模块，选择账号不会改变匿名预览。

## 目录与边界

```text
src/main/accounts/
  model.ts       必需Cookie白名单、内部凭据与加密文档契约
  vault.ts       注入加密器的原子文件仓储（无Electron依赖）
  provider.ts    注入fetch的固定B站认证API（无Electron依赖）
  service.ts     多账号、二维码生命周期、身份验证、默认账号（无壳依赖）
  electron.ts    唯一Electron适配器：safeStorage、userData与本地二维码库
src/shared/accounts.ts       面向UI的安全DTO/窄API，不包含Cookie/token
src/renderer/src/AccountsPanel.tsx  账号管理UI，只消费窄API
```

复用到其他项目：复制核心目录及共享DTO，注入 `AccountVault`、`AccountProvider`、`QrEncoder`。Electron项目可直接采用 `createAccountService(userData)`；其他外壳实现自己的 `CredentialProtector`（必须为系统安全存储，不允许身份变换或base64作为加密）。不要共享测试目录、复制真实vault到源码或默认让多个应用读同一凭据文件。

```ts
const vault = new AccountVault(absoluteFile, protector)
const provider = new BilibiliAccountProvider(fetch)
const accounts = new AccountService(vault, provider, encodeQrLocally)
const ticket = await accounts.startLogin() // id、PNG dataURL、到期时间
const progress = await accounts.pollLogin(ticket.id) // 不返回qrcode_key、Cookie
const list = await accounts.list() // 仅id/uid/name/状态/默认账号
await accounts.select(accountId)
await accounts.cancelLogin(ticket.id)
accounts.dispose()
await accounts.flush()
```

`AccountSummary` 可直接为未来的“以哪个账号执行”提供选择列表；`activeId` 是默认选择，执行具体业务时仍应显式确认账号。未来若新增带登录能力，应在主进程内部实现固定业务适配器，不添加renderer可调用的 `getCookies`、`requestWithCookies(url)` 或任意签名/网络代理。

## 扫码与持久化

- 使用官方 web QR generate/poll：180秒有效，前端通常每1.5秒串行轮询，主进程另有1.2秒节流/合并并发请求。
- 扫码内容只允许已核实的官方路线：旧版 `passport.bilibili.com/h5-app/passport/login/scan` 与当前实测 `account.bilibili.com/h5/account-h5/auth/scan-web`，并核对返回 qrcode_key 一致；不根据任意链接放宽域名校验。
- `86101` 等待、`86090` 手机待确认、`86038` 失效、`0` 完成。
- 优先读取认证响应的 `Set-Cookie`，仅接受必要Cookie和正确域。
- 兼容旧版受信任跨域URL携带Cookie（仅解析，不导航）；若为新版ticket，只请求固定 `passport.bilibili.com/x/passport-login/web/crossDomain`，禁用自动重定向，不向任意网页/biligame发送已有账号Cookie。
- 成功后通过固定 `api.bilibili.com/x/web-interface/nav` 校验UID，与登录Cookie的UID一致才保存。
- 同一UID重新登录保留账号ID并更新凭据；新UID各自隔离。生成新码或取消旧码后，晚到的轮询不保存。
- Cookie、refresh_token及UID/昵称等文档整体先加密再原子写盘，密文封装只包含version/encoding/data。Windows使用safeStorage所基于的用户级系统加密；Linux若退化到basic_text则拒绝使用。
- 应用重开读取加密会话，不自动要求扫码。`saved`表示持久化恢复但尚未在线验证；`valid`为已验证；`expired`为平台明确失效；`unknown`为暂时无法验证，不等于退出登录。
- 已保存账号不会因为网络错误、UI关闭或清空匿名renderer会话被删除；移除需明确操作。损坏/不可解密文件报错并保留，不当空文件覆盖。
- **当前没有实现自动Cookie刷新**。refresh_token加密保存为未来刷新能力预留；平台实际失效仍需重扫，不保证永久会话。

## 安全与生命周期

- 主进程检查IPC来源（主窗口、主框架、应用来源）并校验UUID。preload只暴露list/start/poll/cancel/select/remove/validate。
- QR内容仅在本机用 `qrcode` 编码；renderer只得到PNG dataURL，不会调用第三方二维码服务。QR本身仍为敏感登录挑战，不写入日志/持久文件。
- 不读取、导入日常浏览器Cookie，不接触用户密码，不修改系统浏览器登录。
- 响应JSON、Cookie、ticket及带token的URL不得打印、写入错误文本、测试快照或workspace。错误在认证边界脱敏。
- 保存采用串行事务；失败不公布未保存账号。二维码成功凭据暂留主进程，验证/磁盘临时失败可重试，不重复消费一次性票据。
- 关闭账号面板停止轮询，晚到的二维码生成结果立即取消；应用退出中止请求并等待仓储flush。
- 不在自动截图/健康检查中导出二维码、账号昵称UID或凭据。真实扫码确认由用户完成，不能由模拟测试代替。

## 验证

账号provider、仓储、service和面板分别有定向测试。仓储测试使用测试专用AES-GCM加密器验证密文/重开/损坏保留，生产用safeStorage；service测试的临时仓储仅为隔离用例，不代表系统加密实测。真实会话扫码、多个真实账号保存后重开、平台失效情况仍需用户手机参与验收。

参考协议资料：官方passport QR接口；https://github.com/bilibili-plugins/bilibili-api-collect/blob/master/docs/login/login_action/QR.md 。系统加密说明：https://www.electronjs.org/docs/latest/api/safe-storage 。非官方接口可能变化，失败时明确报错，不回退到完整网页或收集更多凭据。
