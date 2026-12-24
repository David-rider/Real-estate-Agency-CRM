# Pilot testing checklist

A short script for brokerage staff trying the CRM. Each step lists what should
happen; note anything that doesn't.

## 1. Account & team (firm admin)
- [ ] Sign up a brokerage, log in, open **Settings → Organization**, fill in details.
- [ ] Set **Commission defaults** (e.g. 3% rate, 30% firm split) and save.
- [ ] Invite an agent from **Settings → Team**; the agent accepts and logs in.
- [ ] In **Settings → Org Settings** (`1.4`), upload a **Company Logo** from device, set a **Brand Accent Color**, and change the **Custom Public URL Slug** — verify the old slug redirects to the new slug.
- [ ] In **Settings → Lead Routing** (`1.2`), create a Round-Robin rule and test it with the **Simulator (Dry-Run)**; in **Settings → Notifications** (`1.3`), save email alert preferences and verify they persist.

## 2. Clients (agent)
- [ ] **CRM → Add Client** with source and priority. Adding the same email again warns about a duplicate.
- [ ] Search by name, phone or email — results come from all pages, not just the first.
- [ ] Tick **Needs follow-up** — clients never contacted (or not in 14 days) appear.
- [ ] Open a client → **Log Activity** (call/email/text…) with a follow-up date →
      the timeline updates, "Last contact" shows today, a task appears in **Tasks**.
- [ ] **Edit Profile** → change priority/tags → saved.
- [ ] **CRM → Import CSV** (`3.3a`) → download the sample template, upload a CSV file, verify the 5-row preview, and import with **Skip existing records** or **Update existing records**.

## 3. Listings & website leads
- [ ] **Listings → Add property**, upload multiple photos directly from device (`1.1`), reorder them, and set a cover photo; also test **Listings → Import CSV** (`3.3a`).
- [ ] **Documents → Upload Document** (`1.1`), upload a private PDF contract from device, click **View**, and verify it opens via a 10-minute signed preview URL.
- [ ] Click **Public page** — the listing opens without logging in.
- [ ] **Settings → Org Settings** shows your brokerage's public listings link; it lists only your brokerage's homes.
- [ ] Submit the inquiry form from a private/incognito window →
      the agent gets a notification, a new **Hot** client with source *Website*, and an urgent call-back task.
- [ ] Click **QR** on the listing card and open the copied link — the form becomes an open-house sign-in.

- [ ] **New listing with photos**: on Listings click **+ Add listing**, upload a photo from your computer and paste one image link, use the arrows to put the link first, then save — the card shows that photo as the cover, and **Photos** lists both in that order.
      *新增房源带照片：在“房源中心”点“发布房源”，从电脑上传一张照片、再粘贴一个图片链接，用箭头把链接那张移到第一位后保存——卡片封面就是那张，“相册管理”里两张照片按这个顺序排列。*

- [ ] On Listings click **List view** — a table appears with the same actions (Photos, QR, Public page); reload the page and it is still in list view; click **Grid view** to switch back.
      *在“房源中心”点“列表视图”——显示表格，操作按钮与卡片相同（相册管理、QR、公开页面）；刷新页面后仍是列表视图；点“网格视图”切回。*

## 4. Offers, deals, commission
- [ ] **Transactions → Add Offer** for a client on a listing.
- [ ] **Counter** (enter an amount), then **Accept** → a deal is created, the listing shows *In Contract*,
      and closing-checklist tasks appear in **Tasks**.
- [ ] In **Pipeline**, move the deal to **Closed** → the listing shows *Sold* and a commission appears in **Finance**.
- [ ] Agent clicks **Request payout**; a manager approves it in **Finance** → agent is notified.

## 5. Appointments & dashboard
- [ ] Schedule a showing for later today with a location — the time shown matches what you entered.
- [ ] Confirm / complete / cancel it from the list.
- [ ] **Dashboard** shows today's appointments, overdue tasks and leads needing follow-up.

## 6. AI assistant
- [ ] **Marketing** shows the AI assistant marked **In development** with its buttons disabled (not part of this pilot).

## 7. Permissions
- [ ] An agent only sees their own clients and deals; a manager sees the whole brokerage.
- [ ] Two separate brokerages never see each other's clients, deals or documents.

## 8. Security settings / 安全设置
- [ ] **Settings → Security** (as a firm admin): change the minimum password length to 12 and require a special character, save, then invite a teammate — a short or plain password on the invitation page is refused with a clear message.
      *设置 → 安全（公司管理员）：把最短密码长度改成 12 并要求特殊字符，保存后邀请一位同事——邀请页里过短或没有特殊字符的密码会被拒绝并给出清楚的提示。*
- [ ] Set the session timeout to 15 minutes, sign in, wait 16 minutes and click anything — you are sent back to sign in. Set it back to 24 hours afterwards.
      *把会话时长设成 15 分钟，登录后等 16 分钟再点任何地方——会被送回登录页。测完请改回 24 小时。*
- [ ] **Send Reset Link** emails a real reset link; after resetting the password, a session that was open on another device is signed out (with “sign out on password change” on).
      *“发送重置链接”会发出真实的重置邮件；重设密码后，另一台设备上已打开的会话会被退出（开启“改密码后退出”时）。*
- [ ] A manager or agent sees the security rules but cannot save changes.
      *经理和经纪人能看到安全规则，但不能保存修改。*
- [ ] **Sign in with Google** (once the Google client ID is configured): on the sign-in page click the Google button and choose the Google account that uses your CRM email — you land in your own account (not a new brokerage). Sign out and sign in with Google again — it goes straight in. With 2FA on, Google sign-in still asks for the 6-digit code.
      *用 Google 登录（配置 Google 客户端 ID 之后）：在登录页点 Google 按钮，选择与 CRM 邮箱相同的 Google 账号——进入的是你原来的账号（不会新建公司）。退出后再用 Google 登录——直接进入。开启两步验证时，用 Google 登录也会要求输入 6 位验证码。*
- [ ] On the sign-in page click **Forgot password**, enter your email — the reset email arrives (in the language you chose) from noreply@notify.apexzone.xyz; its button opens the new site's reset page and lets you set a new password.
      *在登录页点“忘记密码”，输入邮箱——会收到 noreply@notify.apexzone.xyz 发来的重置邮件（语言与所选一致）；点按钮打开新网站的重置页面并能设置新密码。*
- [ ] Dashboard → **New lead** opens the add-client form. Pipeline → **List view** shows a table (change a stage there) and **Board view** goes back; **New deal** opens a form without leaving the page. New appointment: pick the date from the calendar and the time from the dropdown — typing a date is not possible.
      *工作台 → “新增线索”打开新增客户表单。交易漏斗 → “列表视图”显示表格（可在表格里改阶段），“看板视图”切回；“新建交易”不离开本页直接弹出表单。新建日程：日期从日历选、时间从下拉列表选，不能手工输入日期。*
- [ ] Appointments → **Sync with Google Calendar** → **Create my calendar link** → add it in Google Calendar (Other calendars → + → From URL). Your appointments appear in Google Calendar (allow a few hours for updates). **Turn off this link** stops it.
      *日程安排 → “与 Google 日历同步” → “生成我的日历链接” → 在 Google 日历里添加（其他日历 → + → 通过网址添加）。你的日程会出现在 Google 日历里（更新可能要几小时）。“停用这个链接”后不再更新。*
- [ ] Appointments → **Sync with Google Calendar** → **Connect Google Calendar** → approve in Google. Back on Appointments you see "Google Calendar connected"; create an appointment and it appears in Google Calendar within seconds; change its time, then cancel it — Google follows. **Disconnect** stops it.
      *日程安排 → “与 Google 日历同步” → “连接 Google 日历” → 在 Google 页面授权。回到日程安排显示“已连接 Google 日历”；新建一个日程，几秒内出现在 Google 日历；改时间、再取消——Google 日历同步变化。“断开连接”后停止同步。*
- [ ] Two agents in one brokerage: agent A submits an offer on agent B's listing. A cannot accept it (only withdraw); B counters; A can then accept the counter and the deal opens.
      *同一公司的两位经纪人：A 对 B 的房源提交报价。A 不能自己接受（只能撤回）；B 还价后，A 可以接受还价，交易随即建立。*
- [ ] Close a deal as the agent, then try to change its status or commission rate: refused. As a manager, move it back: the unpaid commission disappears and the listing is for sale again.
      *用经纪人账号把交易改为已成交，再改状态或佣金比例：被拒绝。用经理账号改回：未发放的佣金消失，房源恢复在售。*
- [ ] Sign-up page shows the Terms of Service and Privacy Policy links in all four languages; the enquiry form on a public listing shows who receives the details.
      *注册页在四种语言下都显示服务条款和隐私政策链接；公开房源的咨询表单显示信息会交给谁。*
- [ ] Signed out, open the home page footer links **Privacy Policy** and **Terms of Service** — both open without signing in and follow the language switcher.
      *未登录时，点首页底部的“隐私政策”和“服务条款”——不用登录就能打开，并随语言切换。*
- [ ] Settings → Security shows **Google account: Linked**; click **Unlink**, then link it again with the Google button there.
      *“设置 → 安全”显示“Google 账号：已关联”；点“取消关联”，再用那里的 Google 按钮重新关联。*
- [ ] **Login alerts** (on by default): sign in from a different browser or your phone — you receive a "New sign-in to your account" email with the device, IP and time. Signing in again from the same browser sends nothing. Turn the switch off and the alert stops.
      *登录提醒（默认开启）：换一个浏览器或用手机登录，会收到“你的账号有新的登录”邮件，写明设备、IP 和时间；同一浏览器再次登录不会发送。关闭开关后不再提醒。*
- [ ] **Two-factor authentication**: Settings → Security → Set up, scan the QR code with an authenticator app, enter the code — 10 recovery codes are shown. Sign out and back in: after the password you are asked for the 6-digit code. A wrong code is refused; a recovery code works once.
      *两步验证：设置 → 安全 → 设置，用验证器 App 扫码并输入验证码，会显示 10 个恢复码。退出后重新登录：输完密码会要求输入 6 位验证码；错误的验证码会被拒绝，恢复码只能用一次。*
- [ ] Turning 2FA off asks for your password and a code. A firm admin sees **Reset 2FA** next to a teammate who has it on (Team & Roles).
      *关闭两步验证需要输入密码和验证码。公司管理员在“团队与角色”里，会在已开启两步验证的同事旁边看到“重置两步验证”。*
- [ ] **IP whitelist** (firm admin): the row shows "Your current IP". Enter only another address (e.g. `203.0.113.7`) and save — refused, because it would lock you out. Click **Add my IP**, save — accepted. Sign in from another network (e.g. a phone on mobile data) — refused with "contact your administrator". Clear the list and save afterwards.
      *IP 白名单（公司管理员）：这一行会显示“你当前的 IP”。只填一个别的地址（如 `203.0.113.7`）并保存——会被拒绝，因为会把自己锁在外面。点“添加我的 IP”再保存——成功。用另一个网络（如手机流量）登录——被拒绝并提示联系管理员。测完把名单清空并保存。*

## 9. Settings: CRM, Properties, Finance, Appointments, Documents / 设置：CRM、房源、财务、预约、文档
- [ ] **Settings → CRM** (firm admin): make *Email* a required field, save, then add a client without an email — it is refused with a clear message; the add form shows a red asterisk on Email. Set the client limit to 1 and try adding a second open client as an agent — refused.
      *设置 → CRM（公司管理员）：把“邮箱”设为必填并保存，再添加没有邮箱的客户——会被拒绝并给出提示，表单里邮箱带红色星号。把客户上限设为 1，用经纪人账号再加第二个在跟进的客户——会被拒绝。*
- [ ] Turn on “agents can see all clients”: an agent sees everyone's clients but can only edit their own.
      *打开“经纪人可查看全部客户”：经纪人能看到所有客户，但只能修改自己的。*
- [ ] **Settings → Properties**: require 3 photos before Active. A new listing starts as *Coming soon*; upload 3 photos, then **Set Active** works. Set a photo limit of 3 — a fourth photo is refused. Set “managers only” — an agent cannot add a listing.
      *设置 → 房源：设为“上架前至少 3 张照片”。新房源先是“即将上市”；传满 3 张后“设为在售”可用。把每个房源照片上限设为 3，第四张会被拒绝。设为“仅经理可新建”，经纪人无法添加房源。*
- [ ] **Settings → Appointments**: turn on “prevent double booking” and book two overlapping showings — a confirmation asks whether to book anyway. Turn off weekends — the week view shows Monday to Friday. Set workday hours — the week and day views follow them.
      *设置 → 预约：打开“禁止重复预约”，预约两个时间重叠的看房——会弹出确认是否仍要预约。关闭周末后，周视图只显示周一到周五。设置工作时间后，周视图和日视图按此显示。*
- [ ] **Settings → Documents**: allow PDF only and 1 MB. In **Documents**, a Word file or a bigger file is refused with a clear message; the upload box lists the rules.
      *设置 → 文档：只允许 PDF，上限 1 MB。在“文档”里上传 Word 文件或超过 1 MB 的文件会被拒绝并给出提示；上传框会列出规则。*
- [ ] **Settings → Finance**: turn off “agents see colleagues' gross” — an agent's leaderboard shows “—” for others, while a manager still sees all amounts. Change the fiscal-year start month — year-to-date figures change.
      *设置 → 财务：关闭“经纪人可看同事佣金总额”——经纪人的排行榜里他人显示“—”，经理仍可见全部金额。修改财年起始月份，“年初至今”数字随之变化。*
- [ ] Personal preferences (any user) — default client type/stage, compact list, hide budget, default listing status, default appointment length, auto-confirm, hide leaderboard / dashboard income — apply on the matching pages and only for that user.
      *个人偏好（任何用户）：默认客户类型和阶段、紧凑列表、隐藏预算、新房源默认状态、预约默认时长、自动确认、隐藏排行榜和仪表盘收入——在对应页面生效，且只影响本人。*
- [ ] Marketing and Integrations still show **Coming soon**; there is no Access Control section. A manager or agent sees the company rules but cannot save them.
      *营销、集成仍显示“即将推出”；已没有“访问控制”栏目。经理和经纪人能看到公司规则，但不能保存。*

## 9. Language / 语言
- [ ] Open `/zh-CN`, `/zh-TW` and `/es` directly (not signed in): each opens in its language right away, with the browser tab title in that language. Switch the language in the top bar: the address changes to that language's page and the choice is remembered (open `/` afterwards and you land on the page of the language you chose; choose English to stay on `/`).
      *未登录时直接打开 `/zh-CN`、`/zh-TW`、`/es`：每个页面一打开就是对应语言，浏览器标签页标题也是。在顶栏切换语言：地址变成该语言的页面，并记住选择（之后打开 `/` 会进入所选语言的首页；选英文则留在 `/`）。*
- [ ] On `/zh-CN`, click **隐私政策** in the footer: it opens `/zh-CN/privacy` in Chinese. Switch the language at the top of the page to Español: the address becomes `/es/privacy`. Then open `/terms`: you land on `/es/terms`. The sign-up page's terms and privacy links also open the current language's version.
      *在 `/zh-CN` 页面底部点“隐私政策”：打开 `/zh-CN/privacy`，是中文。在页面顶部把语言切到 Español：地址变成 `/es/privacy`。再打开 `/terms`：会进入 `/es/terms`。注册页上的服务条款和隐私政策链接也会打开当前语言的版本。*
- [ ] In a browser set to Chinese or Spanish, with no saved choice (private window), open `/`: a small prompt at the bottom offers the page in that language; it can be closed and nothing redirects by itself.
      *浏览器语言设为中文或西语、没有保存过选择（无痕窗口）时打开 `/`：页面底部出现一个切换到该语言的小提示，可以关掉，不会自动跳转。*
- [ ] Choose **Español** on the login page, sign in, then request a password reset and invite a teammate — both emails arrive in Spanish.
      *在登录页选 Español，登录后申请重置密码、邀请一位同事——两封邮件都是西班牙语。*
- [ ] Switch the language in the top bar to 简体中文, then create an appointment — the new notification is in Chinese. Switch to 繁體中文 and check again.
      *在顶栏把语言切到简体中文，再创建一个预约——新通知是中文的；切到繁體中文再看一次。*
- [ ] Sign out, clear the browser's site data (or use another browser), sign in again — the interface opens in the language you used last.
      *退出登录，清除浏览器网站数据（或换一个浏览器），再登录——界面会使用你上次用的语言。*
- [ ] In Español, open **Settings** and click through every section, then the **Dashboard** action cards and the **Marketing** AI skills — no English is left (place names and brand names excepted).
      *切到西班牙语，逐个点开“设置”的每个栏目，再看仪表盘的待办卡片和营销页的 AI 技能——不应再有英文（地名和品牌名除外）。*
- [ ] Switch the language and open the notification bell — existing notifications, including ones created before the switch, are shown in the new language.
      *切换语言后打开右上角的通知铃铛——已有的通知（包括切换前生成的旧通知）都改用新语言显示。*
- [ ] In 简体中文, sign in with a wrong password, then try to save a client without a first name — both error messages are in Chinese. Repeat in Español.
      *切到简体中文，用错误的密码登录，再试着保存一个没填名字的客户——两条错误提示都是中文；切到西班牙语再试一次。*

## 10. Open house / 开放日
- [ ] On **Listings**, click **QR** on a listing — a printable sign opens with a large QR code; print it (or save as PDF) and scan it with a phone.
      *在“房源”页点某个房源的 QR——会打开可打印的签到海报；打印（或存为 PDF）后用手机扫码。*
- [ ] An **old** link still works: open `/public-listings/<listing id>?openhouse=1` (the format of QR codes printed before 1.4.3) — it lands on the same listing with the open-house form. Signed out, the listing and the sign page show no internal sidebar and do not ask you to sign in.
      *旧链接仍然可用：打开 `/public-listings/<房源 id>?openhouse=1`（1.4.3 之前打印的二维码就是这种格式）——会进入同一个房源并显示开放日签到表单。未登录时，房源页和签到海报都没有内部侧栏，也不会要求登录。*
- [ ] On the sign-in form, try to submit without ticking "agree to be contacted" — it is refused. Tick it, answer the questions and submit.
      *在签到表单里不勾“同意被联系”直接提交——无法提交；勾选并填写问题后提交。*
- [ ] The visitor appears in **CRM** with source "Open House", the budget filled in and the answers in the notes; a "follow up within 24 hours" task appears for the listing agent.
      *访客出现在客户列表，来源为“开放日”，预算已填，回答在备注里；挂牌经纪人收到“24 小时内跟进”的任务。*

## 11. Deal details / 交易详情
- [ ] On **Transactions**, click a deal card — a panel opens with key dates, commission and the closing checklist. Change the closing date and save; the "in N days" label updates.
      *在“交易”页点一张交易卡片——会打开详情面板（关键日期、佣金、过户清单）。修改过户日期并保存，“还有 N 天”随之更新。*
- [ ] Pick a co-agent with a 40% share, then move the deal to **Closed** — **Finance** shows two commissions (60% and 40% of the agent side, each after the firm split).
      *选一位合作经纪人并设 40% 分成，再把交易移到“已成交”——财务页出现两条佣金（经纪人一方的 60% 和 40%，各自扣除公司分成）。*
- [ ] Close a deal at $3,333.67 with a 3% commission and a 50% co-agent share — the commissions are $50.01 and $50.00 before the firm split, adding up to exactly $100.01.
      *用 $3,333.67 成交、佣金比例 3%、合作经纪人 50%——扣除公司分成前的佣金是 $50.01 和 $50.00，相加正好 $100.01。*
- [ ] Tick a checklist task that is yours — it is marked done. Tasks assigned to someone else cannot be ticked.
      *勾选属于自己的清单任务——标记为完成；分配给别人的任务不能勾选。*

- [ ] As a manager, click **Checklist template** on **Transactions**, remove a few tasks, add "Book the moving elevator" at -7 days from closing, save, then open a new deal with a closing date — its checklist is exactly your list, with the elevator task due a week before closing. Click **Restore standard** afterwards.
      *用经理账号在“交易”页点“过户清单模板”，删掉几项，添加“预约搬家电梯”（相对过户日 -7 天）并保存，再新开一个有过户日期的交易——它的清单正好是你的清单，电梯任务在过户前一周到期。测完点“恢复标准清单”。*
- [ ] An agent does not see the **Checklist template** button.
      *经纪人看不到“过户清单模板”按钮。*
- [ ] Switch your language to 简体中文 (standard checklist, no custom template) and open a new deal — its closing tasks are in Chinese. Open **Checklist template** in Español — the standard list is in Spanish.
      *把语言切到简体中文（使用标准清单、没有自定义模板），新开一个交易——过户任务是中文的；切到西班牙语打开“过户清单模板”——标准清单是西班牙语。*

## 12. Goals & performance / 目标与业绩
- [ ] On the **Dashboard**, the commission card says "No annual goal set yet". Click **Set goal**, enter an amount — the bar and percentage reflect your paid commission against that goal.
      *仪表盘的佣金卡片显示“尚未设定年度目标”。点“设定目标”填一个金额——进度条和百分比按已发放佣金与目标对比显示。*
- [ ] **Reports → Performance** shows lead sources with conversion, deals closed, volume and average time to close; a manager also sees the agent comparison. **Export to Excel (CSV)** opens in Excel with Chinese text intact.
      *报表 → 业绩 显示线索来源及转化率、成交笔数、总额和平均成交周期；经理还能看到经纪人对比。“导出到 Excel（CSV）”用 Excel 打开时中文不乱码。*

- [ ] **Billing (only after Stripe is switched on, in Stripe test mode first):** each member buys their own plan on **Upgrade** — on return that member is Pro right away and colleagues are unchanged. **Manage billing** opens Stripe's page; switch to Elite there and revenue projections unlock for that member only; cancel and the member is back on Core. An attorney / lender / title account sees "Your role does not need a paid plan".
      *账单（仅在开通 Stripe 之后，先用 Stripe 测试模式）：每位成员在“升级”页为自己购买套餐——返回后本人立即是 Pro，同事不变。“管理账单”打开 Stripe 页面；在那里换成 Elite，只有本人解锁收入预测；取消后本人回到 Core。律师 / 贷款方 / 产权公司账号看到“你的角色不需要付费套餐”。*
- [ ] **Team rules (after `BILLING_START_DATE` is set):** a solo free account works normally but cannot invite an agent until it has a paid plan (it can still invite an attorney). A newly joined agent without a plan is sent to **Upgrade** and can use nothing else until paying. A team that existed before the start date keeps working, and **Upgrade** shows the date by which each member must choose a plan (30 days).
      *团队规则（设置 `BILLING_START_DATE` 之后）：单人免费账号正常使用，但要先有付费套餐才能邀请经纪人（仍可邀请律师）。新加入、还没有套餐的经纪人会被带到“升级”页，付费前不能使用其他功能。收费开始前就存在的团队可以继续使用，“升级”页会显示每位成员必须选好套餐的日期（30 天）。*
- [ ] **Brokerage pays for the team (Stripe test mode):** as firm admin, on **Upgrade → Pay for your team** choose Pro and pay — every internal member is Pro at once and sees "Your plan is paid by your brokerage"; the attorney stays free. Set one member to Elite: only that member gets revenue projections and the Stripe invoice shows one Elite seat. Invite a new agent: they are Pro on joining and the seat count goes up; deactivate one: it goes down. A member who was paying for themselves has that subscription cancelled in Stripe. Cancel in **Manage company billing**: members return to Core.
      *公司为团队付费（Stripe 测试模式）：用公司管理员在“升级 → 为团队付费”选择 Pro 并付款——所有内部成员立即是 Pro，并看到“你的套餐由公司支付”；律师仍然免费。把一位成员设为 Elite：只有他能看收入预测，Stripe 账单上出现一个 Elite 席位。邀请一位新经纪人：加入即为 Pro，席位数加一；停用一位：席位数减一。原来自己付费的成员，个人订阅在 Stripe 里被取消。在“管理公司账单”里取消：成员回到 Core。*
- [ ] **Daily seat reconciliation (Stripe test mode):** with a brokerage paying for its team, change a seat quantity by hand in the Stripe dashboard (or cancel the subscription there with webhooks paused), then restart the API (the check runs about 30 seconds after every start, then once a day). The server log shows `[billing-reconcile] … corrected`, the Stripe subscription again shows one seat per internal member at each level, and after a cancellation the members are back on their own plans.
      *每日席位对账（Stripe 测试模式）：公司代付时，在 Stripe 后台手动改席位数量（或暂停 webhook 后在那里取消订阅），然后重启 API（每次启动约 30 秒后核对一次，之后每天一次）。服务器日志出现 `[billing-reconcile] … corrected`，Stripe 订阅重新变成每位内部成员按各自档位一个席位；取消订阅的，成员回到各自的套餐。*
- [ ] **Reminders before the deadline (after `BILLING_START_DATE` is set):** a member of an existing team who has no plan sees a banner on every page ("N days left: from <date>, each member of your team needs a paid plan") with a **Choose a plan** link; the banner is not shown on **Upgrade** itself, to solo users, or to members whose brokerage pays. They receive an email at 14, 7, 3 and 1 days left and one when the grace period ends, each only once and in their own language.
      *到期前提醒（设置 `BILLING_START_DATE` 之后）：老团队里还没有套餐的成员，在每个页面顶部看到横幅（“还剩 N 天：从 <日期> 起，团队里的每位成员都需要付费套餐”）和“选择套餐”链接；“升级”页本身、单人用户、公司代付的成员不显示横幅。他们会在还剩 14、7、3、1 天时各收到一封邮件，宽限期结束时再收到一封，每封只发一次，使用本人的语言。*
- [ ] **Free Elite trial:** sign up a new brokerage (email, or Google with a new address) — the account is Elite at once, every page shows "Free Elite trial: N days left (until <date>)", **Finance → projections** opens, and **Upgrade** explains the trial and still lets you buy Pro or Elite. Invite an agent: they are Elite too; an attorney stays free. An existing brokerage shows no trial. After 14 days (or with `TRIAL_DAYS` set low on a test server) everyone is back on the plan they pay for and the banner is gone.
      *Elite 免费试用：新注册一家公司（邮箱注册，或用新邮箱 Google 登录）——账号立即是 Elite，每个页面顶部显示“Elite 免费试用：还剩 N 天（到 <日期>）”，“财务 → 收益预测”可以打开，“升级”页说明试用并且仍可购买 Pro 或 Elite。邀请一位经纪人：对方也是 Elite；律师仍然免费。老公司不显示试用。14 天后（或在测试服务器上把 `TRIAL_DAYS` 设小）所有人回到自己付费的套餐，横幅消失。*
- [ ] **Trial-ending emails:** at 3 days and 1 day before the trial ends, the brokerage's admins and managers each get one email in their own language with the end date and a link to **Upgrade**; agents get none, and each email is sent once. No email goes out when everybody already pays for Elite.
      *试用到期提醒邮件：试用还剩 3 天和 1 天时，公司的管理员和经理各收到一封邮件（使用本人的语言），写明到期日并附“升级”页链接；经纪人不会收到，每封只发一次。全员都已付费 Elite 时不发。*
- [ ] **Volume discount (Stripe test mode):** as firm admin open **Upgrade → Pay for your team** — the box explains the tiers (10% from 5 members, 15% from 25, custom price from 50) and says how many more members reach the next tier. With 5+ internal members, the Stripe checkout shows the 10% discount; add or deactivate members across 5 / 25 and the subscription's coupon changes accordingly (check in the Stripe dashboard). A coupon you add by hand in Stripe (negotiated price) stays untouched.
      *阶梯折扣（Stripe 测试模式）：用公司管理员打开“升级 → 为团队付费”——提示框说明阶梯（5 人起 10%、25 人起 15%、50 人及以上单独报价），并显示再加几人可到下一档。内部成员 5 人以上时，Stripe 结账页显示 10% 折扣；增减成员跨过 5 / 25 人时，订阅上的优惠券随之变化（在 Stripe 后台核对）。在 Stripe 里手工加的优惠券（谈好的价格）不会被改动。*
- [ ] **Shared document packages (Elite):** on **Documents**, tick one or two documents → **Share N selected** → set a title, turn on the confidentiality agreement and paste some text → **Create link** → **Copy link**. Open the link in a private window: the title, message and document names show, the email and agreement are asked first, then each PDF page appears with your email as a faint diagonal watermark and no download button. Back on **Documents → Shared packages** the link shows 1 view. **Revoke** it: the private window now says the link is not available. A Core / Pro account sees the upgrade prompt instead of the form.
      *分享资料包（Elite）：在“文档”页勾选一两份文档 →“分享所选的 N 份”→ 填标题、打开保密协议并粘贴一段文字 →“生成链接”→“复制链接”。用无痕窗口打开链接：能看到标题、留言和文档名单，先要求填邮箱、同意协议，然后逐页显示 PDF，页面上有你邮箱的浅色斜向水印，没有下载按钮。回到“文档 → 已分享的资料包”，这条链接显示查看 1 次。点“撤销”：无痕窗口里再打开就提示链接无法使用。Core / Pro 账号看到的是升级提示，而不是表单。*
- [ ] **Shared package tracking:** open a share link in a private window and read page 1 for about 30 seconds, then scroll to page 2 for a while and close the tab. You get one in-app notification "Shared package opened" (not one per view). On **Documents → Shared packages → Details** the view shows the email, the time, the total duration and a bar per page roughly matching the time you spent.
      *资料包查看追踪：用无痕窗口打开分享链接，在第 1 页停留约 30 秒，再滚到第 2 页停留一会儿，然后关掉标签页。你会收到一条站内通知“资料包已被打开”（不会每次查看都通知）。在“文档 → 已分享的资料包 → 详情”里，这次查看显示邮箱、时间、总时长，以及每页一根条形，长短大致符合你停留的时间。*
- [ ] **Storage limit:** the **Documents** page shows "Storage used: X MB of Y MB" under the title, and the number grows after an upload and shrinks after a delete. On a test server with `UPLOAD_QUOTA_MB=1`, uploading a 2 MB file is refused with "Your brokerage has used all of its file storage". **Settings → Integrations** no longer has API key fields.
      *存储上限：“文档”页标题下显示“已用存储：X MB，共 Y MB”，上传后数字变大，删除后变小。在测试服务器上设 `UPLOAD_QUOTA_MB=1`，上传 2 MB 的文件会被拒绝并提示“贵公司的文件存储空间已用完”。“设置 → 集成”里不再有 API 密钥输入框。*

Report problems with: the page, what you clicked, what you expected, what happened, and a screenshot.
