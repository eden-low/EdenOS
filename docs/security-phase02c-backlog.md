# Phase 02C 安全待办（仅登记，未实施）

2026-12-10。此处仅记录所有者指定的两项后续调查；不启动Phase02B/02C，不授予任何配置、计费、Rules、数据或部署操作权限。

| 待办 | 已有只读证据 | 后续须确认 | 本轮处理 |
|---|---|---|---|
| Storage bucket配置偏差 | Production/staging公开客户端六项Web配置一致；与Firebase管理配置比较，仅storageBucket不同（旧appspot.com/新firebasestorage.app格式）。两候选bucket的元数据GET均404；现有三项OCR用图片内联传输，不依赖Firebase Storage | 目标bucket是否应存在、是否实际使用、配置来源、必要权限/费用及兼容性；不得仅凭后缀自动改值 | 登记；不创建bucket、不改变量、不改Storage Rules |
| 备份/PITR | 默认Firestore数据库管理API显示PITR disabled、versionRetentionPeriod=3600s；备份及计划列表均为空 | 数据恢复目标、费用、方案、最小权限、演练与数据保护 | 登记；不启用PITR/计费、不创建备份/计划、不恢复真实数据 |

以上是2026-12-10读取时的管理元数据，不证明存在其他外部备份。相关证据在此前只读复核对话中；后续立项须另行授权。
