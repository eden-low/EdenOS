# 图片 AI 费用保护：配置、隔离验证和异常恢复

本文件只描述 receipt-ocr、fitness-screenshot、batch-transactions-screenshot。不是生产启用许可；不覆盖 Cosmos、其他项目或尚未采用 guard 的旧部署，也不保证供应商账单金额上限。

启用前还须阅读[PR审查及部署前约束](security-phase02a-preflight.md)：真实供应商终态证据的局限、旧PWA通用错误、CI覆盖、最新只读部署状态及旧版本回滚风险均列于该文。

## 机制

- Firebase Admin `verifyIdToken(token, true)` 验证 UID、撤销/禁用状态；必须有 Google provider 与 Google identity，再由 server-only policy 中该环境的 UID allowlist 授权。不按 email、客户端 UID 或 isAnonymous 判断。
- `IMAGE_AI_ENABLED=true`、`IMAGE_AI_SCOPE` 必须匹配构建时可信 Netlify 环境。production 仅 main 的 production build，staging 仅 staging 的 branch-deploy；Preview、未知或普通本地 build 都关闭。构建脚本仅写入非秘密的 scope，不把 policy 或 allowlist 交给前端。
- `_imageAiGuard` 同一顶层集合中的日/月/UID 计数和独立并发文档，在 Firestore 原子事务中检查并预留；默认 20/UID/日、100/全站/日、1000/月，staging 10/日与4/UID/日包含在总额内。并发 UID 1、全站 2、staging 1。以服务端 Firestore readTime 和 `Asia/Kuching` 计算自然日/月。
- 请求接纳时最多预留 2 个模型尝试，余额只有 1 时只允许主调用。每次发出前重新检查开关/授权/deadline并原子登记 1 次；模型始终在事务外。已登记尝试不自动退款。成功后仅归还确定未用的预留。
- 若在预留后跨过Kuching自然日或月末，旧预留不再发起新模型尝试，正常归还未用额度；已开始的尝试仍归开始所在日/月。午夜时段可能需要手动输入或明确新选图，不能借前一日余额扩大新一天额度。
- SDK 显式 `attempts=1`；主模型和 fallback 分别计数。429、408/504、未知网络和超时不 fallback。可确认的可恢复错误或 Fitness/Batch 既有不可用输出最多再试一次。
- handler 总时限 45 秒（含认证/解析/预算/模型/结算），前置阶段最多8秒、模型阶段总计最多30秒、主/fallback最多15秒，Fitness保留单次12秒。浏览器50秒时限覆盖Token获取、上传和读取响应；取消不会生成新请求或证明供应商停止。
- `Idempotency-Key` 是毫秒创建时间 + UUIDv4；服务端绑定 UID、固定操作、图片/MIME摘要。一次选图的重试复用 key，换账户/操作不共享。旧客户端缺 key 明确拒绝；PWA正常更新，不强刷。
- 幂等元数据不存图片、OCR文本/结果或Token；终态重复请求不重新计算。响应丢失只能手动输入，或明确重新选图创建新请求并可能再次消耗额度。
- 第一次接纳只允许过去24小时至未来5分钟的 key；既有账本优先处理重复。记录删除后，过旧 key 仍被拒绝，不能重放成新请求。

## 本地配置模板（不能直接初始化共享 Firebase）

两个新增变量仅属于 Netlify Functions 服务端：

```dotenv
IMAGE_AI_ENABLED=false
IMAGE_AI_SCOPE=
```

scope 的允许值为 production/staging，必须和构建 scope 一致。保持现有 Gemini/Firebase 凭据名称和模型配置；没有新增凭据或切换共享 Firebase 的要求。`IMAGE_AI_ENABLED` 缺失或非 true 即关闭。

`_imageAiGuard/policy` 的候选初始数据如下。只在 demo Emulator 建夹具；真实创建/编辑需单独批准并填入批准的UID。不要把真实UID写入Git、日志、前端或本模板。

```json
{
  "version": 1,
  "enabled": false,
  "scopes": {
    "production": { "enabled": false, "allowedUids": [] },
    "staging": { "enabled": false, "allowedUids": [] }
  },
  "limits": {
    "uidDaily": 20,
    "globalDaily": 100,
    "globalMonthly": 1000,
    "stagingDaily": 10,
    "stagingUidDaily": 4,
    "uidConcurrent": 1,
    "globalConcurrent": 2,
    "stagingConcurrent": 1
  }
}
```

policy 缺失/不合法或存储不可达均 fail-closed；不自动新建 policy。额度为正整数，并发最多20用于约束单文档状态大小；停用应设置enabled=false，不靠破坏policy格式。调低策略在下一次尝试前检查，已有调用无法追回。

Firestore 客户端 Rules 的现有 catch-all 拒绝新集合；Emulator 验证 Google/Guest/未登录等客户端均不能读、列举、写、删这些路径。Rules 没有修改。Admin SDK 绕过 Rules，必须在启用前核实服务账号实际 IAM；不能假装某条 Rules 能将 Admin 权限限制到一个集合，也不得为使测试通过擅自增加 IAM。

## 异常并发槽的恢复

槽位包含 requestId、随机 owner fencing token、UID摘要、scope、until、inFlight、quarantined。`until` 有界，但**到期不是供应商已停止的证明**。正常响应后会释放；没有收到确定终态的请求仍占位，不因冷启动、午夜或新部署而归零。

1. 通过脱敏日志的 correlation/operation/code 发现异常，并取得该次恢复的所有者明确授权。日志不包含UID、Token、图片、policy或供应商原始错误。私有账本由获权操作员核对，不交给浏览器读取。
2. 在明确的配置写入授权下暂停图片AI policy总开关。它会阻止新预留和后续尝试，但不能取消已经发出的调用。不要轮换共享Gemini key以绕过额度或影响Cosmos。
3. 核对请求账本、槽位的 requestId/owner/UID摘要/scope，以及原日/月计数。等待until过去，确认没有遗留执行者。已开始的调用必须通过供应商/执行日志等取得确实结束的证据；仅HTTP超时、租约到期、Function结束或没有响应均不足够。若无法确认，保持隔离并升级人工调查；手动记账/运动仍可用，不锁定整个账户。
4. 恢复函数是 `createImageAiBudget(store).recover(handle, incident, providerConfirmedStopped)`，位于服务器模块；没有HTTP路由、后台定时器或一键生产CLI。操作员在另行获准的受控运维入口构造store/handle，incident对应审批/调查编号，不填写私人数据。函数要求policy暂停、精确所有权、槽位到期；若inFlight仍为true，还必须显式确认供应商停止。真实调用本函数也是云数据写入，**本次没有授权或执行**。
5. 恢复事务仅释放属于原owner的槽位及确定未用的预留，不退已登记尝试；写入recovered终态与独立recovery审计文档。旧worker无法再开始/结算该请求或释放新owner。Emulator已验证这些判断和计数不退款。
6. 复核恢复后的日/月/UID计数、槽位和审计，再另行授权恢复开关。恢复失败不要手工删leases/改spent为0。若没有结束证据，不能承诺自动恢复AI可用性，更不能盲目释放仍可能运行的请求。

进程在start事务提交后、真正发请求前消失，可能保守占用一次额度。分布式系统没有供应商的exactly-once收费承诺，不能把没有结果解释成没有费用。

45秒是handler返回响应的应用层截止时间，不是远端操作取消保证。Firestore事务或provider在本地超时后仍可能晚提交/结束；代码不会在迟到的start确认后再发送模型请求，也不据此退款。预留确认丢失时，日志correlation仍可对应私有账本；已提交但无handle的孤立预留也须按上述暂停、到期、精确所有权流程恢复。

## 保留期限与额外费用

终态幂等元数据保留35天；日/UID计数35天、月计数90天。`retainUntilMs` 是服务器元数据而非已启用的Firestore TTL timestamp。active/unknown账本不写该清理时间；recovered状态从恢复时间再保留35天。没有开启TTL、计划清理或真实删除。

未来维护必须先核对未结算/隔离请求对旧计数的引用，恢复审计也不能随意删除。Firestore TTL有延迟、删除计费且不能用作锁；需要单独设计/批准Timestamp、索引与策略迁移，不能直接对本集合开一个TTL就认为安全。[官方TTL](https://firebase.google.com/docs/firestore/ttl)

Emulator单主调用的观测为4个事务回调、19次文档读、17次set调用；额外一次fallback多一次start及completed阶段，正常无重试约27读/24写。重复终态只读policy+request两文档，非法key不读账本，未授权UID只读policy，不读计数。已验证Google身份前不访问预算。

这些是SDK操作观测，不是账单；冲突重试、重复/拒绝流量会增加读，写入尝试未必提交；Netlify/Auth也有独立成本。大量拒绝请求的费用不能由模型次数配额彻底限制。[官方Firestore计费](https://firebase.google.com/docs/firestore/pricing)

若月内1000次模型尝试全部为单模型成功请求，正常无冲突路径约19,000读/17,000写；若为500个主模型加fallback的请求，约13,500读/12,000写。两者均不含拒绝、恢复、事务冲突、存储、索引及未来清理成本，不能当作费用上限。实际币种金额需按共享项目所在区域、版本、免费额度及计费状态另外核实，本次不启用计费。

## 隔离验收与后续发布顺序

只运行本地127.0.0.1 demo Emulator与mock provider。`npm run test:image-ai-emulator`入口拒绝非本地Firestore Emulator host，固定demo-edenos-rules项目；不从真实项目复制用户/图片/业务数据。另运行现有`test:rules`、完整Vitest、TypeScript、Lint、Build与Netlify官方本地打包。

`node scripts/testImageAiBrowser.mjs [D:/Codex/EdenOS-Security/指定证据目录]` 使用既有Chrome和Vite，创建独立合成Profile并在结束时关闭自身进程。测试用Firebase模块被内存身份替代，三个接口只返回本地mock错误；390/1440像素宽度验证友好提示、同图重试key和手动退出。它不验证真实Google登录、iPhone Safari或已安装PWA。

之后仍需独立审查/批准：

1. 复核当前GitHub候选、PR、CI与新代码；每次staging合并单独授权。
2. 只读核实两个环境的Web配置、Admin所属项目、Firestore IAM、线上Rules与真实Function执行窗口；现阶段这些云端事实未核实。Netlify文档列同步上限60秒，但不能当作已验证的站点设置。[官方Functions配置](https://docs.netlify.com/build/functions/configuration/)
3. 获准后以默认关闭状态进入staging；policy创建、IAM、两个服务端变量与开关分别授权。staging子额度仍消耗共享外层预算；不得拆Firebase或改业务数据。
4. 本轮没有真实付费验收授权。真实调用、真实预算文档写入和所有者账号操作，必须先获得另行明确授权；不能因staging存在就当作沙盒。
5. Production是后续独立批准；旧Production没有guard时，共享预算尚未覆盖它的三个接口。未把Cosmos纳入本阶段额度，也不能据此声称所有Gemini消费都受控。
