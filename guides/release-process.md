# 发版流程（Release process）

每次功能迭代或修复都按这个流程走，确保**改了什么、什么时候上线、线上是哪个版本**都有据可查。

Follow this process for every feature iteration or fix, so that **what changed, when it shipped and which version is live** are always on record.

## 记录放在哪里 / Where records live

| 记录<br>*Record* | 位置<br>*Location* | 什么时候更新<br>*When to update* |
|---|---|---|
| 每次改动的说明<br>*Change description* | `CHANGELOG.md` 的 **[未发布]** 部分<br>*the **[未发布]** section of `CHANGELOG.md`* | 每个 PR 合并前<br>*Before every PR merge* |
| 版本号<br>*Version* | `backend/package.json`、`frontend/package.json` 的 `appVersion`（`version` 保留前 3 段供 npm/Prisma 解析）<br>*`appVersion` in both `package.json` files (`version` keeps the first 3 segments for npm/Prisma)* | 发版时<br>*At release* |
| 功能计划与进度<br>*Plan & progress* | `guides/roadmap.md` 的“进度跟踪”表<br>*the 进度跟踪 table in `guides/roadmap.md`* | 开始做 / 做完一项时<br>*When an item starts or finishes* |
| 线上版本<br>*Live version* | `GET https://real-estate-agency-crm.onrender.com/api/health` 返回的 `version`<br>*`version` returned by that endpoint* | 部署后核对<br>*Verify after deploy* |
| 版本标签<br>*Version tag* | git tag `vX.Y.Z.W`，对应 `main` 上的合并提交<br>*git tag `vX.Y.Z.W` on the merge commit on `main`* | 发版时<br>*At release* |
| 试用测试清单<br>*Trial test checklist* | `guides/testing-checklist.md` | 新功能需要客户验证时<br>*When a feature needs customer verification* |

## 版本号规则 / Versioning (`X.Y.Z.W`)

项目采用 **四段式版本号**（`主版本.次版本.修订号.构建/微调号`，例如 `1.0.1.0`）：
The project uses a **4-segment version** (`major.minor.patch.build`, e.g. `1.0.1.0`):
- **第 4 段（构建 / 微调号）** `1.0.1.x`：日常小修补、文案/样式微调、CI 或配置调整，不涉及功能或数据库变更。
  **Segment 4 (build)** `1.0.1.x`: small fixes, copy/style tweaks, CI or config changes — no feature or database change.
- **第 3 段（修订号）** `1.0.x.0`：只修 bug 或安全加固，不加功能，数据库不变。
  **Segment 3 (patch)** `1.0.x.0`: bug or security fixes only — no new features, database unchanged.
- **第 2 段（次版本）** `1.x.0.0`：新增功能；数据库只新增表或字段（迁移必须幂等）。
  **Segment 2 (minor)** `1.x.0.0`: new features; the database only gains tables or columns (migrations must be idempotent).
- **第 1 段（主版本）** `x.0.0.0`：不兼容的改动（删除或重命名字段、改接口、需要人工处理数据），必须提前通知客户。
  **Segment 1 (major)** `x.0.0.0`: breaking changes (dropping/renaming fields, API changes, manual data work) — customers must be told in advance.

## 日常开发（每个改动） / Day-to-day development (every change)

1. 从最新的 `main` 开分支。
   Branch from the latest `main`.
2. 写代码；数据库改动要加**幂等**迁移（`IF NOT EXISTS`），部署时会自动执行。
   Write the code; database changes need an **idempotent** migration (`IF NOT EXISTS`), applied automatically on deploy.
3. 在 `backend/tests/smoke.ts` 增加对应的检查。
   Add a matching check to `backend/tests/smoke.ts`.
4. 在 `CHANGELOG.md` 的 **[未发布]** 下按“新增 / 修复 / 安全 / 变更 / 移除”分类写一两句话，说清楚用户能感受到的变化。
   Under **[未发布]** in `CHANGELOG.md`, write a sentence or two by category (新增 / 修复 / 安全 / 变更 / 移除) saying what users will notice.
5. 如果做的是 roadmap 上的事项，更新 `guides/roadmap.md` 进度表里的状态。
   If it is a roadmap item, update its status in the progress table of `guides/roadmap.md`.
6. 自检 / Self-check:
   ```bash
   cd backend && npx tsc --skipLibCheck --noEmit && API_URL=http://localhost:4000 npm run test:smoke
   cd ../frontend && npx tsc --noEmit -p . && npx next build
   ```
7. 提 PR，描述里列出改动和测试结果。
   Open a PR listing the changes and test results.

## 发版（把若干改动正式上线） / Releasing (shipping a set of changes)

1. 确定版本号（按上面的规则）。
   Pick the version number (rules above).
2. 修改 `backend/package.json` 和 `frontend/package.json` 的 `appVersion`（4 段式 `X.Y.Z.W`）及 `version`（前 3 段 `X.Y.Z`）。`package-lock.json` 里只改 `version`（3 段），不要重新生成整个文件。
   Set `appVersion` (4-segment `X.Y.Z.W`) and `version` (first 3 segments) in `backend/package.json` and `frontend/package.json`. In `package-lock.json` change only the 3-segment `version`; do not regenerate the file.
3. 在 `CHANGELOG.md` 中把 **[未发布]** 改成 `## [X.Y.Z.W] — YYYY-MM-DD · 一句话概括`，再在上面新建一个空的 **[未发布]**。
   In `CHANGELOG.md`, rename **[未发布]** to `## [X.Y.Z.W] — YYYY-MM-DD · one-line summary` and add a fresh empty **[未发布]** above it.
4. 合并 PR 到 `main` / Merge the PR into `main`:
   - 前端由 GitHub Action 触发 Vercel 部署；
     *The frontend deploys to Vercel via a GitHub Action;*
   - 后端由 Render 自动部署，启动前会自动完成数据库迁移。
     *The backend deploys automatically on Render, running database migrations before start.*
5. 核对线上版本 / Verify the live version:
   ```bash
   curl https://real-estate-agency-crm.onrender.com/api/health   # version 应为 X.Y.Z.W
   ```
   在 Render 日志里搜索 `[release]`，确认迁移成功。
   Search the Render logs for `[release]` to confirm the migrations succeeded.
6. 打版本标签（在本地执行） / Tag the release (run locally):
   ```bash
   git checkout main && git pull
   git tag -a vX.Y.Z.W -m "vX.Y.Z.W — 一句话概括"
   git push origin vX.Y.Z.W
   ```
   可选：在 GitHub 的 Releases 页面用这个标签创建 Release，正文复制 CHANGELOG 中该版本的内容。
   Optional: create a GitHub Release from the tag and paste that version's CHANGELOG text as the body.
7. 在 `CHANGELOG.md` 该版本下补一行“已部署，线上已确认”（可以放进下一个 PR）。
   Add a line “deployed, confirmed live” under that version in `CHANGELOG.md` (may go in the next PR).

## 合并后没有发版时，怎么确认已上线 / Confirming a deploy when no version was released

`/api/health` 的 `version` 只在发版时变化，不能证明新代码已经上线。要看下面几处：
`version` in `/api/health` changes only at a release, so it cannot prove that new code is live. Check these instead:

1. Render → Events：最新的后端合并提交显示 “Deploy live”。只改 `frontend/` 的合并不会触发 Render 部署，这是正常的。
   Render → Events: the latest merge commit that touched the backend shows "Deploy live". Merges that only touch `frontend/` do not trigger a Render deploy; that is normal.
2. 该次部署的日志：有迁移时应看到迁移名称和 `All migrations have been successfully applied.`；没有迁移时是 `No pending migrations to apply.`。两种情况都应有 `[release] Database is up to date.`。
   That deploy's log: with a migration, its name and `All migrations have been successfully applied.`; without one, `No pending migrations to apply.`. Both should show `[release] Database is up to date.`.
3. GitHub 上 `main` 最新提交的检查全部通过（含 Cloudflare 构建），前端公开页面返回 200。
   All checks on the latest `main` commit pass (including the Cloudflare build), and the public frontend pages return 200.
4. `/api/health` 第一次没有响应不一定是故障：免费实例休眠后唤醒约需 1 分钟，等一下再试。
   No answer from the first `/api/health` call is not necessarily an outage: a sleeping free instance takes about 1 minute to wake, so wait and retry.

## 后端休眠与定时唤醒 / Backend sleep and the scheduled wake-up

- Render 免费实例连续 15 分钟没有外部访问就会休眠，休眠时不发送提醒。`.github/workflows/wake-backend.yml` 每 4 小时访问一次 `/api/health` 把它唤醒；也可以在 GitHub → Actions → Wake backend 手动运行。
  Render's free instance sleeps after 15 minutes without incoming traffic, and no reminders go out while it sleeps. `.github/workflows/wake-backend.yml` calls `/api/health` every 4 hours to wake it; it can also be run by hand from GitHub → Actions → Wake backend.
- **不要改成每几分钟一次，也不要另外用监控服务频繁访问**：每次访问都会同时唤醒数据库，可能用完 Neon 免费版每月的计算额度，用完后数据库会停到下个计费周期。
  **Do not change it to every few minutes, and do not add a monitoring service that calls it often**: every call also wakes the database and could use up Neon's free monthly compute, after which the database stops until the next billing period.
- 运行失败表示后端连续 5 次没有正常响应，要去看 Render 日志。公开仓库连续 60 天没有活动时，GitHub 会自动停用定时任务，需要到 Actions 页面重新启用。
  A failed run means the backend gave no healthy answer 5 times in a row; check the Render logs. GitHub disables scheduled jobs in a public repo after 60 days without activity; re-enable it on the Actions page.
- 后端换成付费实例后，删除这个文件。
  Delete the file once the backend is on a paid instance.

## 处理 Dependabot 依赖更新 / Handling Dependabot updates

1. 先看安全告警，再定顺序：修复告警的先合并，框架（`next`）等改动大的放最后。
   Look at the security alerts first, then set the order: alert fixes first, large changes such as the framework (`next`) last.
2. 有多个 PR 时，先在临时 worktree 里按顺序全部试合并，跑完类型检查、`eslint`、`audit:i18n` 和 `next build`。单个 PR 的 CI 通过，不代表合在一起也没问题。
   With several PRs, first merge them all in order in a temporary worktree and run the type checks, `eslint`, `audit:i18n` and `next build`. Passing CI on each PR alone does not prove the combination works.
3. 后端的 PR 如果落后于 `main`，先更新分支，让冒烟测试在最新代码上重跑。
   If a backend PR is behind `main`, update its branch first so the smoke test reruns on the latest code.
4. 合并后确认 `main` 与试合并的结果一致，两边 `npm audit` 都没有漏洞，并按上一节确认上线。
   After merging, confirm `main` matches the trial result, `npm audit` is clean on both sides, and the deploy is live as described above.
5. 图表（`recharts`）或 PDF（`pdfjs-dist`）更新后，登录线上打开报表页或资料包查看页看一眼；CI 不检查显示效果。
   After a chart (`recharts`) or PDF (`pdfjs-dist`) update, sign in to production and look at the reports page or the shared-package viewer; CI does not check how things look.

## 出问题时回滚 / Rolling back

- **前端**：在 Vercel 控制台把上一次部署设为 Production（Promote）。
  *Frontend*: promote the previous deployment to Production in the Vercel dashboard.
- **后端**：在 Render 控制台选择上一次部署，点 Rollback。
  *Backend*: pick the previous deployment in the Render dashboard and click Rollback.
  - 迁移只新增、不删除，所以旧版本代码可以直接运行在新的数据库上。
    *Migrations only add, never delete, so older code runs fine on the newer database.*
- 回滚后在 CHANGELOG 里记录原因，修复后发一个修订版本。
  After a rollback, record the reason in the CHANGELOG and ship a patch release once fixed.

## 版本历史 / Version history

| 版本<br>*Version* | 日期<br>*Date* | 概括<br>*Summary* | git 标签<br>*git tag* |
|---|---|---|---|
| 1.5.13.0 | 2026-12-24 | Elite 试用到期前 3 天和 1 天的提醒邮件（公司管理员和经理，四种语言）；佣金、分佣和合计按“分”计算，成交价和报价按两位小数保存（数据库列仍是 `Float`，已有记录不变）；依赖更新并清零 5 条安全告警（`es-toolkit`、`cross-spawn`、`semver`）；迁移 `20261130000200_trial_reminder`；无新环境变量<br>*Emails 3 days and 1 day before the Elite trial ends (brokerage admins and managers, four languages); commissions, splits and totals calculated in whole cents, deal prices and offers stored to two decimals (database columns stay `Float`, existing records unchanged); dependency updates clearing five security alerts (`es-toolkit`, `cross-spawn`, `semver`); migration `20261130000200_trial_reminder`; no new env vars* | `v1.5.13.0` |
| 1.5.12.0 | 2026-11-30 | 依赖安全告警清零：`effect`（高危，Prisma 命令行工具带入）和 `minimatch`（中危，仅开发工具）用 `overrides` / 锁文件升级到已修复版本；依赖更新（`pdfjs-dist` 6.5.438、`recharts` 3.11.2、`next` 16.4.6、后端 3 个小版本）；版本历史注明 1.2.0.0 未打标签；无迁移、无新环境变量<br>*Dependency security alerts cleared: `effect` (high, pulled in by the Prisma CLI) and `minimatch` (moderate, dev tools only) moved to patched versions via `overrides` / the lockfile; dependency updates (`pdfjs-dist` 6.5.438, `recharts` 3.11.2, `next` 16.4.6, three minor backend updates); the version history notes 1.2.0.0 was not tagged; no migration, no new env vars* | `v1.5.12.0` |
| 1.5.11.0 | 2026-11-30 | 每家公司的文件存储上限（R2 默认 5 GB，存数据库时 300 MB；新增后端环境变量 `UPLOAD_QUOTA_MB`），文档页显示已用空间；佣金按“交易 + 经纪人”唯一（迁移 `20261130000100_commission_unique`，已在生产库确认索引存在）；移除设置里未使用的 Mapbox / OpenAI 密钥输入框<br>*File-storage limit per brokerage (5 GB by default with R2, 300 MB in the database; new backend env var `UPLOAD_QUOTA_MB`), with the space used shown on the Documents page; commissions unique per deal and agent (migration `20261130000100_commission_unique`, index confirmed in production); the unused Mapbox / OpenAI key fields removed from Settings* | `v1.5.11.0` |
| 1.5.10.0 | 2026-11-17 | 新公司 14 天 Elite 免费试用（顶部横幅、到期自动回到原套餐，新增后端环境变量 `TRIAL_DAYS`）；公司代付席位阶梯折扣（5–24 人 10%、25–49 人 15%、50 人及以上单独谈）；资料包分享（分享链接、留邮箱 / 保密协议 / 指定收件人 / 到期 / 撤销、带水印的公开查看页、每页停留时间、首次打开通知）；隐私政策补充查看记录说明；新增前端依赖 `pdfjs-dist`；迁移 `20261117000100_org_trial`、`20261118000100_share_packages`<br>*14-day free Elite trial for new brokerages (top banner, automatic return to the paid plan, new backend env var `TRIAL_DAYS`); volume discount for brokerage-paid seats (10% for 5–24, 15% for 25–49, 50+ negotiated); shared document packages (share links, email / NDA / single recipient / expiry / revoke, a watermarked public viewer, time per page, first-open notification); privacy policy covers view records; new frontend dependency `pdfjs-dist`; migrations `20261117000100_org_trial`, `20261118000100_share_packages`* | `v1.5.10.0` |
| 1.5.9.0 | 2026-11-17 | 首页、隐私政策和服务条款按语言分成独立地址（`/zh-CN`、`/zh-TW`、`/es` 及其下的 `/privacy`、`/terms`），构建时即为对应语言，带 canonical、hreflang 和站点地图；切换语言跳到对应地址并记住选择；页面跳转后标题和语言标记不再变回旧语言；网站地址默认指向 Cloudflare；新增前端环境变量说明 `NEXT_PUBLIC_SITE_URL`（无迁移）<br>*One address per language for the home page, privacy policy and terms (`/zh-CN`, `/zh-TW`, `/es` and their `/privacy`, `/terms`), generated in that language with canonical, hreflang and the sitemap; switching language moves to that address and remembers the choice; the tab title and language tag no longer revert after moving between pages; the site address defaults to Cloudflare; frontend env var `NEXT_PUBLIC_SITE_URL` documented (no migration)* | `v1.5.9.0` |
| 1.5.8.0 | 2026-11-17 | 演示走查修复：客户活动历史和状态按界面语言显示、不再出现原始代码；报表月度图表、成交数和交易阶段分布改为真实数据，饼图不画空阶段；交易漏斗天数与交易页一致；财务日期与套餐提示；售后服务去掉不属实的文案；空字段显示“未填写”（无迁移）<br>*Demo walkthrough fixes: client activity history and statuses in the interface language with no raw codes; Reports monthly charts, deals closed and the stage breakdown use real data, and the pie leaves out empty stages; pipeline day counts match Transactions; Finance date and plan notice; untrue Services copy removed; empty fields show "Not provided" (no migration)* | `v1.5.8.0` |
| 1.5.7.0 | 2026-11-15 | 付费套餐到期前的站内横幅与邮件提醒（还剩 14、7、3、1 天及到期时，使用收件人的语言）；公司代付的席位每天与 Stripe 对账，失败一小时后重试（都在开始收费后才生效）；截止日期统一按 UTC 显示；新增迁移 `20261115000400_billing_reminder_stage`<br>*In-app banner and email reminders before a paid plan becomes required (14, 7, 3 and 1 days left and at expiry, in the recipient's language); brokerage-paid seats reconciled with Stripe daily, retried an hour after a failure (both take effect only once billing starts); the deadline is shown as a UTC date everywhere; new migration `20261115000400_billing_reminder_stage`* | `v1.5.7.0` |
| 1.5.6.0 | 2026-11-14 | 全站安全与逻辑审查修复（未验证账号被抢占、同事客户隔离、邮箱大小写、报价与已成交交易规则、文件引用校验）；隐私政策补充 Google 日历等说明，注册页和咨询表单加条款提示；Google 日历实时同步（OAuth）；收费改为按人：成员自己付费，或公司为全体内部成员付费并逐人选档，单人免费、团队每人需 Pro/Elite、外部角色免费、老账号 30 天宽限（需设置 `BILLING_START_DATE` 且配置 Stripe 后才生效）；套餐页与首页功能清单改为真实内容；新增迁移 `20261114000100_google_calendar_push`、`20261114000200_sessions_revoked_at`、`20261115000100_org_stripe_ids`、`20261115000200_user_stripe_ids`、`20261115000300_company_paid_plans`<br>*Site-wide security and logic audit fixes (takeover of unverified accounts, colleague-client isolation, email case, offer and closed-deal rules, uploaded-file references); privacy policy now covers Google Calendar and more, terms notice on sign-up and enquiry forms; Google Calendar instant sync (OAuth); billing is now per member: paid by the member, or by the brokerage for all internal members with a level per member — solo use is free, each member of a team needs Pro/Elite, outside roles are free, existing accounts get 30 days of grace (takes effect only once `BILLING_START_DATE` is set and Stripe is configured); plan and home page feature lists state only what exists; new migrations `20261114000100_google_calendar_push`, `20261114000200_sessions_revoked_at`, `20261115000100_org_stripe_ids`, `20261115000200_user_stripe_ids`, `20261115000300_company_paid_plans`* | `v1.5.6.0` |
| 1.5.5.0 | 2026-11-13 | Google 日历订阅链接（单向 ICS）；工作台“新增线索”、交易漏斗列表视图与新建交易、日程日期时间改为选择；邮件链接双斜杠、迁移改用直连数据库；移除外观里未生效的选项；图表月份、套餐标签、线索来源等多语言补漏；新增迁移 `20261114000000_calendar_feed`<br>*Google Calendar subscription link (one-way ICS); dashboard New lead, pipeline list view and new deal, picked appointment date/time; email-link double slash fixed, migrations over a direct DB connection; never-working Appearance options removed; translation gaps (chart months, plan tags, lead sources) closed; new migration `20261114000000_calendar_feed`* | `v1.5.5.0` |
| 1.5.0.0 | 2026-11-13 | Google 登录（已验证邮箱自动关联，Apple 代码就绪）；前端改为静态网站并部署到 Cloudflare（与 Vercel 并行，旧链接自动跳转）；通知与全站界面多语言补全并加入严格检查；新增房源可加照片、列表视图；隐私政策与服务条款页面；套餐名称统一；无迁移<br>*Sign in with Google (verified emails auto-linked, Apple code ready); frontend as a static site deployed to Cloudflare (in parallel with Vercel, old links redirect); notifications and the whole UI translated, with a strict check; photos on new listings and a list view; privacy policy and terms pages; consistent plan names; no migration* | `v1.5.0.0` |
| 1.4.2.0 | 2026-11-12 | 约 230 条服务器错误提示按用户语言显示；标准过户清单标题本地化；移除未生效的“访问控制”栏目；`schema.prisma` 与迁移同步（无迁移）<br>*About 230 server error messages in the user's language; localized standard checklist titles; the never-working Access Control section removed; `schema.prisma` synced with the migrations (no migration)* | `v1.4.2.0` |
| 1.4.1.0 | 2026-11-12 | Prisma 4.16 → 6.19.3（无迁移）；Vercel 只在 `frontend/` 有改动时构建；删除重复的 Deploy Hook<br>*Prisma 4.16 → 6.19.3 (no migration); Vercel builds only when `frontend/` changed; duplicate Deploy Hook removed* | `v1.4.1.0` |
| 1.4.0.0 | 2026-11-12 | 账号安全：两步验证（验证器 App + 恢复码）、新设备登录提醒、公司 IP 白名单（含防锁死与紧急开关 `DISABLE_IP_ALLOWLIST`）；新增迁移 `20261113000000_login_alerts`、`20261113000100_two_factor`、`20261113000200_ip_allowlist`<br>*Account security: two-factor authentication (authenticator app + recovery codes), new-device login alerts, brokerage IP whitelist (with lockout guard and the `DISABLE_IP_ALLOWLIST` emergency switch); new migrations `20261113000000_login_alerts`, `20261113000100_two_factor`, `20261113000200_ip_allowlist`* | `v1.4.0.0` |
| 1.3.0.0 | 2026-11-12 | 交易详情面板与合作经纪人分佣、自定义过户清单模板、真实年度佣金目标与“业绩”报表（可导出 CSV）、开放日二维码签到增强、标签页标题本地化、移除 DocuSign/Zillow/Google 假集成；新增迁移 `20261112000000_co_agent_split`、`20261112000100_checklist_template`、`20261112000200_annual_goal`<br>*Deal detail panel and co-agent split, custom closing-checklist template, real annual commission goal and a Performance report (CSV export), open-house QR sign-in improvements, localized tab title, fake DocuSign/Zillow/Google integrations removed; new migrations `20261112000000_co_agent_split`, `20261112000100_checklist_template`, `20261112000200_annual_goal`* | `v1.3.0.0` |
| 1.2.1.0 | 2026-11-12 | 多语言补全：邮件与站内通知按收件人语言发送、语言保存到账号、西班牙语设置页补齐 300 条、仪表盘待办与 AI 技能本地化；根目录 docker-compose 一键本地开发；GitHub 仓库安全设置；无迁移<br>*Language completion: emails and in-app notifications in the recipient's language, language saved to the account, 300 Spanish Settings strings filled, dashboard action items and AI skills localized; root docker-compose for one-command local development; GitHub repository security settings; no migration* | `v1.2.1.0` |
| 1.2.0.0 | 2026-11-12 | 设置栏目落地（CRM、房源、财务、预约、文档由服务器强制执行）、安全策略生效、审计日志扩展；新增迁移 `20261110000000_security_policy`、`20261111000000_settings_policies_preferences`<br>*Settings sections made real (CRM, Properties, Finance, Appointments, Documents enforced by the server), security policy enforced, wider audit trail; new migrations `20261110000000_security_policy` and `20261111000000_settings_policies_preferences`* | 未打标签（合并提交 `870f871`；下一个标签是 `v1.2.1.0`）<br>*not tagged (merge commit `870f871`; the next tag is `v1.2.1.0`)* |
| 1.1.0.0 | 2026-10-26 | 核心痛点闭环（文件直传、线索自动分配、邮件提醒、品牌短链、CSV 批量导入）与安全加固（httpOnly Cookie/CSRF、CSP、CI、Sentry）<br>*Core pain points closed (direct file upload, automatic lead routing, email reminders, branded short links, CSV bulk import) plus security hardening (httpOnly cookie/CSRF, CSP, CI, Sentry)* | `v1.1.0.0` |
| 1.0.1.0 | 2026-10-22 | 安全加固（依赖升级、密码重置令牌哈希、安全响应头等）与版本管理<br>*Security hardening (dependency upgrades, hashed password-reset tokens, security headers) and version management* | `v1.0.1.0`（原 `1.0.1`）<br>*(was `1.0.1`)* |
| 1.0.0.0 | 2026-10-22 | 试用版首发：安全修复、自动迁移、网站获客、交易自动化<br>*First trial release: security fixes, automatic migrations, website lead capture, deal automation* | `v1.0.0.0` → `a892a82`（原 `1.0.0`）<br>*(was `1.0.0`)* |
