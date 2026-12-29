#!/usr/bin/env python3
"""Generate SQL to add / update member packs in Supabase.

The pack links must NOT be committed to the public repo, so this script reads a local
file and writes a .sql file next to it (outside the repo). Paste that SQL into the
Supabase SQL editor.

Usage:
  # First import: all packs from the member vault HTML the buyers received
  python3 scripts/members/packs_sql.py --vault ~/linghu-member-vault.html --out ~/member-packs-seed.sql

  # Add one new pack later. Never use --add to upgrade an existing pack;
  # update it by its original slug instead (see docs/PUBLIC_CATALOG.md).
  python3 scripts/members/packs_sql.py --add --title "新资料包标题" --category "AI 智能体与工具" \
      --desc "一句话介绍" --folder "https://drive.google.com/drive/folders/..." \
      --zip "https://drive.google.com/file/d/.../view" --date 2026-12-30 --out ~/new-pack.sql

Re-running is safe: rows are upserted by slug (derived from the title).
"""
import argparse, datetime, hashlib, html, json, os, re, sys

def slugify(title):
    return "pack-" + hashlib.sha1(title.strip().encode("utf-8")).hexdigest()[:12]

def q(v):
    if v is None or v == "":
        return "null"
    if isinstance(v, bool):
        return "true" if v else "false"
    if isinstance(v, int):
        return str(v)
    return "'" + str(v).replace("'", "''") + "'"

def parse_vault(path):
    s = open(path, encoding="utf-8").read()
    m = re.search(r'<script[^>]*id="vault-data"[^>]*>(.*?)</script>', s, re.S)
    if not m:
        sys.exit("Could not find the pack data in " + path)
    return json.loads(m.group(1))

def upsert(rows):
    out = ["-- member packs upsert (keep this file private: it contains member Drive links)", "begin;"]
    n = len(rows)
    for i, r in enumerate(rows):
        out.append(
            "insert into public.member_packs (slug,title,category,description,format,pack_date,featured,is_free,sort_order,folder_url,zip_url) values ("
            + ",".join([q(r["slug"]), q(r["title"]), q(r["category"]), q(r.get("description", "")), q(r.get("format", "")),
                        q(r["date"]) + "::date", q(bool(r.get("featured"))), q(bool(r.get("free"))), q(int(r.get("sort_order", n - i))),
                        q(r.get("folder")), q(r.get("zip"))])
            + ") on conflict (slug) do update set title=excluded.title, category=excluded.category, description=excluded.description,"
              " format=excluded.format, pack_date=excluded.pack_date, featured=excluded.featured, is_free=excluded.is_free,"
              " sort_order=excluded.sort_order, folder_url=excluded.folder_url, zip_url=excluded.zip_url, updated_at=now();")
    out.append("commit;")
    return "\n".join(out) + "\n"

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--vault"); ap.add_argument("--out", required=True)
    ap.add_argument("--add", action="store_true")
    ap.add_argument("--title"); ap.add_argument("--category", default="其他"); ap.add_argument("--desc", default="")
    ap.add_argument("--folder"); ap.add_argument("--zip"); ap.add_argument("--format", default="")
    ap.add_argument("--date", default=datetime.date.today().isoformat()); ap.add_argument("--featured", action="store_true")
    a = ap.parse_args()
    out = os.path.abspath(os.path.expanduser(a.out))
    repo = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
    if out.startswith(repo + os.sep):
        sys.exit("Refusing to write inside the public repo. Choose --out outside " + repo)
    rows = []
    if a.add:
        if not a.title or not (a.folder or a.zip):
            sys.exit("--add needs --title and at least one of --folder / --zip")
        fmt = a.format or ("文件夹 + ZIP" if a.folder and a.zip else "文件夹" if a.folder else "ZIP")
        rows.append(dict(slug=slugify(a.title), title=a.title, category=a.category, description=a.desc, format=fmt,
                         date=a.date, featured=a.featured, folder=a.folder, zip=a.zip, sort_order=1000))
    else:
        if not a.vault:
            sys.exit("need --vault or --add")
        data = parse_vault(os.path.expanduser(a.vault))
        for r in data:
            title = r.get("t") or r.get("title")
            fmt = r.get("fmt") or ""
            if not fmt:
                fmt = ("文件夹 + ZIP" if r.get("folder") and r.get("zip") else "文件夹" if r.get("folder") else "ZIP") + ((" · " + r["zs"]) if r.get("zs") else "")
            rows.append(dict(slug=slugify(title), title=title, category=r.get("c") or r.get("category") or "其他",
                             description=r.get("d") or "", format=fmt, date=r.get("date") or datetime.date.today().isoformat(),
                             featured=bool(r.get("f")), free=bool(r.get("free")), folder=r.get("folder"), zip=r.get("zip")))
    open(out, "w", encoding="utf-8").write(upsert(rows))
    print(f"wrote {len(rows)} pack(s) to {out}")

if __name__ == "__main__":
    main()
