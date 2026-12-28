# 首页公开资料目录

首页「抢先看」下方的 AI 实战军火库读取 `GET /member-api/public-catalog`，展示 `public.member_packs` 中 `published = true` 的全部资料包。

- 公开接口只返回白名单字段：`id`、`slug`、`title`、`category`、`description`、`format`、`pack_date`、`featured`、`is_free`、`sort_order`、`updated_at`。不返回任何交付链接。
- 前端根据公开介绍提取内容标签。新增、修改或下架资料包后，刷新首页即可生效。
- 原有 4 套免费体验包的公开链接保留在 `index.html` 的 `pc-free-data` 中，仅当接口仍将该包标记为免费时显示。不要把会员专属链接写入这里。
- 会员资料包的领取链接仍只由会员接口在验证有效会员身份后返回。

## 测试

```sh
deno run -A tests/members/public_catalog_test.mjs
LIVE=1 deno run -A tests/members/public_catalog_test.mjs
node tests/members/public_catalog_e2e_test.mjs
```
