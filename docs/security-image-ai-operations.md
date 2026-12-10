# 图片 AI 费用保护、执行租约及 staging 验收

2026-12-10，Phase 02A 最终可用性加固。三个已有OCR（Receipt、Fitness、Batch Transaction）必须保留识别及原有审阅流程。长期关闭不算最终验收通过；默认关闭仅用于尚未完成配置的过渡状态或应急停用。本文件不授予线上配置、合并、部署、真实调用或数据写入权限。

## 授权、预算及环境

- Firebase Admin verifyIdToken(token,true)取得可信UID，检查Google provider/identity及私有policy中该scope的UID allowlist。Guest保留登录、绑定和手动功能；Cosmos授权不变。
- 三接口共享UID 20次模型尝试/自然日、全站100/日及1000/月；staging 10/日、4/UID/日包含在外层预算。Asia/Kuching窗口由Firestore readTime计算；跨午夜不能从旧预留开始新模型尝试。
- 有效执行租约并发UID 1、全站2、staging 1，跨实例事务控制。它不保证供应商实际在途任务始终不超过2。
- IMAGE_AI_ENABLED与IMAGE_AI_SCOPE只供服务端读取，并匹配可信构建scope；优先Functions-only，套餐不支持时须另获这两个变量的branch-specific staging / All scopes例外批准。不得使用共享值、其他context值或VITE_前缀。production仅main/production；staging仅staging/branch-deploy。Preview/普通本地build关闭。不读取客户端Origin或参数作为环境依据。
- policy缺失/无效、身份或权限失败、预算/事务/退役不确定均fail-closed。没有自动开放或内存Map预算替代。
- 请求最多预留2次。每次先原子将1次reserved转spent，再在事务外调用provider。已登记尝试不退款；主与fallback分别计数，SDK attempts=1。
- handler以45秒为最高上限，普通OCR入场在解析body前读取原生Lambda剩余时间；没有可靠context或时间过低时fail-closed。浏览器原50秒含Token、上传及响应不变。远端取消或账单上限不由这些本地计时保证。

## 动态请求时限（本地兼容性调整，尚未发布）

- 使用单调时钟固定入场上限，后续原生样本只能收紧，不能延长；不接受客户端时间。响应时限=min(45000, 入场剩余时间−5000)；模型截止比响应早4000ms，用于结算。前置截止=min(8000, 模型截止−15000−2000)，至少须有1000ms前置空间。
- 30秒入场：前置最多4秒，模型与计费确认窗口随后最多17秒，结算4秒，平台返回余量5秒。相比6/15/4/5参考值，额外给start/completed确认保留2秒，因此把前置缩短2秒。60秒入场：前置最多8秒，模型截止41秒，响应截止45秒；无需用满平台时间。
- 每次start前检查完整单次模型时限（Receipt/Batch 15秒，Fitness 12秒）+2秒计费确认空间；start事务必须在完整模型时限+1秒完成确认余量之前返回。start确认后重新检查原生时间，再进入provider。fallback同样检查，不能靠缩短模型时限挤入；快且明确的404仍可fallback，超时、429及未知状态仍不能fallback。
- 慢认证/晚到reserve不能继续识别；start已经登记但确认丢失/迟到时不调用模型、不退款，保守保留未知状态。晚到事务无法强行取消，仍依赖既有requestId/owner/slot围栏；旧worker不能释放新租约。结算失败覆盖成功结果。不得因为本地返回超时就假定供应商结束。
- 上述时间仅控制当前请求，**不证明**执行租约的安全上界；policy的execution.maximumMs/verified门禁、30秒安全余量和安全到期后5分钟冷却均保持不变。原生约30秒样本不能直接填verified=true。
- 隔离验证：`npx --no-install vitest run server/imageAiTiming.test.ts server/imageAiOcrFlow.test.ts server/imageAiFunction.test.ts`；真实SDK传输被mock，未调用付费API。

## 待独立批准的最小云端兼容性配置

1. 保留Admin SDK 14.4.0的verifyIdToken(token,true)。其撤销/禁用检查调用getUser，需要firebaseauth.users.get。建议项目自定义角色`edenosImageAiAuthRead`，仅含该一个权限，GA；仅绑定已核实运行主体。准确member保存在独立本地私有审批资料，不进Git、前端或日志。此单权限也覆盖共享项目Auth用户的列表/查询，不是仅当前UID的撤销检查权限，不能通过staging Origin限定；该新增角色不含create/update/delete、密码哈希配置或OAuth secret读取权限，不授予宽泛角色、不修改现有绑定。参见[官方权限定义](https://firebase.google.com/docs/projects/iam/permissions/)及[用户查询权限](https://docs.cloud.google.com/identity-platform/docs/reference/rpc/google.cloud.identitytoolkit.v1)。
2. 使用现有管理员新读policy/ETag后仅追加该绑定，避免覆盖其他会话。只读API确认该权限GA且支持自定义角色（customRolesSupportLevel省略表示默认SUPPORTED）。本轮Policy Troubleshooter返回403 SERVICE_DISABLED，未启用API，未完全核实继承的Deny/PAB；审批/复核时由已有权限的项目管理员核查，不为排查扩大运行服务账号权限。未来仅在另获批准后创建角色/绑定，核对includedPermissions和主体，并验证撤销检查；本轮没有读取真实Auth用户。
3. 当前Netlify账户env_var_scopes.included=false，IMAGE_AI_SCOPE/IMAGE_AI_ENABLED尚不存在；与诊断变量一样受套餐限制。建议仅本站branch=staging、四个scope（builds/functions/runtime/post_processing）设置IMAGE_AI_SCOPE=staging、IMAGE_AI_ENABLED=false。**此前三个诊断变量的例外不覆盖这两个变量，本轮不设置。** 获准后必须检查所有context、生产无变化、可信构建门禁以及公开manifest/JS/CSS/source map/Service Worker和可读构建日志；使用本地合成标记测试不被打入前端，实际staging/false是常见字面值，不能凭这些值在bundle出现与否判定泄漏。
4. 执行租约上界仍需Netlify对本站三个同步函数及部署的明确配置/支持确认，或有权限方提供三者实际AWS函数版本的GetFunctionConfiguration.Timeout证据（不索取凭据）。只读APIprovider=aws_lambda，但timeout字段为null，通用文档和剩余时间样本不构成本站已核实上界。本轮不更改policy模板或verified值。若取得适用的保守上界，也须记录覆盖范围和证据，不要求等于每次入场剩余时间。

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
