#!/usr/bin/env python3
"""
Sync watched films and curated lists from a public Letterboxd RSS feed
into data/movies.json, preserving historical entries that scroll off the
50-item RSS window.

Usage:
    python scripts/sync_letterboxd.py
    python scripts/sync_letterboxd.py --username pinar_eldemir
    python scripts/sync_letterboxd.py --local-xml path/to/feed.xml
"""

from __future__ import annotations

import argparse
import html
import json
import re
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path

NS = {
    "letterboxd": "https://letterboxd.com",
    "tmdb": "https://themoviedb.org",
    "dc": "http://purl.org/dc/elements/1.1/",
}

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
MOVIES_FILE = DATA_DIR / "movies.json"


def fetch_rss(username: str) -> bytes:
    url = f"https://letterboxd.com/{username}/rss/"
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": "CinemaJournalSync/1.0 (+https://github.com/pinar-eldemir)"
        },
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return resp.read()


def extract_poster(desc_html: str) -> str:
    match = re.search(r'<img[^>]+src="([^"]+)"', desc_html or "")
    return match.group(1) if match else ""


def extract_review_text(desc_html: str) -> str:
    if not desc_html:
        return ""
    # Remove poster paragraph
    cleaned = re.sub(r"<p>\s*<img[^>]*>\s*</p>", "", desc_html, flags=re.I)
    # Remove default "Watched on ..." line that Letterboxd inserts when there's no review
    cleaned = re.sub(r"<p>\s*Watched on [^<]+</p>", "", cleaned, flags=re.I)
    cleaned = re.sub(r"<p>\s*<em>This review may contain spoilers\.</em>\s*</p>", "", cleaned, flags=re.I)
    # Convert paragraphs to newlines
    paragraphs = re.findall(r"<p>(.*?)</p>", cleaned, flags=re.I | re.S)
    if paragraphs:
        text = "\n\n".join(
            html.unescape(re.sub(r"<[^>]+>", "", p)).strip()
            for p in paragraphs
            if re.sub(r"<[^>]+>", "", p).strip()
        )
    else:
        text = html.unescape(re.sub(r"<[^>]+>", "", cleaned)).strip()
    return text


def extract_list_items(desc_html: str) -> tuple[str, list[dict[str, str]]]:
    summary_match = re.search(r"<p>(.*?)</p>", desc_html or "", flags=re.I | re.S)
    summary = (
        html.unescape(re.sub(r"<[^>]+>", "", summary_match.group(1))).strip()
        if summary_match
        else ""
    )
    films = []
    for href, title in re.findall(
        r'<li>\s*<a[^>]+href="([^"]+)"[^>]*>(.*?)</a>\s*</li>',
        desc_html or "",
        flags=re.I | re.S,
    ):
        films.append({"title": html.unescape(title).strip(), "url": href})
    return summary, films


def make_slug(link: str, title: str, year: str) -> str:
    m = re.search(r"/film/([^/]+)/", link or "")
    if m:
        return m.group(1)
    base = re.sub(r"[^a-z0-9]+", "-", f"{title}-{year}".lower()).strip("-")
    return base or "untitled"


def parse_rss(xml_bytes: bytes, username: str) -> tuple[list[dict], list[dict], dict]:
    root = ET.fromstring(xml_bytes)
    channel = root.find("channel")
    if channel is None:
        raise ValueError("Invalid RSS XML: missing <channel>")

    profile = {
        "username": username,
        "displayName": (channel.findtext("title") or "").replace("Letterboxd - ", "").strip()
        or username,
        "profileUrl": channel.findtext("link") or f"https://letterboxd.com/{username}/",
        "syncedAt": datetime.now(timezone.utc).isoformat(),
    }

    movies: list[dict] = []
    lists: list[dict] = []

    for item in channel.findall("item"):
        film_title = item.findtext("letterboxd:filmTitle", namespaces=NS)
        link = (item.findtext("link") or "").strip()
        guid = (item.findtext("guid") or link).strip()
        desc = item.findtext("description") or ""
        pub_date = (item.findtext("pubDate") or "").strip()

        if film_title:
            film_year = (item.findtext("letterboxd:filmYear", namespaces=NS) or "").strip()
            rating_raw = item.findtext("letterboxd:memberRating", namespaces=NS)
            rating = float(rating_raw) if rating_raw else None
            liked = (item.findtext("letterboxd:memberLike", namespaces=NS) or "No").strip().lower() == "yes"
            rewatch = (item.findtext("letterboxd:rewatch", namespaces=NS) or "No").strip().lower() == "yes"
            watched_date = (item.findtext("letterboxd:watchedDate", namespaces=NS) or "").strip()
            tmdb_id = (item.findtext("tmdb:movieId", namespaces=NS) or "").strip()

            slug = make_slug(link, film_title, film_year)
            entry_id = f"{slug}__{watched_date}" if watched_date else guid

            movies.append(
                {
                    "id": entry_id,
                    "slug": slug,
                    "title": film_title.strip(),
                    "year": int(film_year) if film_year.isdigit() else None,
                    "watchedDate": watched_date,
                    "pubDate": pub_date,
                    "rating": rating,
                    "liked": liked,
                    "rewatch": rewatch,
                    "poster": extract_poster(desc),
                    "letterboxdUrl": link,
                    "tmdbId": tmdb_id or None,
                    "letterboxdReview": extract_review_text(desc),
                }
            )
        elif "/list/" in link:
            summary, list_films = extract_list_items(desc)
            lists.append(
                {
                    "title": (item.findtext("title") or "Untitled List").strip(),
                    "url": link,
                    "summary": summary,
                    "sampleFilms": list_films[:12],
                    "totalSampled": len(list_films),
                }
            )

    return movies, lists, profile


def merge_and_save(movies: list[dict], lists: list[dict], profile: dict) -> dict:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    existing_movies: dict[str, dict] = {}
    existing_lists: list[dict] = []

    if MOVIES_FILE.exists():
        try:
            old = json.loads(MOVIES_FILE.read_text(encoding="utf-8"))
            for m in old.get("movies", []):
                existing_movies[m["id"]] = m
            existing_lists = old.get("lists", [])
        except Exception:
            pass

    for m in movies:
        existing_movies[m["id"]] = m

    merged_movies = sorted(
        existing_movies.values(),
        key=lambda m: (m.get("watchedDate") or "", m.get("pubDate") or ""),
        reverse=True,
    )

    payload = {
        "profile": profile,
        "count": len(merged_movies),
        "movies": merged_movies,
        "lists": lists if lists else existing_lists,
    }

    MOVIES_FILE.write_text(
        json.dumps(payload, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    return payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Sync Letterboxd RSS to data/movies.json")
    parser.add_argument("--username", default="pinar_eldemir", help="Letterboxd username")
    parser.add_argument("--local-xml", help="Optional local XML file instead of live fetch")
    args = parser.parse_args()

    xml_bytes = (
        Path(args.local_xml).read_bytes()
        if args.local_xml
        else fetch_rss(args.username)
    )
    movies, lists, profile = parse_rss(xml_bytes, args.username)
    payload = merge_and_save(movies, lists, profile)
    print(f"Synced {payload['count']} movies and {len(payload['lists'])} lists for {profile['displayName']}.")


if __name__ == "__main__":
    main()
