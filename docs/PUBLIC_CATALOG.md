# 首页公开资料目录

首页「抢先看」下方的 AI 实战军火库读取 `GET /member-api/public-catalog`，展示 `public.member_packs` 中 `published = true` 的全部资料包。

- 公开接口只返回白名单字段：`id`、`slug`、`title`、`category`、`description`、`format`、`pack_date`、`featured`、`is_free`、`sort_order`、`updated_at`。不返回任何交付链接。升级过的资料包另外返回 `pack_version` 和 `pack_updated_on`。
- 前端根据公开介绍提取内容标签。新增、修改或下架资料包后，刷新首页即可生效。
- 原有 4 套免费体验包的公开链接保留在 `index.html` 的 `pc-free-data` 中，仅当接口仍将该包标记为免费时显示。不要把会员专属链接写入这里。
- 会员资料包的领取链接仍只由会员接口在验证有效会员身份后返回。

## 升级已有资料包（版本标记）

- 升级已有资料包时，一律按原来的 `slug` 更新那一行，**不要用 `packs_sql.py --add`**。`--add` 只用于全新的资料包：它按标题生成 slug，标题一变就会多出一套重复的资料，还会覆盖首发日期和排序。
- 每次升级的更新单都会带上版本号和更新日期，分别写入 `member_packs.pack_version`（格式如 `v2.0`）和 `pack_updated_on`（如 `2026-12-29`）。两项必须一起填，或者一起留空。
- 填好后，首页卡片、详情弹窗和会员区卡片会显示「v2.0 · 2026-12-29 更新」。没有版本的资料包不显示任何新内容。
- `pack_date` 保留首发日期，`sort_order` 和 `created_at` 也不要改，排序保持不变。
- 这两个字段是公开的。更新单内容和核心 Prompt 不要提交到仓库。

```sql
update public.member_packs
   set pack_version = 'v2.0', pack_updated_on = '2026-12-29', updated_at = now()
 where slug = 'pack-原来的slug'
returning slug, title, pack_date, pack_version, pack_updated_on;
```

确认只返回 1 行。标题、介绍、交付链接在同一条 `update` 里按需修改；工具标签、3 步用法和核心 Prompt 按同一个 `slug` 更新 `public.member_pack_guides`。

## 测试

```sh
deno run -A tests/members/public_catalog_test.mjs
LIVE=1 deno run -A tests/members/public_catalog_test.mjs
node tests/members/public_catalog_e2e_test.mjs
deno run -A tests/members/pack_version_test.mjs
node tests/members/pack_version_db_test.mjs
node tests/members/pack_version_e2e_test.mjs
```
