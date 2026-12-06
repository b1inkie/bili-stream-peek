# Bilibili 直播首页预览机制分析

## 结论

首页存在两条不跳转直播间页面即可播放的路径：

1. **顶部大播放器**：实例化完整的 `window.HomePlayer`，有取流、UI、弹幕及直播消息连接等功能。
2. **直播卡片悬停预览**：使用 `HomePlayer.fMp4Player` 底层播放器，只取媒体流，静音播放；不实例化完整 HomePlayer。

“不打开直播间页面”与“不产生任何平台可见的观看行为”不是同一件事。首页大播放器会建立直播消息连接；卡片轻预览虽未在所分析的调用链中建立弹幕连接，取流 API/CDN 仍能记录请求。不能据此前端代码断言是否计入人气、观看记录、进场提示或其他后台统计。

### 独立活动播放器链接纠正

`https://www.bilibili.com/blackboard/live/live-activity-player.html?cid=房间号` 虽然只显示播放器，但**不是首页卡片轻预览的独立入口**，不能用来满足“不建立房间业务连接”的要求。此前给出的该链接不适合这个目标。

重新检查活动页及其 `activity-player.prod.min.js` 后确认：

- 活动页把 `enterTheRoom` / `entrance` 交给播放器的 `entrance` 配置；bundle 中该配置只决定“进入直播间”按钮的呈现，不控制 socket 初始化。
- `danmaku=0` 隐藏弹幕、`send=0` 关闭发送相关 UI，都不是断开房间连接的开关。
- 活动包装器仍创建完整播放器核心（`isActivity: true`）；核心构造时创建房间 socket 管理器并执行 `connectSocket`，这一步不受上述按钮参数控制。
- socket 走 `getDanmuInfo`，连接 `/sub`，认证数据包含 `roomid`、用户 ID、buvid 和 token 等。因此它会建立房间消息通道；不据此进一步断言某账号是否一定触发进场提示、写入观看历史或增加人气，后者需要单独验证。
- 进一步对比普通房间页面的 `app.5f527ade9f875ac3ccc6.js`，能找到单独的 `POST /xlive/web-room/v1/index/roomEntryAction`（参数 `room_id`、`platform: "pc"`），以及观看心跳管理逻辑。在本次下载的首页入口、首页播放器和活动播放器 bundle 中均未匹配到 `roomEntryAction` 字符串。这进一步说明“消息 socket 连接”和“进房业务上报”必须区分；但字符串未出现不能证明运行时所有依赖都不发相关请求，仍需实际网络验证，不能宣称活动播放器一定进场或一定隐身。
- 首页卡片轻预览是首页内部组件；仅分析该组件、没有找到它的独立 URL，不能推导出“没有官方独立入口”，也不能推导出“只能自建播放器”。此前这种扩大结论不成立。

### 已核实的官方独立入口

重新查阅官方文档后确认，官方确实提供独立播放器页面：

1. **桌面播放器 Demo**：<https://live.bilibili.com/blackboard/live-web-player-demo-v3.html>。官方文档 <https://live.bilibili.com/p/html/bilibili-live-player/docs/> 的“demo展示”直接链接到此页。HTTP 200，页面有“房间号”输入框和“加载”按钮；其脚本读取输入框并实例化 `new Player(..., { cid: roomId, ... })`。初始房间来自 localStorage，缺省为 `21144080`，没有读取 `cid` / `roomId` 查询参数，不应伪造这种直达参数。页面加载的是 `room-player.test.min.js`，不是卡片轻播放器，因此此入口的存在不能作为“不建立房间连接”的证据。
2. **独立 H5 播放器**：`https://www.bilibili.com/blackboard/live/live-mobile-playerV3.html?roomId=房间号&danmaku=0`。官方文档 <https://live.bilibili.com/p/html/bilibili-live-player/docs/new-player-h5.html> 列出了此地址与 `roomId` 参数；页面源码实例化 `MPlayer`。官方文档提示使用手机端或桌面 Safari。本次确认页面 HTTP 200，未做浏览器播放及进房行为验证。
3. **活动播放器**：上述 `live-activity-player.html` 也是官方公开入口，但已确认其核心会初始化房间消息连接。

这三类是已核实存在的官方独立页面，不能自动等同于用户所说的首页预览窗口。本次尚未定位并验证“独立打开、与首页轻预览同一路径且不建立房间连接”的官方 URL。存在官方入口、页面是否跳转、socket 是否连接、是否发送进房上报以及是否产生进场提示，应分别验证，不以其中一项替代另一项。

若要自行实现仅媒体预览，可以只调用取流接口与轻播放器；这是可选实现方式，不是“官方没有入口”的结论。媒体请求依然会留下服务端记录，不能承诺平台不可见。

## 分析依据与边界

直接获取公开 HTML/JavaScript，并使用独立 HTTP 请求验证接口和流数据。没有使用登录 Cookie，没有连接弹幕 WebSocket，没有向直播间发送消息。

本次未进行交互式浏览器操作或完整视频解码验收，因此鼠标交互来自源码分析，而“取流成功”以 API 返回及 CDN HTTP 200、FLV 文件头为依据。

公开源文件：

- 首页：<https://live.bilibili.com/>
- 当前入口 JS：<https://s1.hdslb.com/bfs/static/blive/fenice-next/assets/index-CrPq49Bc.js>
- 首页播放器：<https://s1.hdslb.com/bfs/blive-engineer/live-web-player/home-player.prod.min.js>

入口 JS 文件名包含构建哈希，后续可能变化；压缩符号名不是稳定 API。

## 一、卡片悬停预览

当前入口 JS 的关键符号为 `Sw`（悬停生命周期）、`bw`（轻播放器）、`yw`（取流地址拼接）。

### 触发与销毁

1. 监听卡片 `mouseenter` / `mouseleave`。
2. 鼠标进入后延迟 **120 ms**，避免快速经过卡片反复取流。
3. 检查房间 ID 及卡片数据的 `is_auto_play`。
4. 创建轻播放器，调用取流接口。
5. 取流返回有效地址后创建 `video`，使用 MSE 播放；成功后挂载到卡片，封面淡出。
6. `video.muted = true`，并设置 `disablePictureInPicture = true`。
7. 鼠标离开或组件卸载时停止/销毁播放器，移除视频节点。
8. 取流/播放失败时不挂载预览，仍保留封面。

源码也处理了取流过程中鼠标已经移出的情形，避免把过期结果继续挂载。

### 取流接口

```http
GET https://api.live.bilibili.com/xlive/web-room/v2/index/getRoomPlayInfo
```

卡片实际传参：

```js
{
  room_id: roomId,
  no_playurl: 0,
  mask: 1,
  qn: 0,
  platform: "web",
  protocol: "0,1",
  format: "0,1,2",
  codec: "0,1",
  special_scenario: 2
}
```

- `special_scenario: 2` 用于首页场景；完整首页播放器也会加此参数。它不是隐身开关。
- `qn: 0` 让服务端选默认档位。实测不同房间分别返回 `250` 或 `10000`，不能把预览固定理解为低清。
- 所检查的卡片路径会拒绝 `is_locked` 或 `encrypted` 的返回。
- 接口未公开承诺稳定性；是否要求登录、签名或其他校验会随房间及风控变化。本次三个公开直播样例均无 Cookie、无额外 WBI 参数即可返回。

返回结构关键路径：

```text
data.playurl_info.playurl.stream[]
  ├─ protocol_name
  └─ format[]
       ├─ format_name
       └─ codec[]
            ├─ codec_name
            ├─ current_qn / accept_qn
            ├─ base_url
            └─ url_info[]
                 ├─ host
                 └─ extra
```

首页轻预览选 `stream[0].format[0].codec[0].url_info[0]`，拼接规则为：

```js
const stream = data.playurl_info.playurl.stream[0];
const codec = stream.format[0].codec[0];
const urlInfo = codec.url_info[0];
const url = urlInfo.host + codec.base_url + urlInfo.extra;
```

`extra` 带有签名、有效期和调度参数，必须完整保留，不能只拿 `base_url` 或缓存成永久地址。自己实现时宜按协议和浏览器编解码能力选择，而非无条件取第一个。

### 播放器原理

源码的核心调用（示意，非完整实现）：

```js
const video = document.createElement("video");
const player = new HomePlayer.fMp4Player(new MediaSource(), video);
player.src = url;
video.muted = true;
video.disablePictureInPicture = true;
await video.play();
```

虽然类名叫 `fMp4Player`，**不代表网络输入一定为 fMP4**。本次三个样例选到的首路均为 HTTP-FLV / AVC，CDN 返回 `video/x-flv` 和 `FLV` 文件头。播放器会将输入转换为适合 MediaSource 的媒体片段后交给 `video`。

```text
直播流 API → 带签名 CDN 地址 → HTTP-FLV
                             ↓
                   拉取 / 解复用 / 转封装
                             ↓
                   MediaSource → <video>
```

因此不能简单使用 `video.src = flvUrl` 代替这套播放器。自研项目可考虑 mpegts.js 的 FLV/MSE 路径，或在接口实际提供 HLS 时用 hls.js / 浏览器原生 HLS；需要处理相应兼容性与许可证。

## 二、首页顶部大播放器

首页入口在 `Aw.create` 中创建完整播放器，主要配置：

```js
new HomePlayer(container, {
  cid: room.roomid,
  rnd: Math.floor(Date.now() / 1000),
  type: 0,
  backgroundFilter: true,
  coreType: 2,
  coreProtocol: 0,
  UI: { /* 首页专用控制项与插槽 */ }
});
```

播放器资源通过首页 HTML 动态加载：

```text
https://s1.hdslb.com/bfs/blive-engineer/live-web-player/home-player.prod.min.js
```

这个 bundle 同时导出 `HomePlayer` 及 `HomePlayer.fMp4Player`；首页两种路径共享代码包，但不是同一条初始化链。

完整 HomePlayer 的源码明确包含：

- `getRoomPlayInfo` 取流，首页场景传 `special_scenario=2`，其请求调用启用 WBI 支持。
- 创建 `scene: "home"` 的直播消息 socket 管理器。
- `/xlive/web-room/v1/index/getDanmuInfo?id=...&type=0`。
- 连接 `wss://.../sub`，认证携带 `rid`、用户 ID（缺省 0）、token 等。
- 消息心跳、直播状态更新、弹幕配置、遮罩及播放遥测等功能。
- 点击“进入直播间”时才 `window.open` 打开房间地址。

所以大窗口确实没有加载直播间页面，但它不是只有一个裸视频标签，也不能保证没有房间相关业务行为。

## 三、实际 HTTP 验证

从下面的首页列表接口取得当前直播样例：

```text
GET https://api.live.bilibili.com/xlive/web-interface/v1/index/getListV2?platform=web
```

响应 `code: 0`，包含 `banners`、`my_idols`、`area_list`、`recommend_room_list`、`list` 等字段；抽查卡片的 `is_auto_play` 均为 `1`。

以下请求都未携带 Cookie，仅使用普通 UA 及首页 Referer/Origin：

| 房间 ID | 主播 | 取流 code | 首路格式 / 编码 | 返回 qn | CDN |
| --- | --- | --- | --- | --- | --- |
| 26912817 | 雪梨阿雪梨 | 0 | FLV / AVC | 250 | HTTP 200，有效 FLV 文件头 |
| 1997905272 | 雾也-H | 0 | FLV / AVC | 10000 | HTTP 200，有效 FLV 文件头 |
| 634813 | 爱琳野 | 0 | FLV / AVC | 250 | HTTP 200，有效 FLV 文件头 |

首个样例还返回 HTTP-HLS，包含 TS 和 fMP4 分段形式，以及 AVC/HEVC 选项。不能据一个样例保证所有房间都提供相同协议与编码。

跨域相关补充验证：

- 首页 Origin 请求取流 API：HTTP 200，返回 `Access-Control-Allow-Origin: https://live.bilibili.com` 及 `Access-Control-Allow-Credentials: true`。
- 将同一个 API 请求的 Origin/Referer 改为 `http://localhost:5173`：本次返回 **HTTP 403**。不能假设独立网页可直接跨域调用此接口。
- 已取得的首个样例 CDN 地址：无 Referer 请求、localhost Origin/Referer 请求均能得到 HTTP 200 和有效 FLV 前缀；CDN 返回允许对应读取的 CORS 头。这不保证其他 CDN 节点或后续签名行为相同。

上述只验证短时媒体读取，没有做长时播放、断线重连、完整解码或所有房间兼容性测试。实时房间、码率、地址和策略随时会变化，不保存完整临时签名 URL。

## 四、能复用什么

若目标是独立“直播预览”工具，建议复用**卡片轻预览的架构**，而非 iframe 嵌入直播间或直接依赖完整官方 HomePlayer：

```text
输入房间号 / 选择直播卡片
            ↓
本地后端或扩展后台请求公开取流接口
            ↓
筛选可用协议、编码和画质
            ↓
前端轻播放器播放 CDN 流
```

- **普通独立网页**：本次 localhost API 请求被拒绝，宜有本地/自建后端；不要让浏览器前端试图伪造 Origin/Referer。后端只能在正常权限与访问策略范围内调用。
- **浏览器扩展**：可以在声明必要站点权限后由扩展后台请求，或在原站页面内增强交互；仍需遵循平台和浏览器限制。
- **桌面工具**：通过自己的网络层获取播放信息，再交给轻播放器；不必加载整个直播间 UI。
- 不需要弹幕时，不主动初始化弹幕连接及房间交互业务。
- 静音用于满足自动播放策略，不意味着流没有音轨；主动点击后能否出声还取决于实际媒体音轨和浏览器策略。

必须处理的工程边界：直播结束/轮播/转播、锁定或加密房间、地区和版权限制、登录要求、签名失效、403/风控、断线重试、备用 CDN、HEVC 支持及资源销毁。

官方已发布首页、房间页和活动播放器的接入及 API 文档：<https://live.bilibili.com/p/html/bilibili-live-player/docs/>。因此不能笼统称这些播放器完全没有对外接口；但压缩类名、内部方法和当前资源版本仍不应当作长期稳定契约，公开接入文档也不等于授予代码复制、内容再分发或绕过访问限制的权利。
