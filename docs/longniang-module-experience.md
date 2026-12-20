# EdenOS 模块视觉迁移

模块从 Phase 2 冻结候选分出。Today、开机和导航保留已完成的版本。Finance、Exercise、Records、Weekly Review、Cosmos 和 About Eden 沿用原版视觉。Anime 使用 3.4 冻结候选的影院界面，保留真实目录、观看进度与播放器。

## 本地预览的媒体输入

配置 `VITE_EDEN_MODULE_MEDIA_BASE` 为可访问的同源目录，例如 `/media/longniang-modules/preview-v1`。在该目录提供以下五个文件。各模块在打开时按需读取自己的图片。缺少配置或加载失败时显示带标签的渐变背景，Compact 不加载装饰主图。

| 文件 | 主题 | 原版部署图片对应文件 |
| --- | --- | --- |
| `study.webp` | Money 阳光书房 | `study-BPANj1jD.webp` |
| `pool.webp` | Exercise 户外泳池 | `pool-CbIXrPsw.webp` |
| `records.webp` | Records 夜晚图书馆 | `records-KbI35p8-.webp` |
| `review.webp` | Weekly Review 黄昏河畔 | `review-BNjCGwST.webp` |
| `room.webp` | About Eden 的房间 | `room-CXOdvLV7.webp` |

五张部署版 WebP 保存在本地仓库之外。Cosmos 的星球、轨道和望远镜由页面绘制。已有 About Eden 插画和 13 套衣橱继续使用项目资产。房间目录提供 Laptop、Notebook、Swim goggles、Wardrobe、Black cat、Display shelf 与 Iden 开关。Compact 的选择跨模块保留，Today 继续读取自己既有的选择。

## Anime 影院私有素材

需要插画时，设置 `VITE_EDEN_ANIME_CINEMA_MEDIA_BASE` 为由部署方提供的同源版本目录，例如 `/media/eden-cinema/v1`。部署方在仓库外保管素材，在该目录提供 `cinema-desktop.webp`（2100 × 749）与 `cinema-mobile.webp`（1536 × 1024）。版本目录须由实际的访问控制保护，媒体响应使用 `Cache-Control: private, no-store`。环境变量只保存路径，勿填写凭据。

Immersive 按布局按需读取一张图，Compact 不请求插画。未配置或加载失败时仍能使用观看队列、目录和片单，且没有插画热点。黑猫反馈仅在浏览器会话内，深夜时段沿用古晋时间 23:00–05:59。连续三次互动且相邻间隔不超过 1.25 秒时触发连续反馈，气泡停留约 3 秒。

## 迁移边界

Finance 的余额、目标、预算和交易继续来自现有数据源，Capture 复用现有录入入口。Records 搜索对已加载的标题、类别及备注做本地匹配，与已有类型筛选并行。Weekly Review 继续存储原有反思字段，Cosmos 继续使用现有六个入口与 AI 权限。模块场景不需要账户写入或新的网络服务。
