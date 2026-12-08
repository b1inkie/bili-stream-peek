# 可复用 B 站多账号模块

账号模块实现登录与账号管理；可选进房由独立 `src/main/room-entry/` 固定业务适配器承担。默认 Peek 的 `LiveService` 不引用账号模块，登录、设置默认账号和进房都不改变匿名视频取流。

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

`AccountSummary` 提供进房账号选择列表，`activeId` 是默认账号。进房默认询问账号，只有一个可用账号时直接使用；用户可在账号面板开启“进入时自动使用默认账号”（默认关闭，随加密账号文档保存）。该开关仅决定显式点击进房时的账号，不自动进房。带登录业务固定在主进程适配器内，不添加renderer可调用的 `getCookies`、`requestWithCookies(url)` 或任意签名/网络代理。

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

- 主进程检查IPC来源（主窗口、主框架、应用来源）并校验UUID。preload只暴露账号list/start/poll/cancel/select/remove/validate/setAutoEnterDefault、进房list/enter/leave及显式danmakuSend.send，不包含凭据。发送只接受roomId/sessionId/requestId/text，sessionId是非凭据的进房代次，不能用来选择其他账号。
- QR内容仅在本机用 `qrcode` 编码；renderer只得到PNG dataURL，不会调用第三方二维码服务。QR本身仍为敏感登录挑战，不写入日志/持久文件。
- 不读取、导入日常浏览器Cookie，不接触用户密码，不修改系统浏览器登录。
- 响应JSON、Cookie、ticket及带token的URL不得打印、写入错误文本、测试快照或workspace。错误在认证边界脱敏。
- 保存采用串行事务；失败不公布未保存账号。二维码成功凭据暂留主进程，验证/磁盘临时失败可重试，不重复消费一次性票据。
- 关闭账号面板停止轮询，晚到的二维码生成结果立即取消；应用退出中止请求并等待仓储flush。
- 不在自动截图/健康检查中导出二维码、账号昵称UID或凭据。真实扫码确认由用户完成，不能由模拟测试代替。

## 可选进房

- 声音按钮右侧新增进房按钮。进入时明确绑定账号，认证成功后变为“退出该直播间”；卡片和侧栏共用人像状态：实际播放时右下角绿色播放三角，主动暂停时右下角柔琥珀暂停符号，加载/缓冲/错误时保持中性在场标记，不假装观看。暂停不退出账号会话，同一房间重复操作合并，不静默切换已进入会话的账号。
- 主进程先验证账号身份，再匿名解析真实room_id、申请本次连接的buvid3、取当前WBI键，以同一账号Cookie请求签名getDanmuInfo，并仅连接官方 `*.chat.bilibili.com` 的TLS端口443/2245。buvid3、WBI键、WebSocket认证token仅在主进程短暂保留，不写工作区。
- 收到WebSocket认证成功回包后发送固定roomEntryAction。两步都成功才返回entered；不下载完整网页/播放器，不自动发送弹幕/点赞/礼物，不实现观看任务心跳。连接每30秒发送协议保活（不是任务心跳），超时/断线即退出，不自动重连；用户显式发送普通文字另走下述固定发送能力。
- 退出断开WebSocket、取消请求与定时器，不清除账号登录，不停止或重启视频，不改变暂停/音量。已上报的进入记录无法撤销，平台在线状态可能延迟消失，不能承诺平台完全不统计。
- 会话不持久化；刷新、主进程重启、关闭应用、收起/删除卡片、移除/更新对应账号都会结束会话。UI热更新只同步主进程状态，不发送进房请求。
- 本轮自动验证使用模拟凭据、固定响应和受控WebSocket；真实账号的进房上报、服务器认证及账号切换需要用户人工验收，不能以单元测试或按钮变色代替。
- 弹幕模块 `src/main/danmaku/` 不接收Credentials、accountId或账号服务。未进房时独立游客uid=0、新buvid3连接；账号进房成功后，通过主进程只读消息源订阅该房间已选账号的既有WebSocket，不重复连接认证或发送roomEntryAction。退出/断线/账号失效/移除后切回游客；暂停/关闭弹幕只解除只读订阅，不退出账号。来源变化先释放旧连接/订阅，以代次屏障拒绝晚到消息，cursor单调不回放；renderer仅获得mode/revision/正文/昵称/消息时间和有界缓存页，不能选择认证来源或索取凭据。标题栏仅游客显示“游客模式”；列表行悬停/聚焦显示HH:mm，优先平台发送时间、缺失时回退接收时间。不保证认证后昵称均无星号。
- 房间弹幕历史已获用户授权独立持久化到当前实例 `userData/danmaku-history/<roomId>.json`，只存正文、平台昵称、颜色、id与时间，账号凭据仍在独立加密vault；不记录UID/原始包/日志。退房、暂停、收起/删除卡片、关闭弹幕和renderer刷新均不删除，重启先加载历史不自动进房。约1秒合并原子保存，正常退出停止接收后等待flush；损坏文件保留、不用空历史覆盖，保存失败在UI明示。仅下次开启/返回房间弹幕时清非今日记录，不在午夜或连续翻页时主动清空；首次100条、顶部向前100条，恢复历史不回放滚动画面，同日effect重跑保留已加载历史页。安全上限单房20,000条、最多64个内存房间，不声称能向平台补齐全天历史。

## 显式发送普通文字

- `src/main/danmaku/sender.ts`固定POST官方 `/msg/send`，普通白字、滚动模式。进房后以同一账号固定GET `getInfoByUser?room_id=真实房间号`，只取 `data.property.danmu.length`；有效额度（1~512安全边界）由进房会话和发送闭包共享，网络/无效字段回退20字并标为fallback。认证失效/退出后不采纳晚到额度，不查询其他账号、不试发。拒绝空白/控制符，不允许renderer提交额度、样式、账号或URL；Cookie/CSRF仅在主进程闭包持有。
- `RoomEntryService.send`校验当前房间entered、非凭据sessionId代次、账号仍有效；显式进房才产生代次，离开/重入不会接受旧发送。requestId在会话内防重复，同ID同正文仅复用结果（含失败），同ID不同正文拒绝；忙碌和本地1.5秒冷却阻止误连发。不额外进入/连接，不恢复视频、不打开接收。
- 不跟随重定向，不自动重发；网络/解析失败统一显示“结果未确认”。平台限制和认证失效返回脱敏文案，不打印正文/响应/Cookie，不把原始错误经IPC带到renderer；认证失效结束对应房间会话。平台接受才清当前正文，不伪造本地接收回声，真实发送与显示效果需用户手动验收。
- 两种弹幕样式共用 `DanmakuComposer` 和每房间独立的renderer内存草稿：滚动为浮层，列表在底部。界面只含输入框和纯图标发送按钮，框内右侧显示已输入/额度；仅指针悬停输入框时显示目标、账号、额度来源、发送状态与操作说明，移开立即关闭，聚焦不触发或保留提示。输入焦点只保留一层主题边框，不叠加全局光圈。未进房时点击同一图标显式选择账号，不静默进房或发送草稿；输入期间暂停渐隐，IME选字不误发，Space正常输入。
- 评论列表的内嵌/外置切换仅更新每卡 `commentPreferences.placement`，默认outside，inside覆盖画面右侧不挤压视频。始终复用原portal/CommentPanel/DanmakuComposer，不重建连接、切账号、清历史或丢草稿；内嵌不允许单独拖动/缩放。内嵌标题及输入在无指针/键盘焦点时延迟1秒、约200ms淡出，正文仍显示；输入、发送中及调节滑条保持操作区可用，隐藏区inert防误触，不改变发送权限、接收和账号会话。

## 验证

账号provider、仓储、service和面板分别有定向测试。仓储测试使用测试专用AES-GCM加密器验证密文/重开/损坏保留，生产用safeStorage；service测试的临时仓储仅为隔离用例，不代表系统加密实测。真实会话扫码、多个真实账号保存后重开、平台失效情况仍需用户手机参与验收。

参考协议资料：官方passport QR接口；https://github.com/bilibili-plugins/bilibili-api-collect/blob/master/docs/login/login_action/QR.md 。系统加密说明：https://www.electronjs.org/docs/latest/api/safe-storage 。非官方接口可能变化，失败时明确报错，不回退到完整网页或收集更多凭据。
