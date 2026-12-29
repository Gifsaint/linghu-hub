# 买家自助开通（购买邮箱 + Gumroad 授权码）

新买家付款后，不用等人工发激活链接：在会员登录页点「刚买完会员？用授权码马上开通」，填购买邮箱、授权码（License key），设置密码，直接进入资料库。

**默认关闭。** 没有打开开关时，登录页和现有流程与以前完全一样。会员权限、价格、资格规则都没有改动。

## 怎么判定

- 向 Gumroad 的公开接口 `/v2/licenses/verify` 核对授权码，不增加使用次数，也不需要 `GUMROAD_ACCESS_TOKEN`。
- 授权码有效、购买邮箱一致，才能设置密码。退款、拒付、争议中、已到期的都不行；已取消但付费期没结束的可以。
- 邮箱已经设置过密码时，授权码不能覆盖旧密码。忘记密码仍由令狐发重置链接。
- 令狐停用或封锁的会员不能用授权码重新开通。
- 同一网络地址或同一邮箱，每小时最多失败 10 次。所有不匹配都返回同一句话，不透露谁买过。
- 开通后每 6 小时在会员访问时重新核对。Gumroad 暂时连不上时保留原状态，最多 72 小时。

授权码存放在 `member_licenses`（只有后端能读），用于以后重新核对，不会返回给浏览器。数据库不需要改动。

## 上线步骤（顺序不能换）

1. **Gumroad**：在 `rsidll` 和 `xaeolo` 两个商品的 Content 页插入 License key。编辑时能看到各自的 product_id。旧买家也会得到授权码。
2. **Supabase SQL Editor**：把两个 product_id 写入 `member_settings`（语句见 `MEMBER_AREA_SETUP.md` 第 6 步），并确认 `member_licenses` 表存在。
3. **先部署后端**：部署新版 `member-api`（连同 `_shared/`），先不加开关。用现在的线上页面检查登录、激活链接、资料库都正常。出问题就回滚到上一版本。
4. **再合并前端**。此时页面看不到新入口。
5. **打开开关**：在 Edge Functions → Secrets 添加 `SELF_ACTIVATION_ENABLED` = `true`。登录页会出现新入口。
6. **真实试一次**：用一笔测试购买走完整个流程，用完删除测试会员。
7. 确认可用后，再把首页的付款说明改成「付款后用授权码马上开通」。

关闭：删除 `SELF_ACTIVATION_ENABLED`，入口立即消失。已经开通的会员继续用邮箱和密码登录。

## 测试

- `deno run -A tests/members/self_activation_api_test.mjs`
- `deno run -A tests/members/password_e2e_test.mjs`（包含手机上的完整开通流程）
