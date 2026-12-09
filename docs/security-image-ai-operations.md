# 图片 AI 费用保护、执行租约及 staging 验收

2026-12-10，Phase 02A 最终可用性加固。三个已有OCR（Receipt、Fitness、Batch Transaction）必须保留识别及原有审阅流程。长期关闭不算最终验收通过；默认关闭仅用于尚未完成配置的过渡状态或应急停用。本文件不授予线上配置、合并、部署、真实调用或数据写入权限。

## 授权、预算及环境

- Firebase Admin verifyIdToken(token,true)取得可信UID，检查Google provider/identity及私有policy中该scope的UID allowlist。Guest保留登录、绑定和手动功能；Cosmos授权不变。
- 三接口共享UID 20次模型尝试/自然日、全站100/日及1000/月；staging 10/日、4/UID/日包含在外层预算。Asia/Kuching窗口由Firestore readTime计算；跨午夜不能从旧预留开始新模型尝试。
- 有效执行租约并发UID 1、全站2、staging 1，跨实例事务控制。它不保证供应商实际在途任务始终不超过2。
- IMAGE_AI_ENABLED与IMAGE_AI_SCOPE仅Functions服务端设置，并匹配可信构建scope。production仅main/production；staging仅staging/branch-deploy。Preview/普通本地build关闭。不读取客户端Origin或参数作为环境依据。
- policy缺失/无效、身份或权限失败、预算/事务/退役不确定均fail-closed。没有自动开放或内存Map预算替代。
- 请求最多预留2次。每次先原子将1次reserved转spent，再在事务外调用provider。已登记尝试不退款；主与fallback分别计数，SDK attempts=1。
- handler总45秒，前置8秒、模型阶段最多30秒，单次最多15秒（Fitness12秒）；浏览器50秒含Token、上传及响应。远端取消或账单上限不由这些本地计时保证。

## Policy v2与执行窗口确认

本候选首次启用使用version=2；没有真实policy迁移/初始化。本地旧v1策略或缺字段明确拒绝，不能假定旧租约具有新安全起点。

候选模板（无真实UID）：

```json
{
  "version": 2,
  "enabled": false,
  "execution": { "maximumMs": 60000, "verified": false },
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

execution.maximumMs是已经核实的我方Function最大执行窗口，必须覆盖三个接口及启用scope的最大值；支持45000至120000整数毫秒。模板60000不是本站已核实事实。execution.verified=false时，即使其他开关误开也拒绝收费。

启用前由获权操作员取得本站实际执行上限证据（运行配置、平台明确确认或另获准的非付费mock诊断），记录证据及SHA，再另获批准设置maximumMs与verified=true。不能仅凭site API的null、45秒handler或通用文档就填true；平台窗口调整前先暂停policy并重新核实。旧slot自身的安全到期时间不会被后续调低策略追溯缩短。

## 方案B：安全到期、完整冷却与原子退役

接纳时保存：
- leaseUntil = Firestore可信接纳时间 + 已核实maximumMs + 30000ms安全余量。
- 可退役时点 = leaseUntil + 300000ms；五分钟从安全到期后算，不从浏览器报错/15秒provider超时算。
- 例如模拟60秒执行窗：安全到期90秒，退役至少在接纳390秒后。线上执行窗未核实，收费仍禁止启用。

下一次**用户明确发起的新OCR请求**才触发懒退役，整个新接纳事务内同时：
1. 校验新身份、scope、名单、policy及幂等键。
2. 读取过期slot、原账本和需要的旧日/月/UID计数；核对requestId、owner、UID摘要、scope、leaseUntil一致。
3. 对满足安全到期+完整冷却的旧slot，只归还原账本reserved；started/spent不减。
4. 有已开始未知尝试的账本仍保持unknown/inFlight=true，不添加“供应商已结束”声明，也不写终态清理时间。未开始或已确认不在途的旧请求写failed，不能重新开始。
5. 保存leaseRetiredAt和独立retirement审计，只移除匹配的旧执行租约；再按最新额度/并发接纳新请求。旧窗口和当前窗口重合时复用计数对象，避免相互覆盖。
6. 所有读取先于写入；任何校验/存储/提交确认失败都不发送provider。额度或并发不满足则整个事务不提交。

多实例竞争由Firestore事务解决；审计键绑定旧requestId+owner，一次退役只有一份审计。旧worker的start/completed/finish不能修改替代请求或释放新owner。已进入start但提交确认丢失也照计；新预留确认丢失不发provider，留下的孤立预留以后仍按同一规则处理。

没有后台重发、自动恢复原请求或供应商结束假设。租约退役只是我方执行占位生命周期转换，供应商旧任务可能仍处理；新尝试继续消耗原有额度。任何时候预算不可用都拒绝。

仍保留受控recover模块作为“已有可靠供应商终态证据”时的人工操作：总policy须暂停、精确owner匹配且安全租约已到期；它不是方案B的自动路径，也没有HTTP管理路由。真实调用仍需单次云端写入批准，不可捏造providerConfirmedStopped。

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
1. 复核PR36新head/CI及staging/main，按授权处理[skip netlify]并执行本次staging合并/发布；确认新Deploy ID、Ready与准确SHA。旧staging曾因内容无变化取消构建，不等于OCR编译失败。
2. 只读确认共享Firebase、Admin目标/权限、线上Rules及真实执行窗口。Storage bucket偏差与备份/PITR情况仅进入Phase02C待办，不在本轮修改。
3. 获批后配置Functions-only IMAGE_AI_SCOPE=staging、IMAGE_AI_ENABLED=false；现有Gemini/Admin凭据只核对，不复制/输出/轮换。获批初始化policy v2且总开关、两个scope关闭、名单空。
4. 由所有者安全确认Google UID，在受控管理流程填staging名单；填入有证据的执行窗口并另获准设置verified=true。不得把UID名单或凭据写Git/前端/公开日志。
5. 另获准开启staging变量与policy总/staging开关，production scope仍关闭。真实预算写入和有限付费验收必须包含在明确授权内。
6. 未登录401、Guest403、非名单Google403，确认没有provider调用；授权所有者用三张合成图片分别完成Receipt/Fitness/Batch识别并进入原有审阅界面。不得以关闭接口/只有手动输入作为通过。
7. staging每UID每日4次模型尝试：三次主调用占3次；fallback另计。额度不足则跨Kuching自然日完成，不临时加额、退款或清零。不自动确认业务写入。
8. 所有者完成桌面、iPhone Safari、已安装PWA、Google会话恢复、Guest绑定/冲突保护、Genesis、深层链接、手动入口验收；用mock验证双未知槽、冷却、旧worker隔离、存储故障和应急停用。
9. Production只有三项正向验收通过后另行批准发布并正常向授权所有者开放。旧Production与Cosmos不在本预算保证内；共享预算尚未覆盖两环境全部旧部署。
10. 应急停用保持guard版本关闭policy/环境开关，不清零预算。回滚旧Ready代码会移除保护，旧代码不认识新开关；必须另行批准阻断收费路由或选已验证guard版本后才考虑回滚。

PR36保持Draft、提交与标题保留[skip netlify]。现有GitHub Capture检查覆盖完整Vitest/TS/Lint/Build，不覆盖独立Emulator、Chrome及Functions打包，后者是本地证据。没有新增依赖或服务。
