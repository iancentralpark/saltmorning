/**
 * Mini crossword layout: place short words on a ≤9×9 grid with letter crossings.
 * Pure placement logic — no AI. Callers supply { id, w, def, ko }.
 *
 * generate(words, opts?) opts:
 *   minWords, maxWords, maxLen, targetWords
 */

const MAX = 9;
const MIN_WORDS = 4;
const MAX_WORDS = 8;
const MIN_LEN = 3;
const MAX_LEN = 8;

function shuffle(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}

function usable(w, maxLen) {
  const lim = Math.max(MIN_LEN, Math.min(MAX_LEN, Number(maxLen) || MAX_LEN));
  const word = String(w && w.w || '').trim().toLowerCase();
  if (!new RegExp('^[a-z]{' + MIN_LEN + ',' + lim + '}$').test(word)) return false;
  const def = String(w.def || '').trim();
  const ko = String(w.ko || '').trim();
  if (!def && !ko) return false;
  return true;
}

function emptyGrid(n) {
  const g = [];
  for (let r = 0; r < n; r++) {
    const row = [];
    for (let c = 0; c < n; c++) row.push(null);
    g.push(row);
  }
  return g;
}

/** Can word sit at (r,c) going across (dir=0) or down (dir=1)? Returns cross count or false. */
function canPlace(grid, word, r, c, dir) {
  const n = grid.length;
  const dr = dir === 1 ? 1 : 0;
  const dc = dir === 0 ? 1 : 0;
  const er = r + dr * (word.length - 1);
  const ec = c + dc * (word.length - 1);
  if (r < 0 || c < 0 || er >= n || ec >= n) return false;

  const br = r - dr, bc = c - dc;
  if (br >= 0 && bc >= 0 && br < n && bc < n && grid[br][bc]) return false;
  const ar = er + dr, ac = ec + dc;
  if (ar >= 0 && ac >= 0 && ar < n && ac < n && grid[ar][ac]) return false;

  let crosses = 0;
  for (let i = 0; i < word.length; i++) {
    const rr = r + dr * i, cc = c + dc * i;
    const ch = word[i];
    const cur = grid[rr][cc];
    if (cur) {
      if (cur !== ch) return false;
      crosses += 1;
    } else if (dir === 0) {
      if (rr > 0 && grid[rr - 1][cc]) return false;
      if (rr + 1 < n && grid[rr + 1][cc]) return false;
    } else {
      if (cc > 0 && grid[rr][cc - 1]) return false;
      if (cc + 1 < n && grid[rr][cc + 1]) return false;
    }
  }
  return crosses;
}

function place(grid, word, r, c, dir) {
  const dr = dir === 1 ? 1 : 0;
  const dc = dir === 0 ? 1 : 0;
  for (let i = 0; i < word.length; i++) {
    grid[r + dr * i][c + dc * i] = word[i];
  }
}

function letterSlots(grid) {
  const slots = {};
  for (let r = 0; r < grid.length; r++) {
    for (let c = 0; c < grid.length; c++) {
      const ch = grid[r][c];
      if (!ch) continue;
      if (!slots[ch]) slots[ch] = [];
      slots[ch].push({ r: r, c: c });
    }
  }
  return slots;
}

function candidatesFor(grid, word, requireCross) {
  const out = [];
  const slots = letterSlots(grid);
  const empty = !Object.keys(slots).length;
  if (empty) {
    const r = Math.floor((grid.length - 1) / 2);
    const c = Math.max(0, Math.floor((grid.length - word.length) / 2));
    if (canPlace(grid, word, r, c, 0) !== false) out.push({ r: r, c: c, dir: 0, cross: 0 });
    const c2 = Math.floor((grid.length - 1) / 2);
    const r2 = Math.max(0, Math.floor((grid.length - word.length) / 2));
    if (canPlace(grid, word, r2, c2, 1) !== false) out.push({ r: r2, c: c2, dir: 1, cross: 0 });
    return out;
  }
  for (let i = 0; i < word.length; i++) {
    const list = slots[word[i]] || [];
    for (let s = 0; s < list.length; s++) {
      for (let dir = 0; dir < 2; dir++) {
        const r = list[s].r - (dir === 1 ? i : 0);
        const c = list[s].c - (dir === 0 ? i : 0);
        const cross = canPlace(grid, word, r, c, dir);
        if (cross === false) continue;
        if (requireCross && cross < 1) continue;
        out.push({ r: r, c: c, dir: dir, cross: cross });
      }
    }
  }
  out.sort(function (a, b) { return b.cross - a.cross; });
  return out;
}

function trimGrid(grid, placements) {
  let minR = grid.length, minC = grid.length, maxR = -1, maxC = -1;
  for (let r = 0; r < grid.length; r++) {
    for (let c = 0; c < grid.length; c++) {
      if (!grid[r][c]) continue;
      if (r < minR) minR = r;
      if (c < minC) minC = c;
      if (r > maxR) maxR = r;
      if (c > maxC) maxC = c;
    }
  }
  if (maxR < 0) return { grid: [[]], placements: [], rows: 0, cols: 0 };
  const next = [];
  for (let r = minR; r <= maxR; r++) {
    const row = [];
    for (let c = minC; c <= maxC; c++) row.push(grid[r][c]);
    next.push(row);
  }
  const shifted = placements.map(function (p) {
    return Object.assign({}, p, { row: p.row - minR, col: p.col - minC });
  });
  return { grid: next, placements: shifted, rows: maxR - minR + 1, cols: maxC - minC + 1 };
}

function numberClues(placements) {
  const starts = {};
  placements.forEach(function (p) {
    const key = p.row + ',' + p.col;
    if (!starts[key]) starts[key] = { r: p.row, c: p.col };
  });
  const ordered = Object.keys(starts).map(function (k) { return starts[k]; })
    .sort(function (a, b) { return a.r - b.r || a.c - b.c; });
  const numAt = {};
  ordered.forEach(function (s, i) { numAt[s.r + ',' + s.c] = i + 1; });
  placements.forEach(function (p) {
    p.num = numAt[p.row + ',' + p.col];
  });
}

function normalize(w) {
  return {
    id: String(w.id),
    w: String(w.w).trim().toLowerCase(),
    def: String(w.def || '').trim(),
    ko: String(w.ko || '').trim()
  };
}

/**
 * @param {Array} words
 * @param {{ minWords?: number, maxWords?: number, maxLen?: number, targetWords?: number }} [opts]
 */
function generate(words, opts) {
  opts = opts || {};
  const minWords = Math.max(2, Math.min(MAX_WORDS, Number(opts.minWords) || MIN_WORDS));
  const maxWords = Math.max(minWords, Math.min(MAX_WORDS, Number(opts.maxWords) || MAX_WORDS));
  const maxLen = Math.max(MIN_LEN, Math.min(MAX_LEN, Number(opts.maxLen) || MAX_LEN));
  const targetWords = Math.max(minWords, Math.min(maxWords, Number(opts.targetWords) || Math.min(maxWords, 6)));

  const pool = [];
  const seen = {};
  (words || []).forEach(function (w) {
    if (!usable(w, maxLen)) return;
    const key = String(w.w).toLowerCase();
    if (seen[key]) return;
    seen[key] = true;
    pool.push(normalize(w));
  });
  if (pool.length < minWords) return null;

  let best = null;

  for (let attempt = 0; attempt < 80; attempt++) {
    const order = shuffle(pool.slice());
    // Easy mode: prefer shorter seeds so grids stay small.
    const seedSort = maxLen <= 5
      ? function (a, b) { return a.w.length - b.w.length; }
      : function (a, b) { return b.w.length - a.w.length; };
    const seed = order.slice().sort(seedSort).slice(0, 3);
    const rest = shuffle(order.filter(function (w) { return seed.indexOf(w) < 0; }));
    const queue = seed.concat(rest);

    const grid = emptyGrid(MAX);
    const placed = [];
    const used = {};

    for (let i = 0; i < queue.length && placed.length < maxWords; i++) {
      const word = queue[i];
      if (used[word.w]) continue;
      const needCross = placed.length > 0;
      const cands = candidatesFor(grid, word.w, needCross);
      if (!cands.length) continue;
      const choice = cands[Math.min(cands.length - 1, Math.random() < 0.3 && cands.length > 1 ? 1 : 0)];
      place(grid, word.w, choice.r, choice.c, choice.dir);
      used[word.w] = true;
      placed.push({
        id: word.id, w: word.w, def: word.def, ko: word.ko,
        dir: choice.dir === 0 ? 'across' : 'down',
        row: choice.r, col: choice.c, len: word.w.length, cross: choice.cross
      });
    }

    if (placed.length < minWords) continue;
    const crosses = placed.filter(function (p, i) { return i > 0 && p.cross > 0; }).length;
    if (crosses < Math.max(1, placed.length - 2)) continue;

    const trimmed = trimGrid(grid, placed);
    if (trimmed.rows > MAX || trimmed.cols > MAX || trimmed.rows < 1) continue;
    numberClues(trimmed.placements);
    const puzzle = {
      rows: trimmed.rows,
      cols: trimmed.cols,
      cells: trimmed.grid.map(function (row) {
        return row.map(function (ch) { return ch ? { ch: ch } : null; });
      }),
      placements: trimmed.placements,
      wordIds: trimmed.placements.map(function (p) { return p.id; })
    };
    if (!best || puzzle.placements.length > best.placements.length) best = puzzle;
    if (puzzle.placements.length >= Math.min(maxWords, pool.length, targetWords)) return puzzle;
  }
  return best;
}

module.exports = {
  generate, usable, MIN_WORDS, MAX_WORDS, MIN_LEN, MAX_LEN, MAX
};
