# 资料包工具标签、3 步用法与核心 Prompt

数据存放在 `public.member_pack_guides`，按 `slug` 对应 `public.member_packs`。

- `tool_tags`（最多 8 个）和 `usage_steps`（3 条或留空）是公开内容，显示在首页目录和会员区。含链接的公开文字会被接口过滤。
- `core_prompt` 和 `prompt_hint` 只在有效会员登录后由 `member-api` 的 `library` 返回。唯一例外是 `is_free = true` 的资料包，首页也会显示复制按钮。留空则不显示按钮。
- 不要把会员 Prompt 提交到这个公开仓库。新增或修改内容请在 Supabase Table Editor 或 SQL Editor 中操作，保存后刷新即可。
- 复制成功会记录 GA4 事件 `copy_core_prompt`（参数 `pack_id` 为资料包 slug）。会员区只在复制时加载 GA，不发送页面浏览。

## 升级已有资料包

升级已有资料包时，按原来的 `slug` 更新 `member_packs` 和 `member_pack_guides`，不要用 `packs_sql.py --add`。每次的更新单都会带上版本号（`pack_version`）和更新日期（`pack_updated_on`），首发日期 `pack_date` 和排序不变。详见 [PUBLIC_CATALOG.md](PUBLIC_CATALOG.md)。

## 上线

合并前需要重新部署 `member-api` Edge Function（包含 `supabase/functions/_shared/` 下的全部文件，保持 `verify_jwt = true`）。旧版接口下前端照常工作，只是不显示新内容。

## 安全

该表启用并强制 RLS，`anon` 和 `authenticated` 没有任何权限，只有 `member-api` 读取。公开接口不会从数据库读取上锁资料包的 Prompt。

## 测试

```sh
deno run -A tests/members/pack_guide_test.mjs
LIVE=1 deno run -A tests/members/pack_guide_test.mjs
node tests/members/pack_guide_db_test.mjs
node tests/members/pack_guide_e2e_test.mjs
```
