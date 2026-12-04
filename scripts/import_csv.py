#!/usr/bin/env python3
"""
Import a full Letterboxd data export (diary.csv or watched.csv) into data/movies.json.
Export your archive from https://letterboxd.com/settings/data/ and unzip it, then run:
    python scripts/import_csv.py path/to/diary.csv
"""

from __future__ import annotations

import argparse
import csv
import json
import re
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
MOVIES_FILE = ROOT_DIR / "data" / "movies.json"


def make_slug(title: str, year: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", f"{title}-{year}".lower()).strip("-") or "untitled"


def main() -> None:
    parser = argparse.ArgumentParser(description="Merge Letterboxd CSV export into data/movies.json")
    parser.add_argument("csv_path", help="Path to diary.csv or watched.csv from Letterboxd export")
    args = parser.parse_args()

    payload = {"profile": {"username": "pinar_eldemir", "displayName": "Pınar Eldemir"}, "movies": [], "lists": []}
    if MOVIES_FILE.exists():
        payload = json.loads(MOVIES_FILE.read_text(encoding="utf-8"))

    by_id = {m["id"]: m for m in payload.get("movies", [])}
    added = 0

    with open(args.csv_path, encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            title = (row.get("Name") or "").strip()
            if not title:
                continue
            year_raw = (row.get("Year") or "").strip()
            watched_date = (row.get("Watched Date") or row.get("Date") or "").strip()
            uri = (row.get("Letterboxd URI") or "").strip()
            rating_raw = (row.get("Rating") or "").strip()
            rewatch = (row.get("Rewatch") or "").strip().lower() == "yes"
            slug = make_slug(title, year_raw)
            entry_id = f"{slug}__{watched_date}" if watched_date else slug

            if entry_id in by_id:
                continue

            by_id[entry_id] = {
                "id": entry_id,
                "slug": slug,
                "title": title,
                "year": int(year_raw) if year_raw.isdigit() else None,
                "watchedDate": watched_date,
                "pubDate": "",
                "rating": float(rating_raw) if rating_raw else None,
                "liked": False,
                "rewatch": rewatch,
                "poster": "",
                "letterboxdUrl": uri,
                "tmdbId": None,
                "letterboxdReview": "",
            }
            added += 1

    merged = sorted(
        by_id.values(),
        key=lambda m: (m.get("watchedDate") or "", m.get("pubDate") or ""),
        reverse=True,
    )
    payload["movies"] = merged
    payload["count"] = len(merged)
    MOVIES_FILE.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Imported {added} additional films. Total archive size: {payload['count']}.")


if __name__ == "__main__":
    main()
