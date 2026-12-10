# Phase02A：临时运行环境诊断

本地实现，默认关闭；本轮没有提交、推送、合并、部署或配置云端。运行环境证据和收费启用仍按[图片 AI 运维规范](security-image-ai-operations.md)分阶段批准。三个 OCR、安全额度、冷却及原有审阅流程不变，无新增 Function、依赖或服务。

## 入口与访问控制

只在三个**原有** Lambda handler 的显式诊断分支接收平台 context：

- `/.netlify/functions/receipt-ocr`
- `/.netlify/functions/fitness-screenshot`
- `/.netlify/functions/batch-transactions-screenshot`

普通请求不含专用头时，直接走原适配器和 OCR 认证/预算流程，不采样 context、不运行诊断。不会根据 query、Origin、客户端 scope 或浏览器 UID 开启诊断。

标记为诊断的请求必须同时满足：

1. `imageAiBuildScope === staging`，由可信 Netlify staging 构建生成；production、Preview 和普通本地构建不能开启。
2. 服务端 `IMAGE_AI_DIAGNOSTICS_ENABLED=true`；收费开关 `IMAGE_AI_ENABLED` 必须未启用。
3. `IMAGE_AI_DIAGNOSTICS_TOKEN_SHA256` 为一个随机256位管理能力令牌的SHA-256，64位小写hex。服务端只保存摘要，原令牌仅在获准操作员进程内存中使用，不得用摘要本身当作Bearer。
4. `IMAGE_AI_DIAGNOSTICS_WINDOW=<notBeforeEpochMs>.<expiresEpochMs>`，两个13位毫秒时间戳，窗口为正且不超过15分钟；服务端时间必须处于窗口内。关闭、缺配置、尚未生效或过期均404且无Admin/Google操作。
5. `POST`、`X-EdenOS-Runtime-Diagnostic: v1`、`Authorization: Bearer <原64位hex能力令牌>`，body为空。缺失/错误令牌401；重复/歧义头拒绝。比较使用固定长度SHA-256与timingSafeEqual。请求不能含图片或业务数据。

这个短期管理能力令牌不替代用户 Firebase 登录；不会接受客户端Google身份声明，也不要求读取真实Auth账户来完成环境诊断。普通OCR的Google、Guest及UID授权保持原逻辑。诊断返回no-store/nosniff，无跨源授权头，不记录请求头、响应原文或SDK错误。

## 身份与权限分别取证

诊断调用各OCR运行时已持有的 `createImageAiRuntime` 实例及同一个 `edenos-image-ai` App 初始化闭包，不另读一套Admin配置、不使用ADC兜底，也不覆盖已初始化App：

- **declared**：环境凭据声明的项目/服务账户，仅返回SHA-256摘要。
- **initialized**：实际命名App持有的credential项目/服务账户，以及实际Firestore客户端目标项目，只读SDK配置不读取任何文档；与声明及服务端现有 `VITE_FIREBASE_PROJECT_ID` 比较。SDK字段缺失或复用App不一致时保持未知，不用声明补填。
- **googlePrincipal**：由该实际credential取得访问令牌，使用Bearer头调用Google UserInfo，只请求 `email,verified_email`。仅当Google确认的服务账户匹配初始化身份时标为verified，返回摘要和布尔值。个人账户、缺字段、不匹配、API不支持或网络失败均不通过；不回退到声明身份。
- **iam**：仅在前述身份和项目一致后，使用**同一个**访问令牌对指定项目调用 `projects.testIamPermissions`。只检查datastore数据库/实体必要权限及firebaseauth.users.get，不授予权限、不读真实用户、不做预算/业务写入。结果是当前调用者在该项目的权限观察，不能冒充业务写操作成功或涵盖条件IAM/所有API可用性。

Google端点固定，重定向拒绝，令牌不放URL；只转发白名单布尔值/摘要。整个诊断最多5秒；到期中止HTTP。SDK取令牌本身不能被AbortSignal取消，迟到完成后检查abort，不继续UserInfo/IAM调用。若context显示剩余不足6秒，不启动探测。任何失败只返回脱敏状态/错误码，绝不返回SDK错误内容。

## 三个接口的执行窗口证据

优先由Netlify控制面配置或平台明确确认取得**绑定具体Deploy/三个函数/同步运行类型**的实际硬执行上限，并确认无更大逐函数覆盖或后台重试。通用默认文档不是本站证据。

额外取证来自三个原函数实际调用的第二参数 `context.getRemainingTimeInMillis()`，不是另一个诊断Function。记录入场与完成两次平台剩余时间、服务端采样时间、固定操作名及可信平台COMMIT_REF（如可用），便于与Ready Deploy及平台配置交叉核对；缺失/异常/不一致均标unavailable。不会返回完整context、ARN、环境变量或平台凭据。

**剩余时间样本不是配置的最大执行窗口。** 冷启动、框架开销及每次调用时点会影响样本；不能从单次/多次样本、等待至网关超时或独立Function推定未来所有调用的最大值。响应始终 `configuredMaximumMs=null`、`maximumVerified=false`，不更新policy。即使样本接近60秒，也必须有权威最大值依据，且覆盖三个函数，才能另行按既有批准前置条件启用收费。

## 后续线上具体步骤（本轮未获部署/配置批准）

1. 审阅本轮完整diff与隔离结果，取得诊断候选提交、staging合并/部署及下面三个临时变量的独立授权。现有PR36已合并，不假定本地后续diff已发布；不得直接覆盖其他staging成果。
2. 在Netlify edenos的**branch-specific staging / Functions-only**作用域设置三个诊断变量。获准操作员用密码学安全随机源生成32字节令牌，在内存计算摘要、开始/结束时间；令牌值不写Git、前端、聊天、终端历史或普通日志。只保存摘要和15分钟内窗口。保留Gemini/Admin凭据不变；IMAGE_AI_ENABLED维持false或未设置，收费policy不动。
3. 诊断变量随经批准的候选部署生效，确认正式 `https://staging--edenos.netlify.app` 的新Deploy ID/Ready/SHA及三个函数确实来自该候选。确认 `VITE_FIREBASE_PROJECT_ID` 在现有Functions环境可用并已与权威Web配置核实；缺失则停下，不用客户端参数替代。
4. 先各做一个无能力令牌的标记POST，预期401；关闭/窗口外则404。由获准操作员用仅内存中持有的原令牌，向三个原接口各做一次**空body**标记POST。不要使用浏览器真实账户，不点击OCR识别，不上传图，不调用Gemini；记录仅白名单诊断JSON，不保存Authorization头。
5. 私下将返回的服务账户摘要与既有只读IAM主体核对，核对declared/initialized/googlePrincipal与项目一致性，逐项审查IAM布尔值。Google UserInfo不支持或权限不可检查时保持未核实，不扩大IAM/不自动改配置。
6. 将三个同函数context样本与Netlify提供的实际硬期限证据交叉核对。缺权威最大值或任何身份差异则停止，仍保持收费关闭；不要为获得通过而填verified=true。
7. 证据完整后停用诊断，再依原条件式授权和受控步骤初始化/迁移policy、配置所有者staging UID及有限真实验收。三个OCR正向识别与审阅由所有者亲自操作；诊断不计入Gemini模型尝试，因为没有进入预算/provider，且它不证明真实OCR已验收。

Netlify请求处理/Google管理接口可能产生正常调用与审计成本；诊断不是零平台成本。公开无令牌请求不产生Admin/Firestore/Gemini操作；不在本轮增加服务、仪表盘或额外限流架构。

## 停用与移除

先在获批范围将 `IMAGE_AI_DIAGNOSTICS_ENABLED=false`，让对应staging变量部署生效；15分钟窗口到期也会在运行时拒绝新诊断。清除临时能力令牌摘要/窗口需包含在批准的配置范围内；旧部署仍须按其实际配置验证，不能假定配置修改立即影响已运行版本。

后续经独立代码/部署审批，三个入口恢复直接 `createNetlifyLegacyHandler` 包装，移除诊断方法转发、两个诊断实现模块及专用配置；保留有价值的回归测试/报告。不要删除历史Worktree、证据或原OCR/费用保护代码。停用/移除不改变policy、spent、冷却或用户权限，不执行rollback。

## 官方依据

- [Netlify Lambda兼容入口](https://docs.netlify.com/build/functions/lambda-compatibility/)
- [AWS Lambda context剩余时间](https://docs.aws.amazon.com/lambda/latest/dg/nodejs-context.html)
- [Firebase Admin Credential](https://firebase.google.com/docs/reference/admin/node/firebase-admin.app.credential)
- [Google OAuth2官方discovery：UserInfo](https://www.googleapis.com/discovery/v1/apis/oauth2/v2/rest)
- [项目testIamPermissions只读检查](https://cloud.google.com/resource-manager/reference/rest/v1/projects/testIamPermissions)
