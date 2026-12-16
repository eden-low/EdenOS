# 图片 AI 费用保护、执行租约及 staging 验收

2026-12-17，Phase 02A policy v3 本地候选。三个现有 OCR（Receipt、Fitness、Batch Transaction）保留识别及原有审阅流程。默认关闭用于待配置或应急停用，最终验收须完成三项正向识别。本文件不授予线上配置、合并、部署、真实调用或数据写入权限。

## 授权、预算及环境

- Firebase Admin verifyIdToken(token,true)取得可信UID，检查Google provider/identity及私有policy中该scope的UID allowlist。Guest保留登录、绑定和手动功能；Cosmos授权不变。
- 三接口共享UID 20次模型尝试/自然日、全站100/日及1000/月；staging 10/日、4/UID/日包含在外层预算。Asia/Kuching窗口由Firestore readTime计算；跨午夜不能从旧预留开始新模型尝试。
- 有效执行租约并发UID 1、全站2、staging 1，跨实例事务控制。它不保证供应商实际在途任务始终不超过2。
- IMAGE_AI_ENABLED与IMAGE_AI_SCOPE只供服务端读取，并匹配可信构建scope；优先Functions-only，套餐不支持时须另获这两个变量的branch-specific staging / All scopes例外批准。不得使用共享值、其他context值或VITE_前缀。production仅main/production；staging仅staging/branch-deploy。Preview/普通本地build关闭。不读取客户端Origin或参数作为环境依据。
- policy缺失/无效、身份或权限失败、预算/事务/退役不确定均fail-closed。没有自动开放或内存Map预算替代。
- 请求最多预留2次。每次先原子将1次reserved转spent，再在事务外调用provider。已登记尝试不退款；主与fallback分别计数，SDK attempts=1。
- handler以45秒为最高上限，普通OCR入场在解析body前读取原生Lambda剩余时间；没有可靠context或时间过低时fail-closed。浏览器原50秒含Token、上传及响应不变。远端取消或账单上限不由这些本地计时保证。

## 动态请求时限与发送许可

- 使用单调时钟固定入场上限，后续原生样本只能收紧，不能延长；不接受客户端时间。响应时限=min(45000, 入场剩余时间−5000)；模型截止比响应早4000ms，用于结算。前置截止=min(8000, 模型截止−15000−2000)，至少须有1000ms前置空间。
- 30秒入场：前置最多4秒，模型与计费确认窗口随后最多17秒，结算4秒，平台返回余量5秒。相比6/15/4/5参考值，额外给start/completed确认保留2秒，因此把前置缩短2秒。60秒入场：前置最多8秒，模型截止41秒，响应截止45秒；无需用满平台时间。
- 每次start前检查完整单次模型时限（Receipt/Batch 15秒，Fitness 12秒）+2秒计费确认空间；start事务必须在完整模型时限+1秒完成确认余量之前返回。start确认后重新检查原生时间，再进入provider。fallback同样检查，不能靠缩短模型时限挤入；快且明确的404仍可fallback，超时、429及未知状态仍不能fallback。
- 扣账事务确认后返回一次性发送许可，绑定 requestId、owner 和尝试序号。许可只持续至模型截止、应用租约到期或预算日结束三者中最早的时点。调用方从发起事务时开始计时，包含重试及提交确认耗时。已发出的请求可以跨自然日结算，下一次发送须按新窗口接纳。
- 锁定的 Gemini SDK 通过 `httpOptions.fetch` 在实际调用本地传输前消费许可，同时检查剩余时间和取消状态。SDK 保留一次尝试设置，传输层拒绝重定向。同一许可的后续回调直接拒绝。提交确认丢失或迟到时不发送，已计入的尝试不退。晚到完成须匹配当前尝试序号，过期 worker 不能释放租约或返回成功结果。
- 原生剩余时间用来控制当前请求。v3 的 90 秒是 Firestore 应用占位时限，冷却 5 分钟后可以在同一事务中退役并接纳合规新请求。最后一次本地检查与网络提交存在不可原子化的间隔，本地取消也无法确认远端结束。关闭策略阻止新扣账许可，已发出的请求仍可能继续。
- 隔离验证：`npx --no-install vitest run server/imageAiTiming.test.ts server/imageAiOcrFlow.test.ts server/imageAiFunction.test.ts`；真实SDK传输被mock，未调用付费API。

## 现有 IAM 与部署门禁

继续使用 Admin SDK 14.4.0 的 `verifyIdToken(token, true)`。现有 `edenosImageAiAuthRead` 自定义角色只含 `firebaseauth.users.get`，只绑定既有运行主体。该权限覆盖共享项目的用户读取，实际运行主体的撤销检查仍须获批后验证。继续复用已批准的 staging 分支环境变量配置，诊断保持关闭。 [Firebase IAM 权限定义](https://firebase.google.com/docs/projects/iam/permissions/)

## Policy v3

v3 模板的总开关与两个 scope 均默认关闭，名单为空。旧 v2 策略即使 `execution.verified=true` 也会被 v3 代码拒绝。没有自动迁移，v3 不接受旧 `execution` 字段。v2 部署也会拒绝 v3 文档。旧租约和账本沿用各自已存期限，退役时不按 v3 的 90 秒重算。

候选模板（无真实UID）：

```json
{
  "version": 3,
  "enabled": false,
  "applicationLease": { "durationMs": 90000, "cooldownMs": 300000 },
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

## 应用租约到期、冷却与原子退役

接纳时保存：
- 新租约的 `leaseUntil` 为 Firestore 接纳时间加 90 秒。
- 冷却从 `leaseUntil` 起算 5 分钟。最快在接纳后第 390 秒，由下一笔合规新请求触发退役。明确完成的正常请求照常立即结算释放。

下一次**用户明确发起的新OCR请求**才触发懒退役，整个新接纳事务内同时：
1. 校验新身份、scope、名单、policy及幂等键。
2. 读取过期slot、原账本和需要的旧日/月/UID计数；核对requestId、owner、UID摘要、scope、leaseUntil一致。
3. 对已到期且完成冷却的旧 slot，只归还原账本 reserved，started 和 spent 不减。
4. 有已开始未知尝试的账本仍保持unknown/inFlight=true，不添加“供应商已结束”声明，也不写终态清理时间。未开始或已确认不在途的旧请求写failed，不能重新开始。
5. 保存leaseRetiredAt和独立retirement审计，只移除匹配的旧执行租约；再按最新额度/并发接纳新请求。旧窗口和当前窗口重合时复用计数对象，避免相互覆盖。
6. 所有读取先于写入；任何校验/存储/提交确认失败都不发送provider。额度或并发不满足则整个事务不提交。

多实例竞争由Firestore事务解决；审计键绑定旧requestId+owner，一次退役只有一份审计。旧worker的start/completed/finish不能修改替代请求或释放新owner。已进入start但提交确认丢失也照计；新预留确认丢失不发provider，留下的孤立预留以后仍按同一规则处理。

没有后台重发、自动恢复原请求或供应商结束假设。租约退役只是我方执行占位生命周期转换，供应商旧任务可能仍处理；新尝试继续消耗原有额度。任何时候预算不可用都拒绝。

受控 recover 保留作人工操作。总 policy 须暂停，精确匹配 owner，租约须到期并完成冷却，任何可能在途的请求均须有可靠供应商终态证据。真实操作仍需单次云端写入批准。恢复模块没有 HTTP 管理路由。

## 错误分类、幂等及用户体验

- 所有5xx（包括500/502/503/504及未知网关状态）、408、超时、未知网络/传输结果均作为provider-unknown或ai-timeout；spent不退款，不能触发fallback。
- 只有可识别的标准Google非超时4xx JSON拒绝才按终态处理；裸状态码或网关HTML不视为证明，只有明确NOT_FOUND模型404可进入一次另计费fallback。Fitness/Batch保留既有“已收到但不可用的模型输出”fallback。429不重试。
- 同UID/操作/Idempotency-Key绑定内容摘要，一次图片重试复用key。原unknown/failed/done请求不再进入provider；不同key的新请求也必须经过全部检查。
- key首次接纳过去24小时至未来5分钟；旧账本优先识别重放。过期记录删除后旧key仍因时间无效拒绝。不在localStorage保存图片、结果、Token或policy。
- 返回未知或冷却错误时说明旧尝试不会重发，可等待租约及五分钟冷却后明确新选图，或手动输入。没有新增复杂UI或改变Capture/审阅步骤。
- 真正旧PWA不认识request-key，可能只显示旧通用错误；通过原有全局更新提示正常升级，禁止强刷或放宽服务端幂等。

## 私有数据、保留与操作成本

现有线上与仓库Rules的catch-all拒绝私有_imageAiGuard集合；新增retirement路径也有客户端拒绝Emulator回归。Admin绕过Rules，不能把它当作Admin集合级IAM限制。实际Netlify运行身份及所属项目仍需独立核对。

账本/审计不存图片、OCR文字/结果、原始UID或Token。终态幂等35天、日/UID35天、月90天均仅retainUntilMs元数据；unknown及其退役审计保留供核对，没有TTL、计费、线上清理或自动删除授权。

正常无竞争路径仍为单主调用19读/17次set，主加fallback27读/24次set。退役通常每旧slot增加1个账本读、2个账本/审计写；若归还旧窗口未用预留，还需读取/更新对应计数（重合路径会复用）。冲突、拒绝、Auth、Functions、存储及以后清理另有成本；不是账单或费用上限。UID耗尽新请求仍可能产生认证及3预算读，后续外层减负不在本轮开发。

## 隔离验证与具体staging步骤

本地：固定demo-edenos-rules、127.0.0.1 Emulator，运行test:rules与test:image-ai-emulator；完整Vitest、TypeScript、Lint、Build、当前/旧客户端浏览器回归及5个Functions本地打包。Emulator通过回拨合成租约/账本模拟等待，不修改真实记录，也不把夹具回拨当作线上运维方法。

后续须分别获准：
1. 复核获批候选、CI、staging/main 和部署后才按授权发布。核对准确 SHA、Deploy ID、Ready 状态以及三个原 OCR Function。
2. 只读确认共享 Firebase、运行身份与最小权限、线上 Rules、原生动态计时和环境门禁。全程使用隔离或合成数据，线上环境切换和真实权限验收均需单独授权。
3. 保持现有 staging 变量关闭。获批初始化 policy v3 时总开关、两个 scope 关闭，名单空。已有 policy 或账本先只读核对，不清零或重新计费。
4. 由所有者安全确认 Google UID 后，经授权填写 staging 名单。UID 和凭据留在获批的私有管理流程。
5. 另获准开启staging变量与policy总/staging开关，production scope仍关闭。真实预算写入和有限付费验收必须包含在明确授权内。
6. 未登录401、Guest403、非名单Google403，确认没有provider调用；授权所有者用三张合成图片分别完成Receipt/Fitness/Batch识别并进入原有审阅界面。不得以关闭接口/只有手动输入作为通过。
7. staging每UID每日4次模型尝试：三次主调用占3次；fallback另计。额度不足则跨Kuching自然日完成，不临时加额、退款或清零。不自动确认业务写入。
8. 所有者完成桌面、iPhone Safari、已安装PWA、Google会话恢复、Guest绑定/冲突保护、Genesis、深层链接、手动入口验收；用mock验证双未知槽、冷却、旧worker隔离、存储故障和应急停用。
9. Production只有三项正向验收通过后另行批准发布并正常向授权所有者开放。旧Production与Cosmos不在本预算保证内；共享预算尚未覆盖两环境全部旧部署。
10. 应急停用保持guard版本关闭policy/环境开关，不清零预算。回滚旧Ready代码会移除保护，旧代码不认识新开关；必须另行批准阻断收费路由或选已验证guard版本后才考虑回滚。

GitHub 的 Capture 检查覆盖 Vitest、TypeScript、Lint 和 Build。Emulator、浏览器及 Functions 打包单独保存本地证据。此 v3 候选只获批本地开发和自动化测试。
