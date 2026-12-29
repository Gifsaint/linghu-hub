#!/usr/bin/env python3
"""Write assets/membership-stats.js (founding seats left, buyer rating) from the public Gumroad page.

Uses only what any visitor can see; no token. On any problem the file is left as it is, and the website
stops showing the figures once they are 14 days old.
"""
from __future__ import annotations

import datetime as dt
import html
import json
import re
import sys
import urllib.request
from pathlib import Path

URL = "https://gifsaint.gumroad.com/l/xaeolo"
OUT = Path(__file__).resolve().parent.parent / "assets" / "membership-stats.js"


def main() -> int:
    try:
        req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0"})
        page = urllib.request.urlopen(req, timeout=30).read().decode("utf-8")
        product = json.loads(html.unescape(re.search(r'data-page="([^"]+)"', page).group(1)))["props"]["product"]
        left, ratings = product["quantity_remaining"], product["ratings"]
        stats = {
            "asOf": dt.datetime.now(dt.timezone(dt.timedelta(hours=8))).date().isoformat(),
            "lifetimeLeft": left if isinstance(left, int) else None,
            "rating": float(ratings["average"]),
            "ratingCount": int(ratings["count"]),
        }
    except Exception as exc:  # noqa: BLE001
        print(f"ERROR: {exc}; keeping {OUT.name}", file=sys.stderr)
        return 1
    OUT.write_text("// Written by scripts/sync_gumroad.py from the public Gumroad product page. Do not edit by hand.\n"
                   f"window.LINGHU_STATS = {json.dumps(stats)};\n", encoding="utf-8")
    print(stats)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
