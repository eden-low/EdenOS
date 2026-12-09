# Phase 02A：PR 审查及部署前约束

历史审查快照：2026-12-10所有者已批准方案B，严格永久隔离建议已被替代。当前实现、policy v2和验收步骤以[运维说明](security-image-ai-operations.md)为准；下文保留2026-12-09的审查背景，不应作为当前恢复策略。

2026-12-09。仅覆盖三个图片AI接口，实施基线为 `9dbe42ff5c4abdb2943465cb69d9ca37c3c34878`。本文件不是合并、部署、云配置或真实调用授权。

## 代码审查

三个Netlify入口都固定操作类型并进入统一handler；可信Google身份、私有UID名单、scope/policy、原子预算和并发检查通过后，执行器才在Firestore事务之外调用provider。每次主/fallback独立登记费用；预算失败不放行，未知结果不自动重试或退款。Firestore事务最多3次；模型SDK的attempts=1包括首次传输，不是“再重试一次”。

核对锁定的 `@google/genai 2.23.0` 实现及mock fetch：三个provider均显式设置timeout/abort/retryOptions，未提供callable tools，走单次generateContent分支。最新版在线SDK文档包含automaticContinuation，不适用于此次锁定实现；将来升级SDK仍须重新核对自动续传、工具循环和实际HTTP次数，不能仅保留同名retry参数。

## A. 未知并发槽的实际恢复限制

官方SDK说明AbortSignal只取消客户端等待，不取消服务端处理，仍可能产生费用。[官方说明](https://googleapis.github.io/js-genai/release_docs/interfaces/types.GenerateContentConfig.html#abortsignal)

当前使用同步generateContent。其公开接口没有为这类调用提供可在丢失响应后查询的持久operation/status/cancel句柄；responseId在收到响应后才可取得，不能证明一个完全未知请求已结束。这是依据公开接口及本地调用路径得出的限制，不是已经完成供应商后台验证。[接口参考](https://ai.google.dev/api/generate-content)

因此两个全站槽均隔离时，本实现会持续拒绝新的图片AI；租约到期、Function结束或观察不到流量都不能替代供应商终态证据。恢复函数的布尔确认是获权操作员的证据声明，不会自动替操作员取得证据。Emulator证明恢复判断正确，不能证明真实Gemini一定可提供恢复所需资料。

**收费开关启用前需所有者选择：**

1. 保持关闭，完成默认关闭的staging与手动/PWA验收，待供应商可核实的结束证据/支持流程建立后再另行批准开启（建议）。
2. 明确接受严格隔离可能导致长期停用的可用性代价，在该约束下批准有限试运行；无结束证据仍不解除槽位，不能将风险接受当作停止证明。
3. 另立经批准的设计评估，研究具有可关联持久任务与可核实终态的供应商接口/执行架构。不得在本PR擅自迁移，也不能假设持久队列可消除首次提交确认丢失问题。

本PR不自动释放、不退款、不盲目重试，不降低恢复条件。上述选择不影响代码作为Draft接受审查，但**阻止未经决定就开启收费AI**。

## B. 成本、竞争及保留

无冲突正常路径实测：单主调用19文档读/17次set、主加fallback27读/24次set。重复账本请求2读；未授权Google UID 1读；UID已耗尽3读；全站耗尽通常5读；并发已满通常6读。非法key在预算层不读Firestore。

这些都在Firebase Token校验之后。撤销检查可能额外请求Auth账户信息，Functions及网络亦有成本。同一已耗尽UID不断建立新请求仍会重复认证和3次预算读；没有实现边缘限流或一个覆盖全部基础设施费用的硬上限。新增有限合成测试明确验证3次拒绝产生9读、0写，未做线上压力测试。

后续可另行评估受保护的边缘请求频率限制、体积/连接限制、告警、合适的App Check及安全的拒绝缓存。它们是外层减负措施，不能取代原子持久预算，不能仅靠IP/CORS/localStorage或实例内Map作收费授权。本阶段仅记录风险，不开发这些能力。

全站日/月/leases为集中竞争点，3次事务重试可能保守拒绝合法请求并增加读取；不承诺高吞吐。正常路径读写不是账单上限，未提交的写入尝试也不能直接当作实际计费写入。

`retainUntilMs`只是元数据，终态35天**不会自动删除**；本次无TTL、计费或清理变更。日/UID35天、月90天也未生效为自动删除。active/unknown不应删除；未来清理必须暂停或协调写入、检查账本/槽/计数引用、核对候选并保留恢复审计，另获操作授权。不能在已批准35天设计的基础上推定已批准TTL或真实删除。

## C. 旧PWA和既有行为

新后端不带Idempotency-Key时返回400/request-key，且在初始化预算/调用provider前拒绝；三个操作均有针对性测试。新版前端识别request-key并显示更新/手动说明。

**真正旧客户端不认识这个新增错误码。**基线版本三个service会将其映射为provider错误；因此旧UI通常显示“暂时不可用”，不会仅因服务端返回该码就突然获得新版更新文案。旧版已有的全局PWA更新提示仍是更新入口，必须等待Service Worker发现更新；没有更新可用时不能承诺提示立即出现。

`testImageAiBrowser.mjs <证据目录> --legacy` 从上述Git基线读取真实旧service和Capture组件，使用合成身份/图片，验证缺key、通用错误、手动出口及已有更新提示；更新动作须用户点击，不自动刷新。普通模式另外验证新文案与同图重试复用key。两种模式都不初始化真实Auth，不证明真实iPhone/PWA已验收。

Google会话恢复、Guest登录/绑定/冲突保护、Genesis八秒/Skip/Replay、深层链接和手动业务实现未改。相关既有Vitest及合成回归继续运行；真机Google/Guest、Safari、已安装PWA及深层链接验收仍在staging进行，不访问所有者真实账户。未刷新的匿名绑定Token可能仍被收费接口拒绝，应走正常Google重新认证流程，不自动退出Guest或迁移UID。

## D. 云端只读预检和发布边界

本轮通过既有本地Netlify登录做GET，只保存脱敏元数据；没有修改云端配置：

- Production：Ready，Deploy ID `6b0598dd6d65f8bf82a296ea`，SHA `0c12b724d388e3a1316d4bc5bb050fa7514ba955`。
- staging最新尝试：error，Deploy ID `6b0d7c0139f3475526b89a3c`，SHA `9dbe42ff5c4abdb2943465cb69d9ca37c3c34878`。
- staging仍提供的较早Ready版本：Deploy ID `6b05921ba43f7c910f414cae`，SHA `51c7f929af560698fe66b9f68f00c40451855d75`，公开staging-build.json与之吻合。不能说当前staging Git HEAD已经Ready。
- 实际Function执行窗口未核实：site API的functions_timeout为null，没有实测超时或据此擅自更改平台设置。官方通用60秒限制不能替代本站执行窗口证明。
- Firebase权威变量和Admin凭据标记is_secret，API只返回脱敏值；相同占位值不能证明相同项目/密钥。**Firebase一致性及Admin项目一致性未核实**，没有把不可解析的脱敏凭据误判成线上配置损坏。
- 线上Rules、IAM、备份、TTL/计费状态未核实；没有使用真实用户/业务读写去探测权限。本地Rules catch-all已拒绝私有预算路径，真实发布状态需另核对。
- IMAGE_AI_ENABLED/IMAGE_AI_SCOPE尚需单独批准配置；本次未创建任何真实policy/预算/UID名单。

启用方案：先核实共享项目、Admin目标及权限、线上Rules和真实执行窗口；保持总开关和两个scope关闭，按批准模板初始化私有policy（名单初始空）；由所有者安全提供并确认各scope的Google UID，通过已获权运维入口配置，禁止写入Git/前端/聊天日志。核对已批准数值，再单独批准staging变量/scope与policy启用。Production仍须后续独立授权，旧Production及Cosmos不在本预算保证内。

应急停用以保留guard版本并关闭policy总/scope开关为首选，失败也拒绝；环境开关是第二层且不保证全部温热实例即时刷新。不能追回已开始的请求。**回滚到上述旧Ready版本会恢复未受保护的图片AI代码，旧代码也不会遵守新开关**；若将来必须回滚，须先经批准阻断这三个收费路由或选择已验证guard版本，不能把旧Deploy当作安全费用回滚方案。本次不执行任何关闭、回滚或路由变更。

## CI覆盖和无部署PR

现有Capture and finance checks在面向staging的pull_request运行：npm ci、完整Vitest（含新增*.test.ts）、TypeScript、Lint、Build。没有云端secret注入，没有部署/真实付费调用。它**不运行**独立Emulator脚本、Chrome脚本或Functions打包，相关结果是本地证据，不冒称远端CI覆盖。

Anime sync只由既有schedule、手动dispatch或指定tags触发；不推送那些tags，不手动触发。Rules部署仅main的指定变更或手动触发；本次安全分支和PR不触发它。未修改workflow。

提交信息和Draft PR标题均保留 `[skip netlify]`，依官方支持机制避免本轮自动Branch/Deploy Preview，仍允许GitHub Actions检查；不修改站点设置。[官方跳过部署说明](https://docs.netlify.com/deploy/manage-deploys/manage-deploys-overview/#skip-a-deploy)

PR合并staging、移除跳过标记以触发发布、真实开关/policy/IAM/Rules/TTL/恢复、真实付费验收和Production各需相应独立批准。此轮到PR审查停止。
