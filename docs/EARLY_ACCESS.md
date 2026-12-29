# 会员抢先看（Early Access）

所有有效的网站会员（月付、年付、创始终身会员及站长授权会员）都可以在会员中心顶部观看抢先看视频，并同时领取当期交付资料包和置顶整理。网站会员与 YouTube 频道会员相互独立。

公开首页只显示上锁的预告。没有正在抢先看的视频时，首页显示会员权益介绍，会员中心显示专区已开启的提示。

## 发布一期

1. 把成片**另传一条** YouTube 视频，设为「不公开」（Unlisted）。原来的正式视频继续按「YouTube 会员先看 → 定时公开」发布。
2. 准备当期单独的交付资料包链接。只分享当期资料包，不要分享对外分享的总目录。
3. 在 Supabase 项目 `linghu-hub-members` 的 Table Editor 中，向 `early_access_videos` 新增一行；也可以在 SQL Editor 执行下面的语句。直接写入数据库，**不要把不公开视频链接、会员资料包链接或置顶全文提交到这个公开的 GitHub 仓库**。

```sql
insert into public.early_access_videos
  (slug, title, subtitle, thumbnail_url, scheduled_public_at,
   unlisted_youtube_url, delivery_pack_title, delivery_pack_url, pinned_comment)
values
  ('episode-2026-12-29',
   '本期标题',
   '给首页访客看的公开简介',
   null,
   '2026-12-29 18:00:00+08',
   '替换为不公开的 YouTube 链接',
   '领取当期交付资料包',
   '替换为当期交付资料包链接',
   '替换为当期置顶整理全文');
```

保存后刷新首页和会员中心即可，不需要重新部署网站。

## 字段与下架

- 公开字段：`title`、`subtitle`、`thumbnail_url`、`scheduled_public_at`、`status`、`delivery_pack_title`，以及记录标识 `id`、`slug`。这些字段不要写入私密内容。
- `thumbnail_url` 可留空，或填写独立的 HTTPS 封面图片。不要使用不公开视频的 YouTube 缩略图地址，因为其中包含视频 ID；接口会自动隐藏这类缩略图。
- `scheduled_public_at` 请带上 `+08`，页面统一按 UTC+8 显示。
- `sort_order` 数值越大越靠前；相同时新创建的在前。
- 默认 `status = 'early_access'`、`is_active = true`。会员区只显示同时满足这两个条件的视频。
- 到了 `scheduled_public_at`，公开首页会自动不再显示这一期的上锁预告；会员中心照常显示。数据库里的状态不会自动改变，正式公开后仍要把该行的 `status` 改为 `public`；需要隐藏时改为 `archived`，或把 `is_active` 设为 `false`。
- 公开时间推迟时，要同时改 `scheduled_public_at`，否则首页会提前撤下预告。
- 不公开链接本身仍可被拿到链接的人转发；网站只负责不向非会员返回这些链接。

## 安全

`public.early_access_videos` 启用了 RLS，`anon` 和 `authenticated` 没有任何直接读写权限。
`GET /member-api/early-access-teaser` 只返回公开预告字段。完整内容只由 `member-api` 在确认有效会员身份后返回。
