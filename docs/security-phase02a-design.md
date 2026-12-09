# Eden OS Security Hardening — Phase 02A Report

状态：**已获所有者批准开展本地实现；本文保留审批时设计快照**。2026-12-09。后续补充要求以 Asia/Kuching 为准；实际实现、验证和运维边界见 [图片 AI 运维说明](security-image-ai-operations.md) 及独立 Phase 02A Implementation 报告。下文“未实施/待批准”描述的是首个检查点当时的状态，不构成云端操作授权。

## 1. 开发基线与当前工作

| 项目 | 核实结果 |
| --- | --- |
| 开发分支 | `security/phase02a-ai-cost-abuse` |
| Worktree | `D:\DevWorktrees\EdenOS\20261209-security-ai-cost-02a` |
| 基线 / 当前 HEAD | **`9dbe42ff5c4abdb2943465cb69d9ca37c3c34878`**，最新 GitHub staging；已经 fetch 核对 |
| GitHub main | `0c12b724d388e3a1316d4bc5bb050fa7514ba955` |
| PR | 当前没有开放 PR；本任务未创建 PR |
| staging CI | `Capture and finance checks / verify`：success，同 staging SHA；[检查记录](https://github.com/eden-low/EdenOS/actions/runs/46430207537/job/141887628522) |
| main CI | `Anime content sync / sync`：success，同 main SHA；[检查记录](https://github.com/eden-low/EdenOS/actions/runs/48156868764/job/147798516519)，不代表本次加固测试 |
| 公开部署 | Production/Staging 普通 GET 均 200；staging-build.json 为 `51c7f929af560698fe66b9f68f00c40451855d75` |
| Netlify 管理状态 | Deploy ID、Ready、实际 Functions timeout、Functions 环境上下文未核实；没有可用管理 API token |
| Firebase | 权威配置一致性、当前 IAM/线上 Rules/TTL 未核实。本轮没有读取真实用户或业务文档 |

主目录仍为 `fix/cosmos-staging-diagnostics @ 43932d7bfcfd9366480b2c7bc9a728199549e0c7`，没有用旧 HEAD 开发，保留 `README.md` 修改及未跟踪 `AGENTS.md`、`docs/worktree-lifecycle.md`。已检查 Git 登记、同用途分支/目录和相关开发进程，未发现同任务 Worktree；没有接管或更改其他任务目录。

实际新增仅本设计文档及独立交付证据。业务源码、Rules、依赖、lockfile、环境变量均未修改；未安装依赖、运行应用测试、提交、推送、合并或部署。

## 2. 待批准的权限与额度建议

### 方案 A：Google 身份 + 明确 UID allowlist（推荐）

三个图片接口要求有效 Firebase ID Token，建议在本轮接口范围内启用撤销检查。收费资格必须同时满足：已验证的 Google 登录身份、服务端 policy 的该环境 UID allowlist、总开关开启、配额可用。不能只检查 email、浏览器 isAnonymous 或客户端传来的 UID。

Guest 继续可以登录和使用手动记账/运动等既有功能，但**建议不允许调用这三个收费图片接口**。这是待批准的权限变化，目前没有实施。Guest 绑定 Google 不迁移/合并数据；若 Token 仍反映匿名登录，需刷新或明确重新验证，不自动退出 Guest。

备选 B：保留 Guest 图片 AI，但仅允许所有者逐个批准的匿名 UID，共用同样预算。缺点是匿名身份难恢复，绑定/换设备要维护名单，不能把“所有 Guest 可用”当作受控默认。

只允许所有 Google 用户而不设名单仍会开放自助注册消耗成本，不建议作为个人项目的第一版。名单建议放在服务器读取、客户端不可访问的 Firestore policy，而不复用 Cosmos allowlist；这样可以独立授权及撤销，不改变 Cosmos。

### 建议数值（均是提案，不是已生效配置）

计量单位：**一次受预算保护的模型调用尝试**，不是一次成功识别，也不是金额。主调用和 fallback 各占 1；SDK 自动重试关闭。三个接口共用池，切换接口/账号/Function 实例不会得到新预算。

| 约束 | 建议起点 | 依据与取舍 |
| --- | --- | --- |
| 同 UID 每日 | 20 次模型尝试，跨三个接口、跨 staging/production 共计 | 个人使用的保守起点；全用双模型时约 10 次识别，全用主模型时最多 20 次；没有真实流量依据，须所有者确认 |
| 三个图片接口全站每日 | 100 次，涵盖全部 UID、实例及两个环境 | 约 5 个用户每日各 20 次；仅是试运行控制值 |
| 全站每月 | 1,000 次，共同外层上限 | 避免每天达到 100 后整月持续消耗；未据此估算供应商金额 |
| staging 子额度 | 全站额度内再限制 10 次/日、4 次/UID/日 | 不是额外 10 次；production + staging 合计仍不超过全站上限 |
| 并发 | 同 UID 1 个识别请求；全站 2 个；staging 最多 1 个 | 简单、适合低流量；模型调用在单请求内串行 |
| 日期窗口 | `Asia/Kuching` 自然日/月，服务端计算 | 不信任客户端日期；保留旧窗口数据，不因午夜清空在途并发 |

当只有 1 次余额，允许只预留主调用，禁用本请求 fallback；余额为 0 则在调用模型前拒绝。余额充足则预留最多 2 次，成功仅用主模型时释放确定未调用的 1 次。客户端不选择权重/次数。

上述“全站”仅指本轮三个图片接口。Cosmos/其他系统和使用同一 Gemini key 的旧版本仍可能产生费用；不同模型、输入/输出 token 和供应商计费也不同。**应用层次数限制不能保证供应商账单绝对上限。**

## 3. 持久存储与原子预算

推荐复用已有 `firebase-admin 14.4.0` 和共享 Firebase 的 Firestore，新增 server-only 顶层命名空间，例如 `_imageAiGuard`，不新增 Redis/数据库/第三方包。已评估 [Bottleneck](https://github.com/SGrondin/bottleneck) 的 Redis 集群模式和 [rate-limiter-flexible](https://github.com/animir/node-rate-limiter-flexible)；它们的通用计数能力不能直接替代多级额度、fallback 预留和请求状态的共同原子提交，引入额外设施也非当前首选。

拟定文档：policy、按日全站计数（内含环境子计数）、按月全站计数、按日 UID 计数（内含环境子计数）、独立全局并发租约、请求幂等账本。固定共同命名空间不能由客户端或 deploy ID 改写；新部署不能自动获得新额度。

事务规则：所有读在写之前；先读取 policy、请求账本、日/月/UID 计数及并发文档，再同时判断和写入。任何约束失败，整个预留不提交。并发文档独立于日/月窗口，防止午夜绕过。以 `已计入尝试 + 尚未使用的预留` 对照额度。请求绑定接纳时的日/月桶，跨午夜的最多 45 秒在途请求继续记入原桶；不把这描述成供应商实际发生时刻的精确日账。

每次 provider 调用前再次在事务中检查 policy 开关、所属请求/租约、deadline 和剩余预留，持久写入唯一 attempt 标记，并将 1 次预留转成计入尝试。提交确认后，才在事务外调用 provider。Firestore 事务可能自动重试，因此事务回调绝不能调用模型、打印业务数据或产生其他外部副作用。[官方事务说明](https://firebase.google.com/docs/firestore/manage-data/transactions)

这里计入的是“已持久登记、准备发出的尝试”，不是供应商确认的收费记录。提交后、实际发出前进程崩溃也可能保守占用一次额度；不以缺少响应作为退款证据，不承诺分布式的 exactly-once 计费。

事务提交/读取结果不确定、Firestore 异常、policy 缺失/格式不合法、未知环境或剩余时间不足：一律拒绝新调用，不用内存 Map 顶替，不因“没读到计数”归零。新日/月计数的创建也必须通过同一事务；policy 不可隐式创建。

### 失败、回收与并发取舍（建议严格方案）

| 情况 | 预算与并发处理 |
| --- | --- |
| Token/授权/图片验证失败 | 不调用模型，不产生模型尝试扣减 |
| 已预留但确定未进入 attempt-start | 取消/到期后，以匹配请求和 fencing token 的事务释放预留和槽位；旧 worker 不得再开始 |
| 模型已开始，收到确定终态响应 | 已发起的 1 次保守计入；无论成功、4xx、5xx 或解析失败，不自动返还它 |
| 主调用成功 | 原子释放确定未使用的 fallback 额度和槽位，写终态 |
| 可恢复、确定结束的主响应 | 检查剩余预留、开关、总 deadline 后最多一次 fallback，另计 1 次；不隐藏额外 SDK 重试 |
| 429、认证/计费错误 | 不 fallback，不把供应商已限流变成更多调用 |
| 网络结果不明/超时/进程消失 | 已开始尝试照计；不自动重发，不因 TTL 到期退回。未开始的 fallback 可在持久终态确认后释放 |
| 已开始但无法证明完成 | 并发槽位标记 uncertain/quarantined，**不靠时间到期自动开放更多收费并发**；需要所有者核对后单独授权释放 |
| 结算写入失败 | 保留更保守的预算/槽位，发脱敏告警，不以“终于可以重试”再次调用 |

严格方案代价：两个未知完成状态可使全站暂时停止图片识别，需要人工处理。备选是超时加安全等待后自动释放并发槽，但无法证明供应商没有继续工作；该可用性优先策略须所有者另行选择，不能暗中实施。TTL 是异步保留策略，不能作为安全锁。[官方 TTL 说明](https://firebase.google.com/docs/firestore/ttl)

fencing token 防止旧 worker 结算或释放新请求的槽位；外部 Gemini 并不验证该 token。即便本地请求被 abort，也不保证供应商取消处理/不计费，故不宣称严格限制供应商内部在途作业数。

## 4. 幂等、重试与隐私边界

客户端为一次明确提取生成并保留一个 `Idempotency-Key`，绑定 UID、接口、MIME 与图片字节摘要；网络重试/同页重复点击继续用原键，不能每次 fetch 新建。三个端点都做服务端账本校验，换 key 的新请求仍受共享额度控制。

同 key、不同请求摘要返回冲突；同 key 正在处理返回 in-progress；已完成/失败/unknown 均不再调用模型。不同 UID 不能查询另一个 UID 的状态；返回中不暴露其他 UID 的计数或并发信息。provider 不放进 Firestore 自动重试循环。

建议**不把图片、OCR 文本、识别结果、Token 或财务明细存入幂等账本**；只记录摘要、端点、policy/model 标识、计数、状态和时间。取舍：成功响应丢失后，原 key 可证明“已处理”，却不能从服务器恢复结果；应提示手动输入，或由用户明确发起一次可能再次消耗额度的新提取，不能后台自动重算。

建议幂等终态元数据保留 35 天；新 key 包含创建时间和 UUID，首次接纳验证其不超过 24 小时、未来偏差不超过 5 分钟。既有 key 先按账本判断；删除后过旧 key 也不得重新接纳。日期不决定额度，只用于防止过期 key 被重新当成新请求；伪造新 key 仍消耗正常额度。系统时钟错误需明确报错，不改身份或偷偷更换 key。

推荐 fallback：仅在已收到的可恢复终态（例如模型不可用/部分 5xx，或当前端点既有允许的不可用输出）且有预留和足够总时间时执行。未知网络结果、超时和 429 不 fallback。Receipt 与 Fitness/Batch 当前重试条件不完全相同，审批后逐个保留可用输出与手动审阅契约，不改变模型/prompt 选择。

## 5. 时间预算与 SDK 兼容性

建议 Receipt 从进入 handler 起总 deadline 45 秒：认证/解析/预算阶段最多 8 秒，模型阶段合计最多 30 秒（主调用最多 15 秒，fallback 最多剩余 15 秒），预留 7 秒用于结算/响应。慢的前置阶段会压缩模型可用时间；开始 fallback 前必须重新计算剩余时间，不能重置总计时器。

复用相同总 deadline 保护另外两端点，并保留 Fitness 现有单次 12 秒和 Batch 15 秒上限。所有三端点显式 `retryOptions.attempts=1`，结合总 AbortSignal 和每次 `timeout=min(单次上限, 剩余时间)`；不能只 Promise.race 后让未结束的 provider 继续触发 fallback。Firestore 调用超时后可能仍提交，须按持久状态保守结算，不能认为 race 输了即未写入。

已经只读核对项目锁定的 `@google/genai 2.23.0` 类型和实现：attempts 包含首次调用，1 表示不重试；timeout 和 abortSignal 可用，不需要升级依赖。实现后用 mock fetch 验证 SDK 实际请求次数和取消信号，不能只 mock 掉 SDK 后宣布无重试。[官方 retryOptions](https://googleapis.github.io/js-genai/release_docs/interfaces/types.HttpRetryOptions.html)

Netlify 当前文档列同步 Function 上限为 60 秒，但站点实际部署设置未核实；45 秒建议以实际限制至少为 45 秒为前提。若实际更低，需调整本地预算并重新审批，不擅自改云端超时。[Netlify 配置文档](https://docs.netlify.com/build/functions/configuration/)

## 6. 云端配置、访问保护和新增成本

建议仅新增两个 Functions 服务端变量：`IMAGE_AI_ENABLED`（缺失/非 true 则关闭）与 `IMAGE_AI_SCOPE`（仅 production/staging，未知即关闭）。UID allowlist、额度和全局/环境紧急开关保存在 server-only policy，所有实例读取同一事实；不使用 VITE_*，不把 Host/Origin/客户端环境字段当作可信隔离依据。环境标记还应和可信构建上下文匹配，Preview/本地真实付费调用默认拒绝。

Firestore 当前 catch-all 默认拒绝覆盖新顶层集合，推荐**不修改 Rules**，只新增客户端/各 UID 对配额路径读写都被拒的 Emulator 测试。Admin SDK 绕过 Rules，必须核实已有服务账号是否具有所需 Firestore IAM；“仅用于 Auth 验证”不证明有数据库权限，也不能假装 Rules 能限制 Admin 只访问某集合。[服务器 SDK 与 IAM](https://firebase.google.com/docs/firestore/security/rules-conditions)

若需扩大 IAM，必须单独审批；不默认授予广泛数据库权限，不新建账号/凭据。本轮只在 Emulator 模拟控制文档，不在共享 Firebase 创建任何 policy/计数或修改变量。

应急停用：服务器 policy 的总开关/单环境开关为主要实时检查点，在新预留和每次调用前读取，失败拒绝；环境变量为第二道关闭门。无法追回已经发出的调用，也不承诺改环境变量能立即影响全部旧/温热实例。关闭动作本身是云配置写入，需要单独授权。

候选 schema 的无重试粗估：一次主调用成功约 17 次文档读、15 次写；带一次 fallback 约 23 次读、20 次写（接纳、attempt-start、结算事务）。是设计估算，非实测/美元报价；冲突重试、拒绝/重复请求会增加读，Auth 验证/Netlify 也有成本。实际费用取决于地区/计费方案；模型配额不能限制大量拒绝请求造成的基础设施账单。[Firestore 计费](https://firebase.google.com/docs/firestore/pricing)

计数文档建议按日保留 35 天、按月 90 天；幂等终态 35 天；pending/unknown/quarantined 不因保留期限自动删除。过期日/月计数先确认无未结算引用。TTL 删除有延迟且计费；配置 TTL/索引豁免或任何清理任务须另行批准。本轮不创建定时器/清理脚本，不扫描或删除历史数据。

## 7. staging / Production 共用 Firebase 的边界

维持同一个 Firebase 项目/Web App 的预期，不拆分 Auth/业务数据。三个图片接口使用共同全站外层预算，再分 server-controlled scope 子额度；staging 上限不是另一个可用来加总绕过总预算的池。policy 可分别关闭环境，UID 总额度跨环境共计。

本轮只在 demo Emulator、合成 UID、mock provider 下验证；不创建真实额度记录、不付费。若未来要在真实 staging 打开开关，需要分别批准控制文档/IAM/Netlify 配置与发布；本次设计批准不能推定为云端启用批准。旧 Production 尚未部署 guard 时仍不受此预算保护；同一 key 的 Cosmos、其他项目及旧部署不包含在额度保证内。

Google/Guest 登录、绑定与退出机制不改；若批准 A，只改变三个图片能力的服务端资格。未授权显示可理解的不可用状态并保留手动输入；配额满/并发满显示 retry-after，客户端不自动付费重试。Cosmos/Weather 不接入本轮 guard，手动账目/运动和财务保存不依赖预算服务。PWA 仅随正常版本更新取得客户端协议，不新增识别结果/预算/凭据缓存。

旧 PWA 若缺少新幂等键，应明确拒绝图片请求并提示正常更新，不能以兼容为理由绕过 guard；手动输入仍可用，不强刷或改 Genesis/认证流程。

## 8. 批准后的验收计划（本轮未执行）

- Token 缺失/无效/撤销、Guest 与非 allowlist 均在 provider 前拒绝；正常 allowlist 成功。
- UID/日/月/全站/环境子额度；只剩 1 次余额的主调用；三接口、多 UID、多实例、冷启动均不能绕过。
- Emulator 上真实并发事务及冲突重试；不同 adapter 对同一集合读写；模型严格在事务外。
- 重复 key、不同图片冲突、不同 UID 隔离；双击/断网重试/跨午夜/过期 key/旧客户端不自动重算；所有失败不隐式生成新 key。
- SDK mock fetch 验证主/fallback 最多各一次；429/未知网络/超时不 fallback；供应商失败照计，明确未用预留安全回收。
- 存储不可用、commit 结果不确定、晚提交、结算失败、进程中断、旧 worker/fencing、unknown quarantine，均不能无预算调用。
- policy 总/环境开关和缺失配置 fail-closed；客户端所有配额路径读写拒绝，无新增 UID 泄漏。
- Receipt 单次与端到端 deadline、AbortSignal、fallback 剩余时间；不会以 UI abort 作为已取消计费证明。
- 原手动账目/运动、Google/Guest、Cosmos、PWA 回归；完整 Vitest、TypeScript、Lint、Build、Functions 打包、Firestore Emulator 回归。

若 SDK/模型响应契约或真实部署 timeout 使建议值不可行，回到设计确认，不通过跳过测试或改变云配置绕过。没有添加新依赖的计划。

## 9. 后续拟修改范围（均未开始）

可能新增 server-only 身份授权、budget store/transaction 和 guarded provider 模块；改动 receiptOcrHandler、三个 runtime/provider、receiptExtraction、三个客户端服务及对应 Capture/Batch 错误/幂等处理；新增针对性测试并更新 README/.env.example 的变量说明。Rules 保持不变，只增加其拒绝新集合的测试。具体文件以实施 diff 为准，不夹带 Phase 01 其他问题的修复。

## 10. Worktree 任务登记与 Disk Cleanup Status

- 任务归属：当前对话的 Phase 02A；没有外部会话移交，不接管其他 Worktree。
- 用途/阶段：隔离后续安全开发；目前仅设计待批准。
- 基线/HEAD：`9dbe42ff5c4abdb2943465cb69d9ca37c3c34878`；分支/路径见第 1 节；创建日期 2026-12-09，具体 UTC 和尺寸见独立 worktree-record.json。
- 依赖：共享 Git object database 是正常 Worktree 机制；未安装或链接 node_modules，未复制 .env；无本任务运行服务/端口。
- 规范：staging 有 AGENTS.md，但没有 docs/worktree-lifecycle.md；采用已批准的 D:\EdenOS\docs\worktree-lifecycle.md，本轮不复制/修补无关规范。
- 证据/导出：`D:\Codex\EdenOS-Security\20261209-phase02a\`。这是独立报告的 D:\Codex 既定交付位置；未改变其他任务的证据目录。
- 占用：只测量本 Worktree 和本任务报告目录，详见记录；不含共享 Git objects，也不是磁盘分配空间。
- 保留：等待所有者选择与后续同任务开发；下次复审在收到设计决定/恢复工作时。阶段变更复用本目录。
- 清理：无候选、无删除；历史 Worktree 未审计或处理。没有测试缓存或构建产物需要清理。

## 11. 首个审批检查点

请所有者决定：

1. 权限：采用 A（Google + UID allowlist，Guest 不用收费图片 AI），还是 B（仅明确 allowlist 的 Guest 也允许）？具体 UID 可在将来配置审批时提供，不必在报告中公开。
2. 是否接受表中额度（UID 20/日、共享全站 100/日及 1,000/月，staging 子额 10/日与 4/UID/日，并发 UID 1/全站 2/staging 1），或提供替代值？
3. 是否批准 Firestore server-only policy/原子预算方案、35/90 天元数据保留，以及不存识别结果导致“丢失结果需手动或明确新请求”的取舍？云端初始化/IAM/TTL仍单独审批。
4. 是否接受严格 unknown quarantine（不自动放开可能仍在供应商执行的槽位）和 45 秒总/15 秒单次 Receipt 提案？

这些是用户权限、实际配额、数据保留与云端架构的关键策略，依据用户第 4 节必须先获批准。此处停止，不据沉默实施。设计批准后仅开展已批准的本地代码与隔离验证，云配置、真实调用、staging 合并和 Production 操作仍未获授权。
