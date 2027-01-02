# 买家自助开通（购买邮箱 + Gumroad 授权码）

新买家付款后，不用等人工发激活链接：在会员登录页点「刚买完会员？用授权码马上开通」，填购买邮箱、授权码（License key），设置密码，直接进入资料库。

**默认关闭。** 没有打开开关时，登录页和现有流程与以前完全一样。会员权限、价格、资格规则都没有改动。

直达网址：`members/#license`，打开就展开授权码表格（给 Gumroad 商品内容页的按钮用）。开关关着时就是普通登录页。

首页和登录页的说明写的是授权码流程（激活链接仍然有效）。如果长期关掉开关，登录页的授权码入口会消失，要把这些说明一起改回。

## 怎么判定

- 向 Gumroad 的公开接口 `/v2/licenses/verify` 核对授权码，不增加使用次数，也不需要 `GUMROAD_ACCESS_TOKEN`。
- 授权码有效、购买邮箱一致，才能设置密码。退款、拒付、争议中、已到期的都不行；已取消但付费期没结束的可以。
- 邮箱已经设置过密码时，授权码不能覆盖旧密码。忘记密码仍由令狐发重置链接。
- 老会员到期后重新购买，或升级为终身：用新的授权码在同一处提交，会员资格会更新，密码不变，页面提示用原来的密码登录。
- 有多个授权码时，任何一个有效就算有效；其中一个暂时核对不了，不会因为另一个旧的已到期就关闭。
- 开通成功后，这个邮箱还没用过的激活链接全部失效。
- 令狐停用或封锁的会员不能用授权码重新开通。
- 同一网络地址或同一邮箱，每小时最多失败 10 次。所有不匹配都返回同一句话，不透露谁买过。
- 开通后每 6 小时在会员访问时重新核对。Gumroad 暂时连不上时保留原状态，最多 72 小时。

授权码存放在 `member_licenses`（只有后端能读），用于以后重新核对，不会返回给浏览器。数据库不需要改动。

## 上线步骤（顺序不能换）

1. **Supabase Auth 设置**：Authentication → Sign In / Providers，关闭「Allow new users to sign up」，并确认「Confirm email」是开启的。会员账号只由后端建立，不受影响。
2. **部署后端**：先下载线上现有的 `member-api` 源码存一份，和 `main` 对一下，再部署新版 `member-api`（连同 `_shared/`），先不加开关，Verify JWT 保持现在的设置（开启）。用现在的线上页面检查登录、激活链接、资料库都正常。出问题就把存下来的旧源码重新部署。
3. **Gumroad**：在 `rsidll` 和 `xaeolo` 两个商品的 Content 页插入 License key。编辑时能看到各自的 product_id。旧买家也会得到授权码。商品有多个版本或等级时，每个版本都要插入。
4. **Supabase SQL Editor**：把两个 product_id 写入 `member_settings`（语句见 `MEMBER_AREA_SETUP.md` 第 6 步），并确认 `member_licenses` 表存在。
5. **合并前端**。此时页面看不到新入口。
6. **打开开关**：开关在 `member_settings` 的 `self_activation_enabled`（迁移 `20270102000100_self_activation_switch.sql`），只有后端能读。在 SQL Editor 执行下面这句，立即生效，登录页会出现新入口，不用重新部署。

   ```sql
   update public.member_settings set value = 'true' where key = 'self_activation_enabled';
   ```
7. **真实试一次**：令狐登录自己的 Gumroad 账号购买自己的商品（付款页如果显示要收钱，先停下核对），用得到的授权码走完整个流程，用完删除测试会员。
8. 确认可用后，再把首页的付款说明改成「付款后用授权码马上开通」。

关闭：把同一句里的 `'true'` 改成 `'false'` 再执行，入口立即消失。已经开通的会员继续用邮箱和密码登录。

## 测试

- `deno run -A tests/members/self_activation_api_test.mjs`
- `deno run -A tests/members/password_e2e_test.mjs`（包含手机上的完整开通流程）
