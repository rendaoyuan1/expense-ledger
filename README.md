# 日常消费台账（云同步版）

网页放在 GitHub Pages，账户、消费记录和私有附件由 Supabase 提供。只要有网络，手机和电脑打开同一个网址、使用同一个邮箱登录，就会同步到同一份记录。

## 配置一次云端

1. 在 Supabase 创建一个项目。
2. 在项目 SQL Editor 执行 cloud-schema.sql。
3. 在 Supabase 的 Connect 对话框或 Project Settings → API Keys 中复制 Project URL 和 Publishable key（一般以 `sb_publishable_` 开头），填入 cloud-config.js 的 url 和 key。旧项目可能仍显示 `anon` key。
4. 在 Supabase Authentication → URL Configuration 中，将 Site URL 和 Redirect URLs 添加为最终网页地址。登录使用邮箱 magic link。
5. 将 index.html、cloud.js、cloud-config.js 提交到一个单独的 GitHub 仓库，然后在 Settings → Pages 开启部署。cloud-schema.sql 仅用于 Supabase 数据库设置，不需要放进公开网站。

GitHub Free 下 GitHub Pages 需要公开仓库，所以网页源代码和公开客户端 key 会对外可见；消费记录和附件保存在 Supabase 私有项目中，并由登录和行级权限控制。不要把消费数据、截图或账单文件提交到 GitHub。若要保持代码仓库私有，可使用支持私有仓库 Pages 的套餐或其他静态网站托管。

cloud-config.js 只能放公开 publishable/anon key。不要把 service_role/secret key 放进网页或 GitHub。

首次登录建议使用创建 Supabase 项目时的同一个邮箱。Supabase 默认邮件服务只向项目团队成员发邮件，并限制发送频率；如需使用其他邮箱或频繁登录，需要配置自己的 SMTP。

## 数据与附件

每条消费记录和支付截图/PDF 都需要登录后访问。cloud-schema.sql 启用数据库行级安全策略，限制用户只能读写自己的记录；receipts 附件桶保持私有，网页用短时签名链接查看附件。

原网页本机浏览器里若已有记录，首次登录时会询问是否将这些记录和附件导入云端，并保留原有报销状态。若暂不导入，会退出云端登录并保留本机记录，之后可以再登录导入。

每日、分类和报销清单的金额按币种分别汇总，不会把不同币种直接相加。近 7 天图表按消费笔数显示。

## 导出

HTML 报销清单可打印或另存为 PDF；CSV 可交给财务；JSON 备份包含附件内容。

