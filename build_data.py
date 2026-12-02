#!/usr/bin/env python3
"""azooKey辞書検索スペースの app.db から、GitHub Pages 静的版のデータを書き出す。

出力（data/ 配下）:
  dict-00.txt, dict-01.txt, ...  読みヘッダ行（タブなし）＋
                                 エントリ行「表記<TAB>lcid<TAB>rcid<TAB>mid<TAB>score」
                                 読み順・score降順。シャードは読み境界でのみ分割。
  proposals.json                 hotfix 追加提案イシュー
  pos.json                       IPADIC 品詞表（元のスペースの posmap.ts から）
  manifest.json                  件数・上流情報・シャード一覧

使い方: python3 build_data.py [app.db のパス]
"""
import json
import re
import sqlite3
import sys
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = HERE / "data"
DEFAULT_DB = Path.home() / "workspace/ts-spaces/azookeyci-shu-jian-suo/app.db"
POSMAP = Path.home() / "workspace/ts-spaces/azookeyci-shu-jian-suo/server/src/posmap.ts"
SHARD_TARGET = 3_500_000  # 1シャードの目安バイト数


def iso_from_ms(ms):
    if not ms:
        return None
    return datetime.fromtimestamp(ms / 1000, tz=timezone.utc).isoformat().replace("+00:00", "Z")


def main() -> None:
    db_path = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_DB
    DATA.mkdir(parents=True, exist_ok=True)
    for old in DATA.glob("dict-*.txt"):
        old.unlink()

    con = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True)
    cur = con.cursor()

    meta_cols = [r[1] for r in cur.execute("PRAGMA table_info(dict_meta)")]
    meta = dict(zip(meta_cols, cur.execute("SELECT * FROM dict_meta WHERE id=1").fetchone()))
    hotfix = dict(zip(
        [r[1] for r in cur.execute("PRAGMA table_info(hotfix_meta)")],
        cur.execute("SELECT * FROM hotfix_meta WHERE id=1").fetchone(),
    ))

    # --- 辞書本体をシャード書き出し ---
    rows = cur.execute(
        "SELECT ruby, word, lcid, rcid, mid, score FROM dict_entries ORDER BY ruby, score DESC"
    )
    shards = []
    buf: list[str] = []
    buf_bytes = 0
    cur_ruby = None
    entry_count = 0
    ruby_count = 0

    def flush():
        nonlocal buf, buf_bytes
        if not buf:
            return
        name = f"dict-{len(shards):02d}.txt"
        (DATA / name).write_text("".join(buf), encoding="utf-8")
        shards.append(name)
        buf = []
        buf_bytes = 0

    for ruby, word, lcid, rcid, mid, score in rows:
        if ruby != cur_ruby:
            # シャードは読みの途中で割らない
            if buf and buf_bytes >= SHARD_TARGET:
                flush()
            line = ruby + "\n"
            buf.append(line)
            buf_bytes += len(line.encode())
            cur_ruby = ruby
            ruby_count += 1
        line = f"{word}\t{lcid}\t{rcid}\t{mid}\t{score:.4f}\n"
        buf.append(line)
        buf_bytes += len(line.encode())
        entry_count += 1
    flush()

    # --- 追加提案 ---
    issues = cur.execute(
        "SELECT number, title, word, ruby, state, url, created_at, updated_at "
        "FROM hotfix_issues ORDER BY updated_at DESC"
    ).fetchall()
    proposals = [
        {
            "number": n, "title": t, "word": w, "ruby": r, "state": s,
            "url": u, "createdAt": ca, "updatedAt": ua,
        }
        for (n, t, w, r, s, u, ca, ua) in issues
    ]
    (DATA / "proposals.json").write_text(
        json.dumps(proposals, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )

    # --- 品詞表 ---
    src = POSMAP.read_text(encoding="utf-8")
    m = re.search(r"POS_BY_ID: readonly string\[\] = (\[.*?\]);", src, re.S)
    pos = json.loads(m.group(1))
    (DATA / "pos.json").write_text(
        json.dumps(pos, ensure_ascii=False, separators=(",", ":")), encoding="utf-8"
    )

    manifest = {
        "entryCount": entry_count,
        "rubyCount": ruby_count,
        "upstreamSha": meta.get("upstream_sha"),
        "upstreamRef": meta.get("upstream_ref"),
        "upstreamRefKind": meta.get("upstream_ref_kind"),
        "upstreamUpdatedAt": meta.get("upstream_updated_at"),
        "importedAt": iso_from_ms(meta.get("imported_at")),
        "proposalCount": hotfix.get("issue_count") or len(proposals),
        "proposalOpenCount": hotfix.get("open_count") or 0,
        "hotfixSyncedAt": iso_from_ms(hotfix.get("last_synced_at")),
        "generatedAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "shards": shards,
    }
    (DATA / "manifest.json").write_text(
        json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8"
    )
    print(f"entries={entry_count} rubys={ruby_count} shards={len(shards)} proposals={len(proposals)} pos={len(pos)}")
    print("manifest:", json.dumps(manifest, ensure_ascii=False))


if __name__ == "__main__":
    main()
