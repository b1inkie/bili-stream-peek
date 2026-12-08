# 观看状态图标 · 静态设计画廊

直接打开 [index.html](index.html)，无需 npm、服务或网络请求。所有预览切换只影响这个页面，不改应用状态，也不连接 B 站。全部对照图为 [comparison.svg](comparison.svg)。

## 已选定的状态设计

| 状态 | 图形 | 颜色 |
|---|---|---|
| 未开播 | 原有红叉 | `#F07884` |
| 已开播但未播放 | 原有蓝点 | `#76A9FF` |
| Peek / 外部预览 | **E 画面观察 · Lucide ScanEye** | 淡紫 `#B4A1F2` |
| 已进房 · 正在观看 | 小人右下角实心播放三角 | 绿色 `#7CDAA5` |
| 已进房 · 已暂停，陪伴中 | 小人右下角暂停双竖线 | 柔琥珀 `#E5BE78` |
| 已进房 · 加载/缓冲/播放失败 | 小人右下角中性虚线圆 | 灰紫 `#A19AAF` |

原版画廊保留 **E 紫色 + R1 绿色** 的历史对照。当前应用已将R1勾选徽标更新为播放/暂停徽标：使用 `RoomPresenceIcon` 沿用Lucide人像轮廓，观看为绿色、暂停陪伴为柔琥珀色。侧栏、拖动浮层、卡片进退房按钮和条目详情共用同一状态映射；只有主进程进房成功后才显示人像。

## 文件与来源

- `icons/peek-a.svg`：Lucide Eye（现成图标）
- `icons/peek-e.svg`：Lucide ScanEye（现成图标）
- `icons/inside-r1.svg`：Lucide UserRoundCheck（现成图标）
- `icons/inside-r3.svg`：Lucide DoorOpen（现成图标，不推荐把动作当作已进入状态）
- B/C/D/F 和 R2：本次自绘，沿用24×24视图、1.8线宽、圆端点，方便与现有主题统一。
- Lucide图标直接来自项目已有 `lucide-react` 依赖，不新增依赖；其许可为 ISC，完整文本见 `LUCIDE-LICENSE.txt`。

SVG为独立的历史设计资源；画廊内联使用currentColor以便比较。原选定资源为 `icons/peek-e.svg` 和 `icons/inside-r1.svg`。当前应用通过共享的 `RoomStatusIcon` 使用Lucide `ScanEye`，通过 `RoomPresenceIcon` 使用播放/暂停人像；颜色来自 `--status-peek`、`--status-watching`、`--status-accompanying`，未播放且非主动暂停时使用中性 `--status-entered`。

## 语义边界

Peek图标只能表示应用以媒体预览方式观看，不能承诺完全匿名或不计观看。房内状态只由用户显式进房且主进程完成认证连接、进房上报后显示；进入中不提前显示人像，退出或断线恢复原有播放/开播状态。房内只有实际playing且未暂停时显示绿色播放徽标；用户暂停优先于晚到的playing事件，显示琥珀暂停徽标；加载/缓冲/错误不得伪装为正在观看或主动暂停。暂停视频不等于退房。默认Peek仍不带账号、不自动进房，进房不加载B站页面、不自动互动。
