# 观看状态图标 · 静态设计画廊

直接打开 [index.html](index.html)，无需 npm、服务或网络请求。所有预览切换只影响这个页面，不改应用状态，也不连接 B 站。全部对照图为 [comparison.svg](comparison.svg)。

## 已选定的状态设计

| 状态 | 图形 | 颜色 |
|---|---|---|
| 未开播 | 原有红叉 | `#F07884` |
| 已开播但未播放 | 原有蓝点 | `#76A9FF` |
| Peek / 外部预览 | **E 画面观察 · Lucide ScanEye** | 淡紫 `#B4A1F2` |
| 已进入房间 | **R1 用户已在场 · Lucide UserRoundCheck** | 绿色 `#7CDAA5`，仅预留设计 |

用户已选定 **E 紫色 + R1 绿色**，画廊默认展示此组合。其他方案保留用于对照；暖金和灰粉未采用。E「画面观察」已接入应用侧栏及拖动浮层的 Peek 播放状态；R1 绿色只保留为未来设计，未增加进房按钮、请求或状态逻辑。

## 文件与来源

- `icons/peek-a.svg`：Lucide Eye（现成图标）
- `icons/peek-e.svg`：Lucide ScanEye（现成图标）
- `icons/inside-r1.svg`：Lucide UserRoundCheck（现成图标）
- `icons/inside-r3.svg`：Lucide DoorOpen（现成图标，不推荐把动作当作已进入状态）
- B/C/D/F 和 R2：本次自绘，沿用24×24视图、1.8线宽、圆端点，方便与现有主题统一。
- Lucide图标直接来自项目已有 `lucide-react` 依赖，不新增依赖；其许可为 ISC，完整文本见 `LUCIDE-LICENSE.txt`。

SVG为独立文件；画廊内联使用currentColor以便比较。选定资源为 `icons/peek-e.svg` 和 `icons/inside-r1.svg`。下载单个SVG使用默认配色，不随画廊临时换色。应用通过共享的 `RoomStatusIcon` 使用 Lucide `ScanEye`，颜色由主题令牌 `--status-peek` 提供。

## 语义边界

Peek图标只能表示应用以媒体预览方式观看，不能承诺完全匿名或不计观看。未来“房内”应由明确且可验证的业务行为驱动，不能将成功解码、拿到房间消息token或连接socket直接等同于进房。进房功能尚未实现，当前项目“不加载B站页面、不登录、不主动进房”的约束保持不变。
