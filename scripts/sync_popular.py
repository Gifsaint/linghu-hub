#!/usr/bin/env python3
"""Refresh the 最受欢迎 list (YT_POPULAR markers in index.html) with current public view counts.

Candidates are the videos already on the page: the latest wall plus the current popular list. A new hit
passes through the latest wall first, so it is picked up before it ages out. A video whose page cannot be
read keeps its previous figure; if most pages fail, nothing is written.
"""
from __future__ import annotations

import html
import re
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

INDEX = Path(__file__).resolve().parent.parent / "index.html"
START = "<!-- YT_POPULAR_START (scripts/sync_popular.py) -->"
END = "<!-- YT_POPULAR_END -->"
KEEP = 12
MIN_SECONDS = 180
# Kept whatever their rank, so the 内容生产工作流 card leads to a video about making videos.
PINNED = ("iUEuyUtEUAY",)
CARD = re.compile(r'<a class="vcard[^"]*"([^>]*)href="https://www\.youtube\.com/watch\?v=([\w-]{11})".*?</a>', re.S)


def parse(page: str) -> dict[str, dict]:
    found: dict[str, dict] = {}
    for attrs, vid, *_ in CARD.findall(page):
        block = re.search(r'watch\?v=' + re.escape(vid) + r'".*?</a>', page, re.S).group(0)
        title = re.search(r'<h3 class="vtitle">(.*?)</h3>', block, re.S)
        views = re.search(r'data-views="(\d+)"', attrs)
        item = found.setdefault(vid, {"id": vid, "title": "", "views": 0})
        item["title"] = item["title"] or (html.unescape(title.group(1).strip()) if title else "")
        item["views"] = max(item["views"], int(views.group(1)) if views else 0)
    return found


def fetch(vid: str) -> dict | None:
    req = urllib.request.Request("https://www.youtube.com/watch?v=" + vid,
                                 headers={"User-Agent": "Mozilla/5.0", "Accept-Language": "en"})
    try:
        page = urllib.request.urlopen(req, timeout=20).read().decode("utf-8", "ignore")
    except OSError:
        return None
    pick = lambda p: (re.search(p, page) or [None, None])[1]
    views, seconds = pick(r'"viewCount":"(\d+)"'), pick(r'"lengthSeconds":"(\d+)"')
    if not views or not seconds:
        return None
    status = pick(r'"playabilityStatus":\{"status":"(\w+)"')
    return {"views": int(views), "seconds": int(seconds), "public": status == "OK"}


def render(v: dict) -> str:
    m, s = divmod(v["seconds"], 60)
    return f'''        <a class="vcard" data-views="{v["views"]}" href="https://www.youtube.com/watch?v={v["id"]}" target="_blank" rel="noopener noreferrer">
          <div class="thumb-wrap">
            <img class="thumb" src="https://i.ytimg.com/vi/{v["id"]}/hqdefault.jpg" alt="" loading="lazy" width="480" height="360" />
            <span class="duration">{m}:{s:02d}</span>
            <span class="play" aria-hidden="true">▶</span>
          </div>
          <h3 class="vtitle">{html.escape(v["title"], quote=False)}</h3>
        </a>'''


def main() -> int:
    page = INDEX.read_text(encoding="utf-8")
    if START not in page or END not in page:
        print("ERROR: YT_POPULAR markers missing", file=sys.stderr)
        return 1
    videos = parse(page)
    with ThreadPoolExecutor(4) as pool:
        results = dict(zip(videos, pool.map(fetch, videos)))
    ok = {k: v for k, v in results.items() if v}
    if len(ok) < len(videos) * 0.7:
        print(f"ERROR: only {len(ok)}/{len(videos)} video pages could be read; keeping the list", file=sys.stderr)
        return 1
    ranked = sorted(({**videos[k], **v} for k, v in ok.items() if v["public"] and v["seconds"] >= MIN_SECONDS),
                    key=lambda v: -v["views"])
    ranked = [v for i, v in enumerate(ranked) if i < KEEP or v["id"] in PINNED]
    if len(ranked) < 6:
        print("ERROR: fewer than 6 videos; keeping the list", file=sys.stderr)
        return 1
    i, j = page.index(START) + len(START), page.index(END)
    INDEX.write_text(page[:i] + "\n" + "\n".join(map(render, ranked)) + "\n        " + page[j:], encoding="utf-8")
    print(f"popular={len(ranked)} top={ranked[0]['id']} views={ranked[0]['views']}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
