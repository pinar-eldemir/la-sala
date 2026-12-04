# LA SALA — Pınar Eldemir's Screening Room & Film Journal

A creative, zero-build GitHub Pages film blog synced automatically with Letterboxd (`@pinar_eldemir`).

## Features

- **4 Interactive Ways to Explore Your Archive**
  1. **Journal View** — Editorial blog cards with posters, ratings, pull-quotes, mood tags, and commentary snippets.
  2. **35mm Contact Sheet** — Perforated filmstrip poster wall with frame numbers (`01A`, `02A`…) and note markers.
  3. **Watch Diary** — Chronological screening log grouped by month alongside a live Rating Spectrum.
  4. **✦ Starlight Constellation** — Interactive HTML5 Canvas map plotting every watched film by *Release Year* × *Your Rating*, connecting 5-star gems into a constellation.
- **Dual Atmosphere**: Toggle between **Projection Room** (warm dark velvet & tungsten) and **Archival Paper** (daylight print zine).
- **Built-In Notebook Studio**: Click any movie to write a pull-quote, screening context, multi-paragraph blog essay, and mood tags. Export `comments.json` in one click to publish to GitHub Pages.
- **Downloadable Cinema Ticket Stubs**: Generate a custom vintage-modern PNG ticket stub for any movie to share on Instagram or keep as a digital stub.
- **Automatic Daily Letterboxd Sync**: GitHub Actions fetches `https://letterboxd.com/pinar_eldemir/rss/` daily and merges new watches into `data/movies.json` without ever overwriting older entries or your custom blog notes.
- **Full History CSV Importer**: Drag and drop Letterboxd's `diary.csv` or `watched.csv` inside **Notebook Studio** (or run `python scripts/import_csv.py`) to import your entire all-time Letterboxd archive beyond the 50-item RSS window.

## Publish to GitHub Pages

Live site: **https://pinar-eldemir.github.io/la-sala/**

1. Push changes to the `main` branch of `pinar-eldemir/la-sala`.
2. GitHub Pages automatically deploys from `main` (`/ (root)`).

## How to Add Blog Comments

1. Open your live site (or preview locally with `python -m http.server 8000`).
2. Click any film card → switch to **✎ Write / Edit Note** → write your thoughts, pull-quote, and mood tags → click **Save Screening Note**.
3. Open **Notebook Studio** in the top bar → click **↓ Download comments.json** → replace `data/comments.json` in your GitHub repo and commit.

## Preview Locally

```bash
python -m http.server 8000
```

Then open `http://localhost:8000`.
