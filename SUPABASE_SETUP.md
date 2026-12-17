# Supabase 项目创建与网页配置

照下面步骤创建项目。数据库密码只在 Supabase 创建时使用，不要发给我，也不要写进网页。

## 1. 创建项目

1. 登录 Supabase Dashboard。没有账号时先注册并验证邮箱。
2. 选择 **New project**，选择或新建一个 Organization。
3. 项目名可填 `expense-ledger`。设置一个强数据库密码并自行保管。
4. 选择离你常用地点较近的 Region，然后创建项目，等它显示可用。

## 2. 创建数据库表和私有附件桶

1. 打开项目的 **SQL Editor**，新建一个查询。
2. 打开本目录的 `cloud-schema.sql`，复制全文并粘贴到查询窗口。
3. 点击 **Run**。成功后会创建消费记录表、用户隔离策略和私有 `receipts` 附件桶。

不要跳过这一步。网页里的公开 key 只有在行级安全策略生效后，才能按预期限制数据访问。

## 3. 取网页需要的公开配置

1. 在项目顶部 **Connect** 对话框，或 **Project Settings → API Keys** 页面找到 **Project URL** 和 **Publishable key**。
2. 新项目的 Publishable key 通常以 `sb_publishable_` 开头。若旧项目只有 `anon` key，也可以用它。
3. 把这两个值发给 Codex，由我写入 `cloud-config.js` 并继续发布网站。不要发数据库密码、`sb_secret_`、`service_role` 或任何 Secret key。

## 4. 登录邮箱与发布回跳地址

网页用邮箱登录链接。先用创建 Supabase 项目时的团队邮箱测试。Supabase 默认邮件服务仅向项目团队成员发送邮件，目前每个项目每小时最多发送 2 封；若要用其他邮箱或增加发送量，需要配置自有 SMTP 服务。

等网站发布后，再到 **Authentication → URL Configuration**，把最终 Pages 网址加入 Site URL 和 Redirect URLs。我会在发布时给你具体网址。

## 5. 免费项目可用性

Supabase Free 项目若连续一周数据库活动不足，可能自动暂停；之后可以在 Dashboard 恢复。若你需要保证一直在线，再决定是否使用不会因低活跃自动暂停的套餐。

