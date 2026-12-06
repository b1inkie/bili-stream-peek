# Bili Stream Peek

开始工作前，完整阅读并遵循 `D:/ai/dev_workflow/AGENTS.md`。
本项目根目录为当前目录，不是工作流根目录。
采用 Electron + React + TypeScript 工作流，并应用 Tauri 工作流中主题、共享 UI 和圆角窗口的规则，不引入 Tauri/Rust。

## 产品硬约束

- 一个主窗口内的多直播画布；小窗不是独立 BrowserWindow。
- 不加载 B 站首页、直播间网页或完整官方播放器，不读取现有浏览器 Cookie。用户已授权新增可选多账号扫码登录，仅由独立账号模块处理并本机加密持久化。
- 默认 Peek 取流保持匿名，不因登录或切换账号携带账号凭据；本轮仅做账号管理，不实现进房，不发送 roomEntryAction、弹幕 WebSocket 或观看任务心跳。
- 登录只请求白名单认证接口，Cookie/refresh_token 只留主进程，加密存储不可用时拒绝保存，禁止降级明文；renderer/preload 不暴露凭据或任意带登录请求接口。
- 不能承诺媒体请求不被平台统计，不称为“完全隐身”。
- renderer 必须 sandbox、contextIsolation，禁用 nodeIntegration，preload 只暴露窄接口。
- 默认静音；暂停/删除真正释放播放器及媒体流，不只隐藏 video；不持久化临时签名播放地址。
- 卡片右上角只收起画布卡片并卸载播放器，侧栏条目保留；点击条目重新打开时保持暂停。真正删除房间由侧栏右键红色删除执行；收起状态持久化，全部播放/排列不得重新打开已收起卡片。
- 用户暂停的直播不得因代码编辑、热更新、刷新或重启而恢复播放；暂停意图必须持久化。现有 ai-test 明确专供 AI 测试，允许热更新和调试，必要时经 Portkeeper 重启；不要因此恢复已暂停直播。
- UI 先统一主题令牌和共享控件；下拉非原生，弹窗/设置面板支持键盘、关闭与焦点恢复。
- 不自动提交、推送、发布。发布模式尚未决定，不添加安装器或自动更新。

## 验证

`npm run typecheck`、`npm test`、`npm run build`。
日常开发与界面验证只使用现有 Portkeeper 受管 ai-test 实例；它专供 AI 测试，不是用户日常实例。允许在此热更新、调试，必要时经管理器重启，但不得并开 ui-check 或第二个 Electron 实例。既有隔离回归脚本仅保留为专项工具，未经明确需要不启动。没有桌面操作权限时报告限制，不绕过授权。
`npm run pack:dir` 仅生成未安装目录用于本机验证，不代表已完成分发或安装验收。

## 本地服务统一管理

- 启动长期服务前阅读 `D:/ai/service_port_conflict/skills/portkeeper-services/SKILL.md`。
- 已登记项目 `bili-stream-peek`，服务 `preview` / `ai-test` 分别映射固定同名逻辑实例；日常用 `npm run dev` / `dev:stop` / `dev:restart`，它们调用 Portkeeper，不直接脱管启动。
- `ui-check` 为可选的无端口隔离回归服务，不与用户窗口同时开启。日常直接检查现有受管窗口；独立数据目录不是并开窗口或绕过 Portkeeper 的理由。
- 新命名端口先申请再登记，不猜端口。使用实际 `ports.http`，源码不写死 5173/3009/3010；不关闭外部占用者。
- start 入口内置先停旧再启动、同名串行锁与身份验证；停止失败或归属不明就失败并保留现场，不强杀，不换名称绕过。
- CLI 同名复用不是重启；需要重启走 stop → start。无 `${instanceName}` 模板，不虚构字段。
- 用户 preview 和 AI ai-test 独立数据/构建目录，仅停止本任务新建的测试实例，不操作用户或其他项目实例。
- 运行凭据不打印、不写入 dev-services.json；日志和临时配置在 `_ai_work/`。
