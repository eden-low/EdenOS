# EdenOS Longniang UI

## 本地素材接入

素材 URL 由前端构建环境提供。正式交付应使用 Owner 批准、支持 Range 的媒体来源。相对本站的路径和 HTTPS URL 均可。下列变量可选，省略时使用内建 Genesis 或该时段的背景色与动效。媒体文件及其源稿应保存在独立目录。变量值会出现在浏览器构建中，使用公开可引用的地址或由合适的访问控制保护的交付路径。

| 变量后缀（前缀 `VITE_EDEN_`） | 文件 |
| --- | --- |
| `BOOT_DESKTOP`、`BOOT_MOBILE` | 横版 16:9 和竖版 9:16 H.264 MP4 |
| `RIVER_DAWN`、`RIVER_DAY`、`RIVER_NAP`、`RIVER_RAIN`、`RIVER_DUSK` | 晨光、白天、午睡、雨天、黄昏的古晋河畔 WebP |
| `RIVER_NIGHT`、`RIVER_STARS` | 夜晚及深夜星空 WebP，对照素材包的 `evening.webp`、`night.webp` |

Phase 2 使用 Owner 提供的 `EdenOS-Today-River.zip`，五张日间与雨景使用已校验的 WebP，两个夜景继续使用本地已确认版本。白天和午睡的猫热点来自素材清单的原图坐标，通过画面实际裁切换算为可聚焦按钮。无图或热点离开画面时，界面提供同一操作入口。

Phase 2.3 将已批准七景的画中猫都设为热点。用 2098 × 749 的原画坐标归一化，并用实际图层尺寸、object-fit 和 object-position 投影。图像缺失或裁切只剩很小一角时，画面左下角显示同一个操作的文字按钮。日间和午睡继续互相切换，其余场景给出本地反馈。同时，视频进入播放状态后隐藏外层 Eden OS 字标，片内字标和 Skip 继续显示。

Owner 选择桌面顶部 B。正式候选默认在桌面沉浸模式显示左侧 Today 和右侧操作，同一横行将河畔主视觉上移 48px。手机与 Compact 沿用已批准布局。桌面 A/B 预览入口已移除，Phase 2.3 的截图和对比数据保留在本地验收证据目录。

Phase 1 以整点选择画面，每天 13:00–14:59 显示午睡。Phase 2 恢复交接包的马来西亚时间表。

| MYT | 场景 |
| --- | --- |
| 06:00–10:29 | 晨光 |
| 10:30–16:29 | 白天，14:00–14:59 每三天一次自动显示午睡 |
| 16:30–17:59 | 黄昏 |
| 18:00–22:59 | 夜晚 |
| 23:00–05:59 | 深夜星空 |

Today 顶图和天气卡共用当前用户已启用的天气。只有有效期内的毛毛雨、雨、阵雨或雷雨会优先显示雨景。天气未开启、过期、不可用，或只有降水概率时，按上方古晋时间表选图。Phase 2 的 A/B 截图、代码补丁和验证证据保存在仓库外，供需要时恢复。

## Phase 2.2 正式布局与素材发布

正式布局固定为 B。Immersive / Compact 沿用设备上的偏好，旧 A/B 选择不参与布局。Today 隐藏独立 Little Eden，保留原素材、组件和 Capture 内的陪伴互动。问候读取当前 UID 相符的非 Guest 用户已持有的 Firebase 显示名，缺省时显示通用问候。河畔日期和时钟均用古晋时间。

`VITE_EDEN_EXPERIENCE_MANIFEST` 接收一行 JSON，结构为 `{ "schema": 1, "version": "river-v1", "access": "protected", "files": { … } }`。以 `desktop`、`mobile` 和七个场景 ID 为键，各项声明 `url`、`bytes`、`sha256`。URL 末尾须为 `/<version>/<file>`，例如 `/media/longniang/protected/river-v1/river-night.webp`。发布端入口用稳定路径，临时签名和取材密钥留在服务端。空配置允许继续走现有单资源 URL 或内建回退。显式清单无效时直接使用内建回退。

在 `frontend` 运行 `npx --no-install tsx scripts/verifyLongniangMedia.ts <manifest.json> <source-directory>` 可逐项核对长度和 SHA‑256。第三个参数可指定已获授权的独立输出目录。用新的不可变版本路径交付更新并保留前一版供回滚。服务器应按文件类型返回 MIME，视频支持 Range。正式部署时先对照受保护访问范围，再开启取材。

当前场景按需请求。保护模式使用 `no-store` 请求和短生命周期内存 URL，账户切换重新挂载场景，媒体服务也应给保护图片和视频返回 `Cache-Control: private, no-store`。获准公开的插画使用本站 `/media/longniang/public/<version>/`，只在无凭据请求通过完整性核对、且响应有 `X-Eden-Media: public`、`Cache-Control: public, immutable` 并且无 `Vary` 时写入 Cache Storage。保留最多 14 张已访问插画，离线优先复用对应版本的缓存。保护模式不会读取这份缓存。PWA 预缓存不收入河畔图或视频，视频出错或未及时开始时直接让出界面。

原始 ZIP、源稿、原片和衍生文件都可继续放在独立私有存储。下面两种发布路径都支持无素材的构建与回退。静态构建的媒体变量只存普通路径，浏览器可以读到它们。密钥、签名下载地址和构建凭据留在服务端。 [Vite 环境变量](https://vite.dev/guide/env-and-mode.html)

| Owner 授权范围 | 拟采用的交付方式 |
| --- | --- |
| 仅限获准的 Staging 访客 | 在 Owner 授权后，为受访问保护的验收部署单独启用构建取材。Netlify 构建使用只读凭据下载版本固定的九个运行时衍生文件，逐一核对哈希，再写入该受保护部署的 `dist/media/longniang/<素材版本>/`。只给受信任的验收分支及 Builds 范围提供凭据。Vite 的九个 URL 变量指向对应本站路径。先确认当前套餐、访客权限、默认 Netlify 域名和各个部署专属 URL 都受保护，再测试手机上剩余的 Google/Guest/PWA 流程。 |
| 批准所有网站访客获取特定衍生文件 | 可使用相同的构建取材路径，或将获准文件放在版本化 HTTPS CDN，由 Vite 构建引用 URL。公共部署输出中的文件可通过直链访问，Owner 需逐项批准进入公共输出的衍生文件。原始 ZIP、源稿和原片继续保存在私有存储。 |

### 分发比较

| 方案 | 费用与维护 | 隐私、缓存和 Range |
| --- | --- | --- |
| A. Netlify 构建时注入 | 延用现有构建流程，维护成本最低。新积分制公开价格为每 GB 流量 20 积分、每万请求 2 积分、每次 Production 发布 15 积分。项目实际套餐和验收保护权限需核对。 | 仅向获准构建提供读取凭据。受保护部署要验证网站与各部署地址都无法绕过门禁。版本化静态文件适合设置缓存，验收时实测 206。 [Netlify 计费](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/how-credits-work/) |
| B. Cloudflare R2 | Standard 包含每月 10 GB-month、100 万 A 类和 1,000 万 B 类请求，互联网出口免费，超额按请求和存储收费。官网公告 2027 年新订阅 Standard 存储从每 GB-month 0.015 美元上调至 0.0185 美元，现有订阅有过渡安排。需要独立权限、域名或代理。 | 默认私有。可由授权服务签发短时 S3 URL，或以授权代理提供同源入口；R2 的签名 URL 使用 S3 API 域名。公开自定义域名能用 CDN，保护模式则明确禁用浏览器共享缓存。验收短签名的过期与后续 Range。 [R2 计费](https://developers.cloudflare.com/r2/pricing/) · [签名 URL](https://developers.cloudflare.com/r2/api/s3/presigned-urls/) · [CDN 缓存](https://developers.cloudflare.com/cache/interaction-cloudflare-products/r2/) |
| C. AWS S3 + CloudFront | 适合已有 AWS 运维及 IAM 的团队。S3 Standard 以美东为例约每 GB-month 0.023 美元、每千 GET 0.0004 美元，CloudFront 分发另外按计划、地区与使用量计算。维护项包括分发、源站授权和签名轮换。 | 私有 S3 配合 CloudFront 源站访问与签名 Cookie 或 URL。边缘支持 Range，后续分段请求仍需有效签名。私有资源按授权服务配置访问检查和客户端禁缓存。 [S3 计费](https://aws.amazon.com/s3/pricing/) · [CloudFront 访问控制](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/private-content-overview.html) · [CloudFront Range](https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/RangeGETs.html) |

本轮推荐用 A 做受保护 Staging 验收，条件是现有套餐能覆盖实际访问入口。B 适合独立素材生命周期及后续更高流量。当前没有创建云端资源、配置凭据或调用收费服务。

对于公共站点内仍需限制领取的素材，应采用获准的服务端访问检查及短时授权 URL，或独立的受保护媒体服务。现有视频支持登录前冷启动，若选择账户级媒体门禁，登录前应走静态 Genesis 回退，或者另行批准在应用登录前已有访客门禁的交付路径。当前代码不需要门禁或取材服务才能构建，本轮未设置这些服务。 [Netlify 构建变量](https://docs.netlify.com/build/configure-builds/environment-variables/) · [Netlify 部署保护](https://docs.netlify.com/manage/security/secure-access-to-sites/password-protection/) · [S3 签名 URL](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html)

发布确认时，逐项比对版本和哈希，测试视频 `Range` 返回 HTTP 206、图片 MIME、未授权直链访问，以及缺图和离线回退。保持私人媒体不进入 PWA 预缓存，审查部署清单和日志中的凭据暴露。回滚应保留前一版本的不可变媒体路径和对应 Ready deploy。

自动开机仍受原 8 秒上限约束。重播入口使用成片原速，保留 Skip、Esc、减少动态效果与无媒体时的 Genesis。视频静音内联，按设备选择单个文件，不进入应用壳的离线预缓存。Today 以 Asia/Kuching 读取当地时刻，雨景优先，天气服务不可用时按时间显示。定位沿用天气卡的主动授权入口，首选 OpenWeather，回退 Open-Meteo。顶图不再单独请求固定坐标的天气。头像只保存 192px 本地缩图，按 UID 隔离。用户可恢复默认 Eden，原有角色表演和 Capture 互动继续走既有入口。

## Eden’s Room

房间规划从 About Eden 的独立入口开始。首版用静态房间和可聚焦的互动点，手机同时提供同名列表。书桌打开 Today 或 Records，窗边切换到河畔，猫窝支持摸猫和午睡状态，衣柜打开头像管理。后续可加入已经批准的房间主图、各物件透明图层和两种时段光照。初版的布置、音量及动态偏好放在 UID 本地设置内，导航和关闭操作支持键盘与系统减少动态效果。桌面和手机先验证点击范围、滚动、焦点返回和无媒体回退，再决定是否增加互动层。

## 后续整合与 Staging 计划

1. Owner 已选择桌面顶部 B。保留本地冻结候选，等待 OCR 真机验收结果，并确认九个衍生文件的访问范围。
2. 用独立临时整合分支，从届时最新 Staging 基线预演 UI 和 OCR Phase 3 的合并。重点检查 App 壳、导航、Today、账户设置和 Capture 调用边界。保留 OCR 会话的识别、相机、设置及权限处理。运行完整 Vitest、TypeScript、lint、构建、Rules Emulator 和 Functions 打包，回归 Guest、手动记账、用相机和文件输入走收据流程、运动、PIN、应用安装及冷启动。
3. Owner 明确批准后，核对候选 SHA、PR checks、Netlify 上的媒体和 Firebase 环境一致性，再发布 Staging。确认 GitHub SHA、Staging 构建元数据与 Netlify Ready 指向同一版本。保留前一 Ready deploy 和 SHA 作为回滚参考。
4. Owner 在真实 Staging 用桌面、iPhone Safari 和已安装 iPhone PWA 验收。用可丢弃 Guest 测登录、资料隔离与安全退出，核对 Google、深链、首次冷启动、Skip/Replay、减少动态、锁金额、离线回退和快速入口。Production 走独立授权。
