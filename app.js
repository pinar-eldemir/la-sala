/* ==========================================================================
   LA SALA — Interactive Screening Room & Film Journal
   ========================================================================== */

(() => {
  const STORAGE_COMMENTS_KEY = "lasala_comments_v1";
  const STORAGE_THEME_KEY = "lasala_theme_v1";
  const STORAGE_MARQUEE_KEY = "lasala_marquee_v1";

  const MOODS = [
    "luminous",
    "melancholic",
    "tender",
    "unsettling",
    "witty",
    "hypnotic",
    "sharp",
    "cozy",
    "nostalgic",
    "haunting",
    "playful",
    "poetic",
  ];

  const state = {
    profile: null,
    movies: [],
    lists: [],
    remoteComments: {},
    localComments: {},
    view: "journal",
    filter: "all",
    search: "",
    sort: "watched-desc",
    pageSize: 48,
    visibleCount: 48,
    activeMovieId: null,
    selectedMoods: new Set(),
    constellationPoints: [],
    importedMoviesPayload: null,
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  // Formatters
  function formatStars(rating) {
    if (rating === null || rating === undefined || Number.isNaN(rating)) return "Unrated";
    const full = Math.floor(rating);
    const half = rating % 1 >= 0.5 ? "½" : "";
    return "★".repeat(full) + half;
  }

  function formatDate(iso) {
    if (!iso) return "Date unknown";
    const parts = iso.split("-");
    if (parts.length !== 3) return iso;
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    return d.toLocaleDateString("en-US", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    });
  }

  function formatMonthHeading(iso) {
    if (!iso) return "Undated Screenings";
    const parts = iso.split("-");
    if (parts.length !== 3) return "Undated Screenings";
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
    return d.toLocaleDateString("en-US", { month: "long", year: "numeric" });
  }

  function formatDayShort(iso) {
    if (!iso) return "—";
    const parts = iso.split("-");
    if (parts.length !== 3) return iso;
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    return d.toLocaleDateString("en-US", { day: "2-digit", month: "short" });
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function renderProse(text) {
    if (!text || !text.trim()) return "";
    const blocks = text.trim().split(/\n\s*\n/);
    return blocks
      .map((block) => {
        const trimmed = block.trim();
        const formatInline = (s) =>
          escapeHtml(s).replace(/\*([^*]+)\*/g, "<em>$1</em>");
        if (trimmed.startsWith(">")) {
          const quoteText = trimmed.replace(/^>\s?/gm, "");
          return `<blockquote>${formatInline(quoteText).replace(/\n/g, "<br>")}</blockquote>`;
        }
        return `<p>${formatInline(trimmed).replace(/\n/g, "<br>")}</p>`;
      })
      .join("");
  }

  // Merge remote + local comment for a movie
  function getNote(movie) {
    const local = state.localComments[movie.id] || state.localComments[movie.slug];
    const remote = state.remoteComments[movie.id] || state.remoteComments[movie.slug];
    if (local) return local;
    if (remote) return remote;
    if (movie.letterboxdReview) {
      return {
        pullQuote: "",
        context: "Synced from Letterboxd",
        essay: movie.letterboxdReview,
        moods: [],
      };
    }
    return null;
  }

  function hasCustomNote(movie) {
    const n = getNote(movie);
    return Boolean(n && ((n.essay && n.essay.trim()) || (n.pullQuote && n.pullQuote.trim())));
  }

  function getMergedCommentsForExport() {
    const merged = {
      _readme:
        "Personal blog notes keyed by movie id (slug__YYYY-MM-DD). Managed via LA SALA Notebook Studio.",
    };
    for (const [k, v] of Object.entries(state.remoteComments)) {
      if (!k.startsWith("_")) merged[k] = v;
    }
    for (const [k, v] of Object.entries(state.localComments)) {
      if (v === null) {
        delete merged[k];
      } else {
        merged[k] = v;
      }
    }
    return merged;
  }

  function loadLocalState() {
    try {
      const saved = localStorage.getItem(STORAGE_COMMENTS_KEY);
      if (saved) state.localComments = JSON.parse(saved);
    } catch {
      state.localComments = {};
    }

    const savedTheme = localStorage.getItem(STORAGE_THEME_KEY) || "projection";
    applyTheme(savedTheme);
  }

  function saveLocalComments() {
    localStorage.setItem(STORAGE_COMMENTS_KEY, JSON.stringify(state.localComments));
    updateStudioIndicators();
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(STORAGE_THEME_KEY, theme);
    $("themeIcon").textContent = theme === "projection" ? "☀" : "☾";
  }

  function updateStudioIndicators() {
    const merged = getMergedCommentsForExport();
    const count = Object.keys(merged).filter((k) => !k.startsWith("_")).length;
    const localCount = Object.keys(state.localComments).length;
    $("unsavedDot").hidden = localCount === 0;
    $("studioDraftSummary").textContent = `${count} blog ${
      count === 1 ? "note" : "notes"
    } total (${localCount} local browser ${localCount === 1 ? "edit" : "edits"})`;
  }

  // Filtering & Sorting
  function getFilteredMovies() {
    const q = state.search.trim().toLowerCase();
    let list = state.movies.filter((m) => {
      if (state.filter === "five" && m.rating !== 5) return false;
      if (state.filter === "liked" && !m.liked) return false;
      if (state.filter === "noted" && !hasCustomNote(m)) return false;
      if (state.filter === "unnoted" && hasCustomNote(m)) return false;

      if (q) {
        const note = getNote(m);
        const haystack = [
          m.title,
          m.year,
          m.watchedDate,
          note?.pullQuote,
          note?.essay,
          note?.context,
          ...(note?.moods || []),
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    list = [...list];
    switch (state.sort) {
      case "rating-desc":
        list.sort((a, b) => (b.rating ?? -1) - (a.rating ?? -1));
        break;
      case "year-desc":
        list.sort((a, b) => (b.year ?? 0) - (a.year ?? 0));
        break;
      case "year-asc":
        list.sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999));
        break;
      case "title-asc":
        list.sort((a, b) => a.title.localeCompare(b.title));
        break;
      case "watched-desc":
      default:
        list.sort((a, b) => (b.watchedDate || "").localeCompare(a.watchedDate || ""));
        break;
    }
    return list;
  }

  // Render Hero Marquee
  function renderHero() {
    if (!state.movies.length) return;
    const pinnedId = localStorage.getItem(STORAGE_MARQUEE_KEY);
    const featured =
      state.movies.find((m) => m.id === pinnedId) || state.movies[0];
    const index = state.movies.indexOf(featured);
    const reelNum = String(state.movies.length - index).padStart(3, "0");
    const note = getNote(featured);

    $("heroBackdrop").style.backgroundImage = featured.poster
      ? `url("${featured.poster}")`
      : "none";
    $("heroPoster").src = featured.poster || "";
    $("heroPoster").alt = `${featured.title} poster`;
    $("heroFrameCode").textContent = `REEL #${reelNum}`;
    $("heroWatchedDate").textContent = `WATCHED ${formatDate(featured.watchedDate).toUpperCase()}`;
    $("heroTitle").textContent = featured.title;
    $("heroYear").textContent = featured.year ? `${featured.year}` : "";
    $("heroStars").textContent = formatStars(featured.rating);
    $("heroHeart").hidden = !featured.liked;
    $("heroRewatch").hidden = !featured.rewatch;
    $("heroLetterboxdLink").href = featured.letterboxdUrl || "https://letterboxd.com/pinar_eldemir/";

    if (note?.pullQuote) {
      $("heroQuote").textContent = `“${note.pullQuote}”`;
    } else if (note?.essay) {
      const snippet = note.essay.split("\n")[0].slice(0, 175);
      $("heroQuote").textContent = `“${snippet}${note.essay.length > 175 ? "…" : ""}”`;
    } else {
      $("heroQuote").textContent =
        "Fresh from the projector — open the screening notebook to add your first reflection on this film.";
    }

    const moodsEl = $("heroMoods");
    moodsEl.innerHTML = (note?.moods || [])
      .map((mood) => `<span class="mood-chip">#${escapeHtml(mood)}</span>`)
      .join("");

    $("heroOpenNoteBtn").onclick = () => openModal(featured.id, !hasCustomNote(featured));
    $("heroTicketBtn").onclick = () => downloadTicketPng(featured);
  }

  // Render Stats Strip
  function renderStats() {
    const total = state.movies.length;
    const rated = state.movies.filter((m) => typeof m.rating === "number");
    const avg = rated.length
      ? (rated.reduce((sum, m) => sum + m.rating, 0) / rated.length).toFixed(2)
      : "—";
    const fiveStars = state.movies.filter((m) => m.rating === 5).length;
    const noted = state.movies.filter((m) => hasCustomNote(m)).length;

    $("archiveCountPill").textContent = `${String(total).padStart(2, "0")} REELS`;
    $("statTotal").textContent = total;
    $("statAvg").textContent = avg !== "—" ? `${avg} ★` : "—";
    $("statFiveStar").textContent = fiveStars;
    $("statNotes").textContent = noted;

    // Rating spectrum buckets (0.5 to 5.0)
    const buckets = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5];
    const counts = buckets.map((b) => rated.filter((m) => m.rating === b).length);
    const maxCount = Math.max(1, ...counts);

    $("ratingSpectrum").innerHTML = buckets
      .map((b, i) => {
        const pct = Math.max(8, Math.round((counts[i] / maxCount) * 100));
        return `
          <div class="rating-bar-col" title="${b}★ — ${counts[i]} film${counts[i] === 1 ? "" : "s"}">
            <div class="rating-bar-fill" style="height:${counts[i] ? pct : 6}%; opacity:${counts[i] ? 0.9 : 0.2}"></div>
            <span class="rating-bar-label">${b % 1 === 0 ? b : ""}</span>
          </div>
        `;
      })
      .join("");
  }

  // Render Main Stage (4 views)
  function renderStage() {
    const movies = getFilteredMovies();
    $("resultsCounter").textContent = `Showing ${movies.length} of ${state.movies.length} films`;
    const stage = $("stageSection");

    if (!movies.length) {
      stage.innerHTML = `
        <div class="empty-state">
          <p>No screenings match that filter yet.</p>
        </div>
      `;
      return;
    }

    if (state.view === "journal") {
      renderJournalView(stage, movies);
    } else if (state.view === "contact") {
      renderContactSheetView(stage, movies);
    } else if (state.view === "diary") {
      renderDiaryView(stage, movies);
    } else if (state.view === "constellation") {
      renderConstellationView(stage, movies);
    }
  }

  function posterGradient(seedStr) {
    const palettes = [
      ["#3a1f1c", "#170e0d"],
      ["#1d2e33", "#0e1518"],
      ["#2e2618", "#14110c"],
      ["#271f33", "#120e17"],
      ["#1d3025", "#0d1611"],
      ["#3b2416", "#160f0a"],
      ["#2b2226", "#141012"],
    ];
    let h = 0;
    for (let i = 0; i < seedStr.length; i++) h = (h * 31 + seedStr.charCodeAt(i)) >>> 0;
    const [c1, c2] = palettes[h % palettes.length];
    return `linear-gradient(155deg, ${c1} 0%, ${c2} 100%)`;
  }

  function posterHtml(m) {
    if (m.poster) {
      return `<img src="${escapeHtml(m.poster)}" alt="${escapeHtml(m.title)} poster" loading="lazy" />`;
    }
    return `
      <div class="poster-fallback" style="background:${posterGradient(m.slug || m.title)}">
        <span class="poster-fallback-year">${m.year || "ARCHIVE"}</span>
        <span class="poster-fallback-title">${escapeHtml(m.title)}</span>
        <span class="poster-fallback-stars">${formatStars(m.rating)}</span>
      </div>
    `;
  }

  function renderLoadMore(stage, total, shown) {
    if (shown >= total) return;
    const bar = document.createElement("div");
    bar.className = "load-more-bar";
    bar.innerHTML = `
      <span class="mono-meta">Showing ${shown} of ${total} reels</span>
      <div style="display:flex;gap:0.65rem;flex-wrap:wrap;justify-content:center">
        <button class="btn-secondary" type="button" id="loadMoreBtn">Load ${Math.min(state.pageSize, total - shown)} More</button>
        <button class="btn-ghost" type="button" id="showAllBtn">Show All ${total}</button>
      </div>
    `;
    stage.appendChild(bar);
    bar.querySelector("#loadMoreBtn").addEventListener("click", () => {
      state.visibleCount += state.pageSize;
      renderStage();
    });
    bar.querySelector("#showAllBtn").addEventListener("click", () => {
      state.visibleCount = total;
      renderStage();
    });
  }

  function renderJournalView(stage, movies) {
    const slice = movies.slice(0, state.visibleCount);
    stage.innerHTML = `<div class="journal-grid">${slice
      .map((m) => {
        const note = getNote(m);
        const noted = hasCustomNote(m);
        const excerpt = note?.pullQuote
          ? `“${note.pullQuote}”`
          : note?.essay
          ? note.essay
          : "No screening note yet — click to write your thoughts.";
        const moods = (note?.moods || [])
          .slice(0, 3)
          .map((mood) => `<span class="mood-chip">#${escapeHtml(mood)}</span>`)
          .join("");

        return `
          <article class="journal-card ${noted ? "has-note" : ""}" data-id="${escapeHtml(m.id)}" tabindex="0">
            <div class="journal-poster-wrap">${posterHtml(m)}</div>
            <div class="journal-body">
              <div class="journal-top-meta">
                <span>${formatDate(m.watchedDate)}</span>
                <span>${m.liked ? "♥" : ""} ${m.rewatch ? "↻" : ""}</span>
              </div>
              <h3 class="journal-title">${escapeHtml(m.title)}</h3>
              <div class="journal-year-rating">
                <span class="mono-meta">${m.year || "—"}</span>
                <span class="stars-gold">${formatStars(m.rating)}</span>
              </div>
              <p class="journal-excerpt ${noted ? "" : "empty-prompt"}">${escapeHtml(excerpt)}</p>
              <div class="journal-footer">
                <div style="display:flex;gap:0.3rem;flex-wrap:wrap">${moods}</div>
                <span class="note-badge">${noted ? "READ NOTE →" : "+ ADD NOTE"}</span>
              </div>
            </div>
          </article>
        `;
      })
      .join("")}</div>`;

    stage.querySelectorAll(".journal-card").forEach((card) => {
      const open = () => openModal(card.dataset.id, false);
      card.addEventListener("click", open);
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open();
        }
      });
    });
    renderLoadMore(stage, movies.length, slice.length);
  }

  function renderContactSheetView(stage, movies) {
    const slice = movies.slice(0, state.visibleCount);
    stage.innerHTML = `<div class="contact-sheet">${slice
      .map((m, idx) => {
        const frameNum = `${String(idx + 1).padStart(2, "0")}A`;
        const noted = hasCustomNote(m);
        return `
          <article class="contact-frame" data-id="${escapeHtml(m.id)}" tabindex="0">
            <div class="contact-img-wrap">
              ${posterHtml(m)}
              <div class="contact-overlay">
                <span class="contact-overlay-title">${escapeHtml(m.title)}</span>
                <span class="stars-gold" style="font-size:0.85rem;margin-top:0.2rem">${formatStars(m.rating)}</span>
              </div>
            </div>
            ${noted ? '<span class="contact-note-dot" title="Has screening note"></span>' : ""}
            <div class="contact-strip-meta">
              <span>${frameNum}</span>
              <span>${m.year || "—"} ${m.liked ? "♥" : ""}</span>
            </div>
          </article>
        `;
      })
      .join("")}</div>`;

    stage.querySelectorAll(".contact-frame").forEach((el) => {
      el.addEventListener("click", () => openModal(el.dataset.id, false));
    });
    renderLoadMore(stage, movies.length, slice.length);
  }

  function renderDiaryView(stage, movies) {
    const slice = movies.slice(0, state.visibleCount);
    const groups = new Map();
    for (const m of slice) {
      const key = formatMonthHeading(m.watchedDate);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(m);
    }

    stage.innerHTML = Array.from(groups.entries())
      .map(
        ([month, items]) => `
        <div class="diary-month-group">
          <div class="diary-month-heading">
            <h3>${escapeHtml(month)}</h3>
            <span class="mono-meta">${items.length} screening${items.length === 1 ? "" : "s"}</span>
          </div>
          ${items
            .map((m) => {
              const note = getNote(m);
              const noted = hasCustomNote(m);
              const line = note?.pullQuote || (note?.essay ? note.essay.slice(0, 100) : "");
              const thumb = m.poster
                ? `<img class="diary-thumb" src="${escapeHtml(m.poster)}" alt="" loading="lazy" />`
                : `<div class="diary-thumb diary-thumb-fallback" style="background:${posterGradient(m.slug || m.title)}">${escapeHtml((m.title || "?").slice(0, 1))}</div>`;
              return `
                <div class="diary-row" data-id="${escapeHtml(m.id)}">
                  <span class="diary-day">${formatDayShort(m.watchedDate)}</span>
                  ${thumb}
                  <div class="diary-main">
                    <h4>${escapeHtml(m.title)} <span class="mono-meta">(${m.year || "—"})</span></h4>
                    ${line ? `<p>${escapeHtml(line)}</p>` : ""}
                  </div>
                  <span class="stars-gold">${formatStars(m.rating)} ${m.liked ? '<span style="color:var(--heart)">♥</span>' : ""}</span>
                  <span class="note-badge diary-note-indicator">${noted ? "✎ NOTE" : "+"}</span>
                </div>
              `;
            })
            .join("")}
        </div>
      `
      )
      .join("");

    stage.querySelectorAll(".diary-row").forEach((row) => {
      row.addEventListener("click", () => openModal(row.dataset.id, false));
    });
    renderLoadMore(stage, movies.length, slice.length);
  }

  // View 4: Experimental Interactive Constellation Canvas
  function renderConstellationView(stage, movies) {
    stage.innerHTML = `
      <div class="constellation-wrap">
        <div class="constellation-header">
          <div>
            <h3>Starlight Cinema Map</h3>
            <span class="mono-meta">Horizontal: Release Year · Vertical: Your Rating · Click any star to open its screening note</span>
          </div>
          <div class="constellation-legend">
            <span><span style="color:#dfb35d">●</span> Rated Film</span>
            <span><span style="color:#e26d7a">◉</span> Loved (♥)</span>
            <span><span style="color:#e05a3a">◎</span> Has Blog Note</span>
          </div>
        </div>
        <div class="constellation-canvas-box">
          <canvas id="constellationCanvas"></canvas>
          <div class="constellation-tooltip" id="constellationTooltip" hidden></div>
        </div>
      </div>
    `;

    const canvas = $("constellationCanvas");
    const tooltip = $("constellationTooltip");
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    const ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);

    const W = rect.width;
    const H = rect.height;
    const pad = { top: 44, right: 44, bottom: 52, left: 58 };

    const years = movies.map((m) => m.year).filter(Boolean);
    const minYear = Math.min(...years, 2000);
    const maxYear = Math.max(...years, 2026);
    const yearSpan = Math.max(1, maxYear - minYear);

    // Deterministic hash for gentle organic offset so same year/rating never collide
    const hash = (str) => {
      let h = 2166136261;
      for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 16777619);
      }
      return ((h >>> 0) % 1000) / 1000 - 0.5;
    };

    const points = movies.map((m) => {
      const yVal = m.rating ?? 2.5;
      const xVal = m.year ?? maxYear;
      const baseX = pad.left + ((xVal - minYear) / yearSpan) * (W - pad.left - pad.right);
      const baseY = H - pad.bottom - ((yVal - 0.5) / 4.5) * (H - pad.top - pad.bottom);
      const jx = hash(m.id + "x") * 34;
      const jy = hash(m.id + "y") * 26;
      return {
        movie: m,
        x: Math.max(pad.left, Math.min(W - pad.right, baseX + jx)),
        y: Math.max(pad.top, Math.min(H - pad.bottom, baseY + jy)),
        r: m.rating === 5 ? 7.5 : m.rating >= 4 ? 5.8 : 4.4,
      };
    });

    state.constellationPoints = points;

    function draw(hoveredPoint = null) {
      ctx.clearRect(0, 0, W, H);

      // Background subtle starfield dust
      ctx.fillStyle = "rgba(243, 236, 225, 0.14)";
      for (let i = 0; i < 65; i++) {
        const sx = ((i * 197.3) % W);
        const sy = ((i * 113.7) % H);
        ctx.fillRect(sx, sy, 1.3, 1.3);
      }

      // Horizontal rating guide lines
      ctx.font = '11px "JetBrains Mono", monospace';
      ctx.textAlign = "right";
      for (let r = 1; r <= 5; r++) {
        const gy = H - pad.bottom - ((r - 0.5) / 4.5) * (H - pad.top - pad.bottom);
        ctx.strokeStyle = "rgba(243, 236, 225, 0.08)";
        ctx.beginPath();
        ctx.moveTo(pad.left, gy);
        ctx.lineTo(W - pad.right, gy);
        ctx.stroke();

        ctx.fillStyle = "rgba(181, 169, 152, 0.7)";
        ctx.fillText(`${r}★`, pad.left - 12, gy + 4);
      }

      // Vertical year ticks
      ctx.textAlign = "center";
      const tickCount = Math.min(6, yearSpan);
      for (let i = 0; i <= tickCount; i++) {
        const yr = Math.round(minYear + (yearSpan * i) / tickCount);
        const gx = pad.left + ((yr - minYear) / yearSpan) * (W - pad.left - pad.right);
        ctx.fillStyle = "rgba(181, 169, 152, 0.7)";
        ctx.fillText(String(yr), gx, H - 18);
      }

      // Constellation lines connecting 5-star films sorted by x
      const fiveStars = points
        .filter((p) => p.movie.rating === 5)
        .sort((a, b) => a.x - b.x);
      if (fiveStars.length > 1) {
        ctx.strokeStyle = "rgba(223, 179, 93, 0.22)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        fiveStars.forEach((p, i) => {
          if (i === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.stroke();
      }

      // Draw movie stars
      for (const p of points) {
        const isHovered = hoveredPoint && hoveredPoint.movie.id === p.movie.id;
        const noted = hasCustomNote(p.movie);

        // Glow
        if (p.movie.rating === 5 || p.movie.liked || isHovered) {
          const grad = ctx.createRadialGradient(p.x, p.y, 1, p.x, p.y, isHovered ? 24 : 15);
          grad.addColorStop(0, p.movie.liked ? "rgba(226, 109, 122, 0.55)" : "rgba(223, 179, 93, 0.45)");
          grad.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(p.x, p.y, isHovered ? 24 : 15, 0, Math.PI * 2);
          ctx.fill();
        }

        // Note halo ring
        if (noted) {
          ctx.strokeStyle = "#e05a3a";
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.r + 4, 0, Math.PI * 2);
          ctx.stroke();
        }

        // Core star
        ctx.fillStyle = p.movie.liked
          ? "#e26d7a"
          : p.movie.rating === 5
          ? "#dfb35d"
          : "#f3ece1";
        ctx.beginPath();
        ctx.arc(p.x, p.y, isHovered ? p.r + 2.2 : p.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    draw();

    function findNearest(mx, my) {
      let best = null;
      let bestDist = 20;
      for (const p of points) {
        const d = Math.hypot(p.x - mx, p.y - my);
        if (d < bestDist) {
          bestDist = d;
          best = p;
        }
      }
      return best;
    }

    canvas.addEventListener("mousemove", (e) => {
      const bounds = canvas.getBoundingClientRect();
      const mx = e.clientX - bounds.left;
      const my = e.clientY - bounds.top;
      const hit = findNearest(mx, my);
      draw(hit);
      if (hit) {
        canvas.style.cursor = "pointer";
        const m = hit.movie;
        tooltip.hidden = false;
        tooltip.innerHTML = `
          ${m.poster ? `<img src="${escapeHtml(m.poster)}" alt="" />` : ""}
          <div>
            <div style="font-family:'Instrument Serif',serif;font-size:1.15rem;line-height:1.15">${escapeHtml(m.title)}</div>
            <div style="font-family:'JetBrains Mono',monospace;font-size:0.7rem;color:#b5a998;margin-top:0.2rem">${m.year || "—"} · ${formatStars(m.rating)} ${m.liked ? "♥" : ""}</div>
            <div style="font-size:0.72rem;color:#e05a3a;margin-top:0.25rem">Click to open note</div>
          </div>
        `;
        const left = Math.min(W - 290, Math.max(12, hit.x + 16));
        const top = Math.max(12, hit.y - 45);
        tooltip.style.left = `${left}px`;
        tooltip.style.top = `${top}px`;
      } else {
        canvas.style.cursor = "crosshair";
        tooltip.hidden = true;
      }
    });

    canvas.addEventListener("mouseleave", () => {
      tooltip.hidden = true;
      draw(null);
    });

    canvas.addEventListener("click", (e) => {
      const bounds = canvas.getBoundingClientRect();
      const hit = findNearest(e.clientX - bounds.left, e.clientY - bounds.top);
      if (hit) openModal(hit.movie.id, false);
    });
  }

  // Render Curated Lists
  function renderLists() {
    if (!state.lists.length) return;
    $("listsSection").hidden = false;
    $("listsGrid").innerHTML = state.lists
      .map(
        (list) => `
        <article class="list-folder-card">
          <h3>${escapeHtml(list.title)}</h3>
          ${list.summary ? `<p>${escapeHtml(list.summary)}</p>` : ""}
          <div class="list-chips">
            ${(list.sampleFilms || [])
              .map(
                (f) =>
                  `<a class="list-chip" href="${escapeHtml(f.url)}" target="_blank" rel="noopener">${escapeHtml(f.title)}</a>`
              )
              .join("")}
          </div>
          <div style="margin-top:auto">
            <a class="btn-link" href="${escapeHtml(list.url)}" target="_blank" rel="noopener">Explore full list on Letterboxd ↗</a>
          </div>
        </article>
      `
      )
      .join("");
  }

  // Modal: Open Screening Dossier
  function openModal(movieId, startInEditMode = false) {
    const movie = state.movies.find((m) => m.id === movieId);
    if (!movie) return;
    state.activeMovieId = movieId;
    const idx = state.movies.indexOf(movie);
    const reelNo = `#${String(state.movies.length - idx).padStart(3, "0")}`;

    const posterFrame = $("modalPoster").parentElement;
    if (movie.poster) {
      posterFrame.innerHTML = `<img id="modalPoster" src="${escapeHtml(movie.poster)}" alt="${escapeHtml(movie.title)} poster" />`;
    } else {
      posterFrame.innerHTML = `<div id="modalPoster" class="poster-fallback" style="background:${posterGradient(movie.slug || movie.title)}"><span class="poster-fallback-year">${movie.year || "ARCHIVE"}</span><span class="poster-fallback-title" style="font-size:1.85rem">${escapeHtml(movie.title)}</span><span class="poster-fallback-stars" style="font-size:1rem">${formatStars(movie.rating)}</span></div>`;
    }
    $("modalWatchedDate").textContent = `WATCHED ${formatDate(movie.watchedDate).toUpperCase()}`;
    $("modalLikedBadge").hidden = !movie.liked;
    $("modalRewatchBadge").hidden = !movie.rewatch;
    $("modalTitle").textContent = movie.title;
    $("modalYear").textContent = movie.year ? `${movie.year}` : "";
    $("modalStars").textContent = formatStars(movie.rating);
    $("modalLetterboxdLink").href = movie.letterboxdUrl || "https://letterboxd.com/pinar_eldemir/";

    // Ticket preview
    $("ticketReelNo").textContent = reelNo;
    $("ticketMovieTitle").textContent = movie.title;
    $("ticketDate").textContent = formatDate(movie.watchedDate);
    $("ticketStars").textContent = formatStars(movie.rating);

    $("downloadTicketBtn").onclick = () => downloadTicketPng(movie, reelNo);
    $("pinMarqueeBtn").onclick = () => {
      localStorage.setItem(STORAGE_MARQUEE_KEY, movie.id);
      renderHero();
      $("pinMarqueeBtn").textContent = "✓ Featured on Marquee";
      setTimeout(() => {
        $("pinMarqueeBtn").textContent = "★ Feature on Marquee";
      }, 1800);
    };

    populateModalContent(movie);
    setModalMode(startInEditMode ? "edit" : "read");

    $("filmModal").hidden = false;
    $("filmModal").setAttribute("aria-hidden", "false");
    document.body.style.overflow = "hidden";
  }

  function closeModal() {
    $("filmModal").hidden = true;
    $("filmModal").setAttribute("aria-hidden", "true");
    document.body.style.overflow = "";
    state.activeMovieId = null;
  }

  function populateModalContent(movie) {
    const note = getNote(movie);

    // Reader view
    if (note && (note.pullQuote || note.essay || (note.moods && note.moods.length))) {
      $("readerPullQuote").hidden = !note.pullQuote;
      $("readerPullQuote").textContent = note.pullQuote ? `“${note.pullQuote}”` : "";
      $("readerContext").hidden = !note.context;
      $("readerContext").textContent = note.context ? `SCREENING CONTEXT · ${note.context}` : "";
      $("readerProse").innerHTML = note.essay
        ? renderProse(note.essay)
        : `<p class="mono-meta">No extended essay yet.</p>`;
      $("readerMoods").innerHTML = (note.moods || [])
        .map((m) => `<span class="mood-chip">#${escapeHtml(m)}</span>`)
        .join("");
    } else {
      $("readerPullQuote").hidden = true;
      $("readerContext").hidden = true;
      $("readerMoods").innerHTML = "";
      $("readerProse").innerHTML = `
        <div class="empty-essay-box">
          <p>This screening doesn't have a journal entry yet.</p>
          <button class="btn-primary" type="button" id="startWritingInlineBtn">✎ Write Your Screening Note</button>
        </div>
      `;
      $("startWritingInlineBtn").onclick = () => setModalMode("edit");
    }

    // Editor fields
    $("inputPullQuote").value = note?.pullQuote || "";
    $("inputContext").value = note?.context || "";
    $("inputEssay").value = note?.essay || "";
    state.selectedMoods = new Set(note?.moods || []);
    renderMoodPicker();
    $("saveStatus").textContent = "";
  }

  function renderMoodPicker() {
    $("moodPicker").innerHTML = MOODS.map(
      (mood) => `
      <button type="button" class="mood-option ${
        state.selectedMoods.has(mood) ? "selected" : ""
      }" data-mood="${mood}">#${mood}</button>
    `
    ).join("");

    $("moodPicker").querySelectorAll(".mood-option").forEach((btn) => {
      btn.addEventListener("click", () => {
        const m = btn.dataset.mood;
        if (state.selectedMoods.has(m)) state.selectedMoods.delete(m);
        else state.selectedMoods.add(m);
        btn.classList.toggle("selected");
      });
    });
  }

  function setModalMode(mode) {
    const isEdit = mode === "edit";
    $("readModeBtn").classList.toggle("active", !isEdit);
    $("editModeBtn").classList.toggle("active", isEdit);
    $("essayReader").hidden = isEdit;
    $("essayEditor").hidden = !isEdit;
  }

  // Generate Downloadable Vintage Cinema Ticket PNG
  function downloadTicketPng(movie, reelNo = "#001") {
    const canvas = $("ticketCanvas");
    const ctx = canvas.getContext("2d");
    const W = 1200;
    const H = 630;
    const note = getNote(movie);

    // Rich espresso backdrop
    ctx.fillStyle = "#120f0c";
    ctx.fillRect(0, 0, W, H);

    // Inner ticket card
    const tx = 64, ty = 56, tw = W - 128, th = H - 112;
    ctx.fillStyle = "#f5efe3";
    ctx.beginPath();
    ctx.roundRect(tx, ty, tw, th, 20);
    ctx.fill();

    // Ticket notches
    ctx.fillStyle = "#120f0c";
    ctx.beginPath();
    ctx.arc(tx, H / 2, 26, 0, Math.PI * 2);
    ctx.arc(tx + tw, H / 2, 26, 0, Math.PI * 2);
    ctx.fill();

    // Vertical perforation line
    const stubX = tx + tw - 250;
    ctx.strokeStyle = "rgba(27, 23, 20, 0.28)";
    ctx.lineWidth = 2;
    ctx.setLineDash([8, 8]);
    ctx.beginPath();
    ctx.moveTo(stubX, ty + 24);
    ctx.lineTo(stubX, ty + th - 24);
    ctx.stroke();
    ctx.setLineDash([]);

    // Top vermilion band
    ctx.fillStyle = "#c44528";
    ctx.font = '600 18px "JetBrains Mono", monospace';
    ctx.fillText("ADMIT ONE  ·  LA SALA FILM JOURNAL", tx + 54, ty + 68);

    // Film Title (wrapped)
    ctx.fillStyle = "#1b1714";
    ctx.font = '400 62px "Instrument Serif", Georgia, serif';
    const maxW = stubX - (tx + 54) - 40;
    const words = movie.title.split(" ");
    let line = "";
    let y = ty + 165;
    let linesDrawn = 0;
    for (const w of words) {
      const test = line ? `${line} ${w}` : w;
      if (ctx.measureText(test).width > maxW && line) {
        ctx.fillText(line, tx + 54, y);
        line = w;
        y += 66;
        linesDrawn++;
        if (linesDrawn >= 2) break;
      } else {
        line = test;
      }
    }
    if (line) ctx.fillText(line, tx + 54, y);

    // Year + Stars
    ctx.fillStyle = "#a67a24";
    ctx.font = '500 32px Georgia, serif';
    ctx.fillText(
      `${movie.year || ""}   ${formatStars(movie.rating)}${movie.liked ? "  ♥" : ""}`,
      tx + 54,
      y + 56
    );

    // Pull quote
    const quote = note?.pullQuote || (note?.essay ? note.essay.slice(0, 110) : "Logged in Pınar Eldemir's Screening Room");
    ctx.fillStyle = "#4d443b";
    ctx.font = 'italic 26px Georgia, serif';
    ctx.fillText(`“${quote.slice(0, 68)}${quote.length > 68 ? "…" : ""}”`, tx + 54, ty + th - 108);

    // Footer metadata
    ctx.fillStyle = "#7a6e60";
    ctx.font = '500 16px "JetBrains Mono", monospace';
    ctx.fillText(
      `WATCHED ${formatDate(movie.watchedDate).toUpperCase()}  ·  Pınar Eldemir (@pinar_eldemir)`,
      tx + 54,
      ty + th - 48
    );

    // Right stub
    ctx.save();
    ctx.translate(stubX + 125, H / 2);
    ctx.rotate(-Math.PI / 2);
    ctx.textAlign = "center";
    ctx.fillStyle = "#c44528";
    ctx.font = '600 18px "JetBrains Mono", monospace';
    ctx.fillText(`REEL ${reelNo}`, 0, -28);
    ctx.fillStyle = "#1b1714";
    ctx.font = '400 34px "Instrument Serif", Georgia, serif';
    ctx.fillText("LA SALA · LUGANO", 0, 14);
    ctx.fillStyle = "#7a6e60";
    ctx.font = '500 15px "JetBrains Mono", monospace';
    ctx.fillText(movie.watchedDate || "ARCHIVE", 0, 44);
    ctx.restore();

    const a = document.createElement("a");
    a.download = `lasala-ticket-${movie.slug}.png`;
    a.href = canvas.toDataURL("image/png");
    a.click();
  }

  // CSV Parser for Letterboxd Export (diary.csv / watched.csv)
  function parseCsv(text) {
    const rows = [];
    let cur = "";
    let row = [];
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"' && text[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cur += ch;
        }
      } else {
        if (ch === '"') inQuotes = true;
        else if (ch === ",") {
          row.push(cur);
          cur = "";
        } else if (ch === "\n" || ch === "\r") {
          if (ch === "\r" && text[i + 1] === "\n") i++;
          row.push(cur);
          if (row.some((cell) => cell.trim() !== "")) rows.push(row);
          row = [];
          cur = "";
        } else {
          cur += ch;
        }
      }
    }
    if (cur || row.length) {
      row.push(cur);
      rows.push(row);
    }
    if (!rows.length) return [];
    const headers = rows[0].map((h) => h.trim());
    return rows.slice(1).map((r) => {
      const obj = {};
      headers.forEach((h, i) => (obj[h] = (r[i] || "").trim()));
      return obj;
    });
  }

  function handleCsvFile(file) {
    const reader = new FileReader();
    reader.onload = () => {
      const records = parseCsv(String(reader.result || ""));
      const byId = new Map(state.movies.map((m) => [m.id, m]));
      let added = 0;

      for (const r of records) {
        const title = r["Name"] || r["Title"];
        if (!title) continue;
        const year = r["Year"] ? Number(r["Year"]) : null;
        const watchedDate = r["Watched Date"] || r["Date"] || "";
        const slug = `${title}-${year || ""}`
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "");
        const id = watchedDate ? `${slug}__${watchedDate}` : slug;
        if (byId.has(id)) continue;

        byId.set(id, {
          id,
          slug,
          title,
          year,
          watchedDate,
          pubDate: "",
          rating: r["Rating"] ? Number(r["Rating"]) : null,
          liked: false,
          rewatch: (r["Rewatch"] || "").toLowerCase() === "yes",
          poster: "",
          letterboxdUrl: r["Letterboxd URI"] || "",
          tmdbId: null,
          letterboxdReview: "",
        });
        added++;
      }

      const merged = Array.from(byId.values()).sort((a, b) =>
        (b.watchedDate || "").localeCompare(a.watchedDate || "")
      );
      state.movies = merged;
      state.importedMoviesPayload = {
        profile: state.profile,
        count: merged.length,
        movies: merged,
        lists: state.lists,
      };

      $("csvImportSummary").textContent = `Imported ${added} historical films! Archive now holds ${merged.length} films.`;
      $("csvImportResult").hidden = false;
      renderStats();
      renderStage();
    };
    reader.readAsText(file);
  }

  function downloadJson(filename, data) {
    const blob = new Blob([JSON.stringify(data, null, 2) + "\n"], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  // Event Bindings
  function bindEvents() {
    $("themeToggleBtn").addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme");
      applyTheme(current === "projection" ? "paper" : "projection");
    });

    // View tabs
    document.querySelectorAll(".view-tab").forEach((tab) => {
      tab.addEventListener("click", () => {
        document.querySelectorAll(".view-tab").forEach((t) => {
          t.classList.remove("active");
          t.setAttribute("aria-selected", "false");
        });
        tab.classList.add("active");
        tab.setAttribute("aria-selected", "true");
        state.view = tab.dataset.view;
        renderStage();
      });
    });

    // Quick filters
    $("quickFilters").querySelectorAll(".pill").forEach((pill) => {
      pill.addEventListener("click", () => {
        $("quickFilters").querySelectorAll(".pill").forEach((p) => p.classList.remove("active"));
        pill.classList.add("active");
        state.filter = pill.dataset.filter;
        state.visibleCount = state.pageSize;
        renderStage();
      });
    });

    $("searchInput").addEventListener("input", (e) => {
      state.search = e.target.value;
      state.visibleCount = state.pageSize;
      renderStage();
    });

    $("sortSelect").addEventListener("change", (e) => {
      state.sort = e.target.value;
      state.visibleCount = state.pageSize;
      renderStage();
    });

    // Modal controls
    $("modalCloseBtn").addEventListener("click", closeModal);
    $("filmModal").addEventListener("click", (e) => {
      if (e.target === $("filmModal")) closeModal();
    });
    $("readModeBtn").addEventListener("click", () => setModalMode("read"));
    $("editModeBtn").addEventListener("click", () => setModalMode("edit"));

    $("essayEditor").addEventListener("submit", (e) => {
      e.preventDefault();
      if (!state.activeMovieId) return;
      const movie = state.movies.find((m) => m.id === state.activeMovieId);
      if (!movie) return;

      state.localComments[movie.id] = {
        pullQuote: $("inputPullQuote").value.trim(),
        context: $("inputContext").value.trim(),
        essay: $("inputEssay").value.trim(),
        moods: Array.from(state.selectedMoods),
        updatedAt: new Date().toISOString(),
      };
      saveLocalComments();
      populateModalContent(movie);
      renderHero();
      renderStats();
      renderStage();
      setModalMode("read");
    });

    $("clearNoteBtn").addEventListener("click", () => {
      if (!state.activeMovieId) return;
      const movie = state.movies.find((m) => m.id === state.activeMovieId);
      if (!movie) return;
      state.localComments[movie.id] = null;
      saveLocalComments();
      populateModalContent(movie);
      renderHero();
      renderStats();
      renderStage();
      setModalMode("read");
    });

    // Studio drawer
    $("studioOpenBtn").addEventListener("click", () => {
      updateStudioIndicators();
      $("studioDrawer").hidden = false;
      $("studioDrawer").setAttribute("aria-hidden", "false");
    });
    $("studioCloseBtn").addEventListener("click", () => {
      $("studioDrawer").hidden = true;
      $("studioDrawer").setAttribute("aria-hidden", "true");
    });
    $("studioDrawer").addEventListener("click", (e) => {
      if (e.target === $("studioDrawer")) {
        $("studioDrawer").hidden = true;
        $("studioDrawer").setAttribute("aria-hidden", "true");
      }
    });

    $("exportCommentsBtn").addEventListener("click", () => {
      downloadJson("comments.json", getMergedCommentsForExport());
    });

    $("copyCommentsBtn").addEventListener("click", async () => {
      const json = JSON.stringify(getMergedCommentsForExport(), null, 2);
      try {
        await navigator.clipboard.writeText(json);
        $("copyCommentsBtn").textContent = "✓ Copied!";
        setTimeout(() => ($("copyCommentsBtn").textContent = "Copy JSON"), 1600);
      } catch {
        downloadJson("comments.json", getMergedCommentsForExport());
      }
    });

    // CSV Dropzone
    const dz = $("csvDropzone");
    const fileInput = $("csvFileInput");
    fileInput.addEventListener("change", (e) => {
      if (e.target.files?.[0]) handleCsvFile(e.target.files[0]);
    });
    dz.addEventListener("dragover", (e) => {
      e.preventDefault();
      dz.classList.add("dragover");
    });
    dz.addEventListener("dragleave", () => dz.classList.remove("dragover"));
    dz.addEventListener("drop", (e) => {
      e.preventDefault();
      dz.classList.remove("dragover");
      if (e.dataTransfer.files?.[0]) handleCsvFile(e.dataTransfer.files[0]);
    });

    $("downloadMergedMoviesBtn").addEventListener("click", () => {
      if (state.importedMoviesPayload) {
        downloadJson("movies.json", state.importedMoviesPayload);
      }
    });

    // Escape key closes modals/drawers
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (!$("filmModal").hidden) closeModal();
        if (!$("studioDrawer").hidden) {
          $("studioDrawer").hidden = true;
          $("studioDrawer").setAttribute("aria-hidden", "true");
        }
      }
    });

    // Redraw constellation on resize
    window.addEventListener("resize", () => {
      if (state.view === "constellation") renderStage();
    });
  }

  // Bootstrap
  async function init() {
    loadLocalState();
    bindEvents();

    try {
      const [moviesRes, commentsRes] = await Promise.all([
        fetch("data/movies.json"),
        fetch("data/comments.json").catch(() => null),
      ]);
      const moviesData = await moviesRes.json();
      state.profile = moviesData.profile || {};
      state.movies = moviesData.movies || [];
      state.lists = moviesData.lists || [];

      if (commentsRes && commentsRes.ok) {
        state.remoteComments = await commentsRes.json();
      }

      if (state.profile.syncedAt) {
        const d = new Date(state.profile.syncedAt);
        $("lastSyncedMeta").textContent = `Last Letterboxd sync: ${d.toLocaleDateString("en-US", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        })}`;
      }

      updateStudioIndicators();
      renderHero();
      renderStats();
      renderStage();
      renderLists();
    } catch (err) {
      $("stageSection").innerHTML = `
        <div class="empty-state">
          <p>Could not load <code>data/movies.json</code>. If opening locally, run a local HTTP server (e.g. <code>python -m http.server</code>) or publish on GitHub Pages.</p>
        </div>
      `;
      console.error(err);
    }
  }

  init();
})();
