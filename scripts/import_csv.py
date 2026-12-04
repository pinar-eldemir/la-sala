#!/usr/bin/env python3
"""
Import a full Letterboxd data export (.zip or .csv) into data/movies.json.
Supports the official ZIP from https://letterboxd.com/settings/data/
(merging diary.csv, watched.csv, ratings.csv, reviews.csv, and likes/films.csv)
while preserving high-res posters and metadata already synced via RSS.

Usage:
    python scripts/import_csv.py path/to/letterboxd-export.zip
    python scripts/import_csv.py path/to/diary.csv
"""

from __future__ import annotations

import argparse
import csv
import io
import json
import re
import zipfile
from datetime import datetime, timezone
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
MOVIES_FILE = ROOT_DIR / "data" / "movies.json"


def make_slug(title: str, year: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", f"{title}-{year}".lower()).strip("-") or "untitled"


def key_for(title: str, year: str | int | None) -> tuple[str, str]:
    return (title.strip().lower(), str(year or "").strip())


def read_csv_from_zip(zf: zipfile.ZipFile, name: str) -> list[dict[str, str]]:
    if name not in zf.namelist():
        return []
    raw = zf.read(name).decode("utf-8-sig", errors="replace")
    return list(csv.DictReader(io.StringIO(raw)))


def import_zip(zip_path: Path, payload: dict) -> tuple[dict, dict[str, int]]:
    existing = payload.get("movies", [])
    by_key_existing: dict[tuple[str, str], list[dict]] = {}
    for m in existing:
        k = key_for(m.get("title", ""), m.get("year"))
        by_key_existing.setdefault(k, []).append(m)

    with zipfile.ZipFile(zip_path) as zf:
        diary_rows = read_csv_from_zip(zf, "diary.csv")
        watched_rows = read_csv_from_zip(zf, "watched.csv")
        rating_rows = read_csv_from_zip(zf, "ratings.csv")
        review_rows = read_csv_from_zip(zf, "reviews.csv")
        liked_rows = read_csv_from_zip(zf, "likes/films.csv")

    # Lookup maps by (title_lower, year)
    ratings_map: dict[tuple[str, str], float] = {}
    for r in rating_rows:
        k = key_for(r.get("Name", ""), r.get("Year", ""))
        if r.get("Rating"):
            try:
                ratings_map[k] = float(r["Rating"])
            except ValueError:
                pass

    liked_set: set[tuple[str, str]] = {
        key_for(r.get("Name", ""), r.get("Year", "")) for r in liked_rows if r.get("Name")
    }

    reviews_map: dict[tuple[str, str], str] = {}
    for r in review_rows:
        k = key_for(r.get("Name", ""), r.get("Year", ""))
        txt = (r.get("Review") or "").strip()
        if txt:
            reviews_map[k] = txt

    # Start from existing RSS entries (preserving their exact RSS posters & slugs)
    merged: list[dict] = list(existing)
    seen_exact: set[tuple[str, str, str]] = set()
    seen_title_year: set[tuple[str, str]] = set()

    for m in merged:
        k = key_for(m.get("title", ""), m.get("year"))
        seen_title_year.add(k)
        seen_exact.add((k[0], k[1], (m.get("watchedDate") or "").strip()))
        # Backfill liked, rating, review from ZIP if missing on RSS item
        if k in liked_set:
            m["liked"] = True
        if m.get("rating") is None and k in ratings_map:
            m["rating"] = ratings_map[k]
        if not m.get("letterboxdReview") and k in reviews_map:
            m["letterboxdReview"] = reviews_map[k]

    added_diary = 0
    for row in diary_rows:
        title = (row.get("Name") or "").strip()
        if not title:
            continue
        year_raw = (row.get("Year") or "").strip()
        watched_date = (row.get("Watched Date") or row.get("Date") or "").strip()
        k = key_for(title, year_raw)
        exact = (k[0], k[1], watched_date)
        if exact in seen_exact:
            continue

        # Reuse poster if we already have this film from RSS
        poster = ""
        if k in by_key_existing:
            for prev in by_key_existing[k]:
                if prev.get("poster"):
                    poster = prev["poster"]
                    break

        slug = make_slug(title, year_raw)
        entry_id = f"{slug}__{watched_date}" if watched_date else slug
        rating_raw = (row.get("Rating") or "").strip()
        rating = float(rating_raw) if rating_raw else ratings_map.get(k)

        merged.append(
            {
                "id": entry_id,
                "slug": slug,
                "title": title,
                "year": int(year_raw) if year_raw.isdigit() else None,
                "watchedDate": watched_date,
                "pubDate": "",
                "rating": rating,
                "liked": k in liked_set,
                "rewatch": (row.get("Rewatch") or "").strip().lower() == "yes",
                "poster": poster,
                "letterboxdUrl": (row.get("Letterboxd URI") or "").strip(),
                "tmdbId": None,
                "letterboxdReview": reviews_map.get(k, ""),
            }
        )
        seen_exact.add(exact)
        seen_title_year.add(k)
        added_diary += 1

    added_watched = 0
    for row in watched_rows:
        title = (row.get("Name") or "").strip()
        if not title:
            continue
        year_raw = (row.get("Year") or "").strip()
        k = key_for(title, year_raw)
        if k in seen_title_year:
            continue

        logged_date = (row.get("Date") or "").strip()
        slug = make_slug(title, year_raw)
        entry_id = f"{slug}__{logged_date}" if logged_date else slug

        merged.append(
            {
                "id": entry_id,
                "slug": slug,
                "title": title,
                "year": int(year_raw) if year_raw.isdigit() else None,
                "watchedDate": logged_date,
                "pubDate": "",
                "rating": ratings_map.get(k),
                "liked": k in liked_set,
                "rewatch": False,
                "poster": "",
                "letterboxdUrl": (row.get("Letterboxd URI") or "").strip(),
                "tmdbId": None,
                "letterboxdReview": reviews_map.get(k, ""),
            }
        )
        seen_title_year.add(k)
        added_watched += 1

    merged.sort(
        key=lambda m: (m.get("watchedDate") or "", m.get("pubDate") or ""),
        reverse=True,
    )

    payload["movies"] = merged
    payload["count"] = len(merged)
    payload.setdefault("profile", {})["syncedAt"] = datetime.now(timezone.utc).isoformat()
    return payload, {
        "diary_added": added_diary,
        "watched_added": added_watched,
        "reviews_found": len(reviews_map),
        "likes_found": len(liked_set),
        "total": len(merged),
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Merge Letterboxd ZIP or CSV export into data/movies.json")
    parser.add_argument("export_path", help="Path to letterboxd-*.zip or diary.csv/watched.csv")
    args = parser.parse_args()

    payload = {
        "profile": {"username": "pinar_eldemir", "displayName": "Pınar Eldemir"},
        "movies": [],
        "lists": [],
    }
    if MOVIES_FILE.exists():
        payload = json.loads(MOVIES_FILE.read_text(encoding="utf-8"))

    path = Path(args.export_path)
    if path.suffix.lower() == ".zip":
        payload, stats = import_zip(path, payload)
        MOVIES_FILE.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(
            f"Imported from ZIP: +{stats['diary_added']} diary entries, "
            f"+{stats['watched_added']} watched-only films, "
            f"{stats['reviews_found']} reviews, {stats['likes_found']} likes. "
            f"Total archive: {stats['total']} films."
        )
    else:
        by_id = {m["id"]: m for m in payload.get("movies", [])}
        added = 0
        with open(path, encoding="utf-8-sig", newline="") as f:
            for row in csv.DictReader(f):
                title = (row.get("Name") or "").strip()
                if not title:
                    continue
                year_raw = (row.get("Year") or "").strip()
                watched_date = (row.get("Watched Date") or row.get("Date") or "").strip()
                slug = make_slug(title, year_raw)
                entry_id = f"{slug}__{watched_date}" if watched_date else slug
                if entry_id in by_id:
                    continue
                rating_raw = (row.get("Rating") or "").strip()
                by_id[entry_id] = {
                    "id": entry_id,
                    "slug": slug,
                    "title": title,
                    "year": int(year_raw) if year_raw.isdigit() else None,
                    "watchedDate": watched_date,
                    "pubDate": "",
                    "rating": float(rating_raw) if rating_raw else None,
                    "liked": False,
                    "rewatch": (row.get("Rewatch") or "").strip().lower() == "yes",
                    "poster": "",
                    "letterboxdUrl": (row.get("Letterboxd URI") or "").strip(),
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
        print(f"Imported {added} films from CSV. Total archive: {payload['count']}.")


if __name__ == "__main__":
    main()
