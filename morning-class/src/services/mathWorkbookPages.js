'use strict';

// Serialized into the downloaded HTML. Keep the browser implementation closed
// over its own definitions: preview, Chrome print and the generator run this.
module.exports = function installWorkbookPages() {
  const mm = 96 / 25.4;
  const capacity = 264 * mm; // 297 - 2 × 16 mm margins - 1 mm print rounding
  const children = el => Array.from(el.children);
  const make = cls => Object.assign(document.createElement('div'), { className: cls });
  let packing, report;

  // An atom is the smallest sensible page break. Keep CSS context (notably
  // two-column problems and mastery answers), real nodes and all TOC targets.
  function units(sheet) {
    const result = [];
    let pending = [];
    function add(el, keepNext = false) {
      pending.push(el);
      if (keepNext) return;
      const box = make('page-unit');
      box.append(...pending);
      result.push({ box });
      pending = [];
    }
    function walk(el) {
      if (el.matches('.practice, .akey')) {
        const nodes = children(el);
        const stride = el.matches('.akey') ? 2 : 1;
        for (let i = 0; i < nodes.length; i += stride) {
          const row = el.cloneNode(false);
          row.removeAttribute('id');
          row.append(...nodes.slice(i, i + stride));
          add(row);
        }
      } else if (el.matches('.block') && el.childElementCount > 2) {
        // A whole chapter's definitions/concepts must not become one atom.
        children(el).forEach(walk);
      } else if (el.matches('.block')) {
        // A lesson row or an objective list is two children, but each picture
        // or item can share the chapter introduction. One glued row was a
        // full page, so the introduction was left alone.
        const kids = children(el);
        const inner = kids.length === 2 && kids[1].matches('.figrow, ol, ul') ? children(kids[1]) : null;
        if (inner && inner.length > 1) {
          [kids[0]].concat(inner).forEach((node) => {
            if (node.matches('.kicker')) add(node, true);
            else walk(node);
          });
        } else add(el);
      } else if (el.matches('div[id]') && !el.matches('.block, .opener')) {
        const anchor = document.createElement('span');
        anchor.className = 'page-anchor';
        anchor.id = el.id;
        add(anchor, true);
        children(el).forEach(walk);
      } else {
        add(el, el.matches('h2, h3, .band, .score, .kicker, a.toc-row:not(.sub)'));
      }
    }
    children(sheet).forEach(walk);
    if (pending.length) {
      // E.g. an empty -teach TOC anchor after a legacy chapter opener.
      if (result.length) result[result.length - 1].box.append(...pending);
      else add(document.createTextNode(''));
    }
    return result;
  }

  function setSpace(items, fraction) {
    for (const item of items) {
      if (item.scale) continue;
      for (const { el, base, low, high } of item.spaces) {
        const range = fraction < 0 ? base - low : high - base;
        el.style.minHeight = (base + range * fraction) + 'px';
      }
    }
  }

  function measure(items, body) {
    body.append(...items.map(i => i.box));
    for (const item of items) {
      const el = item.box;
      item.normal = el.getBoundingClientRect().height;
      item.wide = el.scrollWidth > el.getBoundingClientRect().width + 1;
      // One exercise below an opener or worked example isn't an orphan.
      item.count = el.querySelectorAll('.problem,.example,.solution,.opener,.concept,.rulebox').length;
      const row = el.querySelector('.practice > :last-child');
      item.tail = row ? parseFloat(getComputedStyle(row).marginBottom) || 0 : 0;
      item.row = row;
      item.rowHeight = row ? row.getBoundingClientRect().height + item.tail : 0;
      item.spaces = Array.from(el.querySelectorAll('.work, .scaffold .st'), box => {
        const base = parseFloat(getComputedStyle(box).minHeight) || 0;
        const step = box.classList.contains('st');
        const low = Math.min(base, Math.max((step ? 7 : 12) * mm, base * 0.65));
        // Use small changes distributed over multiple problems, not one
        // half-page answer box. Each step normally occupies 10.5 mm.
        const high = Math.max(base, Math.min((step ? 14 : 46) * mm, base + (step ? 2 : 7) * mm));
        return { el: box, base, low, high };
      });
    }
    setSpace(items, 1);
    for (const item of items) item.max = item.box.getBoundingClientRect().height;
    setSpace(items, -1);
    for (const item of items) item.relaxedMin = item.box.getBoundingClientRect().height;
    for (const item of items) item.box.classList.add('tight');
    for (const item of items) {
      item.min = item.box.getBoundingClientRect().height;
      item.tightTail = item.row ? parseFloat(getComputedStyle(item.row).marginBottom) || 0 : 0;
    }
    for (const item of items) {
      // Only an intrinsically oversize indivisible row (not a whole chapter)
      // is scaled. Don't drop, crop, duplicate, or let it spawn unreported pages.
      const width = item.box.getBoundingClientRect().width;
      const overflow = item.box.scrollWidth > width + 1;
      if (overflow || item.min - item.tightTail > capacity) {
        let scale = Math.min(1, (capacity - 2) / item.min, overflow ? width / (item.box.scrollWidth + 1) : 1);
        item.box.style.zoom = scale;
        let height = item.box.getBoundingClientRect().height;
        while (height > capacity && scale > 0.001) {
          scale *= Math.min(0.995, (capacity - 2) / height);
          item.box.style.zoom = scale;
          height = item.box.getBoundingClientRect().height;
        }
        item.scale = scale;
        item.tail = item.tightTail = 0;
        item.max = item.min = item.relaxedMin = item.normal = height;
      }
    }
  }

  // Partition a single teacher-defined group in order. Minimize page count
  // first, then avoid lone questions, large gaps and excessive compression.
  // Row heights are additive: each is a flow root with its own margins inside.
  function partition(items) {
    const n = items.length, best = new Array(n + 1);
    best[n] = { pages: 0, cost: 0 };
    for (let i = n - 1; i >= 0; i--) {
      let min = 0, relaxedMin = 0, normal = 0, max = 0, count = 0;
      for (let j = i; j < n; j++) {
        min += items[j].min;
        if (min - items[j].tightTail > capacity && j > i) break;
        relaxedMin += items[j].relaxedMin;
        normal += items[j].normal;
        max += items[j].max;
        count += items[j].count;
        const preferred = normal - items[j].tail;
        const gap = Math.max(0, 1 - preferred / capacity);
        const squeeze = Math.max(0, (preferred - capacity) / capacity);
        const blank = Math.max(0, 1 - (max - items[j].tail) / capacity);
        const cost = 4 * blank * blank + gap * gap + 3 * squeeze * squeeze + (relaxedMin - items[j].tail > capacity ? 0.1 : 0) +
          (count === 1 && j === i ? 2 * gap : 0) + best[j + 1].cost;
        const pages = best[j + 1].pages + 1;
        if (!best[i] || pages < best[i].pages || (pages === best[i].pages && cost < best[i].cost)) {
          best[i] = { pages, cost, end: j + 1 };
        }
      }
    }
    const pages = [];
    for (let i = 0; i < n; i = best[i].end) pages.push(items.slice(i, best[i].end));
    // A page of one question is not a layout, even when its blank-space cost
    // looked cheaper than sharing the previous page.
    for (let p = 1; p < pages.length; p++) {
      const page = pages[p];
      const count = page.reduce((sum, item) => sum + item.count, 0);
      const prev = pages[p - 1];
      if (count !== 1 || prev.length < 2) continue;
      const combined = [prev[prev.length - 1]].concat(page);
      const height = combined.reduce((sum, item) => sum + item.min, 0) - combined[combined.length - 1].tightTail;
      if (height > capacity) continue;
      prev.pop();
      pages[p] = combined;
      if (!prev.length) pages.splice(p - 1, 1);
      p = Math.max(0, p - 2);
    }
    // The introduction stays with the first concept, rule, or figure that
    // fits. A following section is a different sheet, so it is not pulled.
    for (let p = 0; p < pages.length - 1; p++) {
      const page = pages[p];
      const openerOnly = page.some(item => item.box.querySelector('.opener'))
        && !page.some(item => item.box.querySelector('.concept, .rulebox, .def, .fig, li, .example'));
      if (!openerOnly) continue;
      let used = page.reduce((sum, item) => sum + item.normal, 0);
      const next = pages[p + 1];
      while (next.length && !next[0].scale && used + next[0].normal - next[0].tail <= capacity) {
        const moved = next.shift();
        page.push(moved);
        used += moved.normal;
      }
      if (!next.length) {
        pages.splice(p + 1, 1);
        p -= 1;
      }
    }
    return holdTogether(pages);
  }

  // A list of terms, or a short run of worked examples, should not start a
  // nearly blank next page. Shrink the whole group slightly — type and figures
  // together — when that is enough to keep it on one page. A long set that
  // would need more than a slight shrink stays split.
  const MIN_FIT = 0.8;
  function isDef(item) {
    const box = item.box;
    return !!box.querySelector('.def') && !box.querySelector('.rulebox, .concept, .example, .solution, .problem');
  }
  function applyFit(items, scale) {
    for (const item of items) {
      item.box.classList.remove('tight');
      item.box.style.zoom = String(scale);
      // Zoom both axes, then give the column back its full measure so the
      // text still runs the width of the page.
      item.box.style.width = (180 / scale) + 'mm';
    }
  }
  function stackedHeight(items) {
    return items.reduce((sum, item) => sum + item.box.getBoundingClientRect().height, 0);
  }
  function fitScale(items) {
    const prior = items.map(item => ({
      zoom: item.box.style.zoom,
      width: item.box.style.width,
      tight: item.box.classList.contains('tight')
    }));
    const restore = () => {
      items.forEach((item, i) => {
        item.box.style.zoom = prior[i].zoom;
        item.box.style.width = prior[i].width;
        item.box.classList.toggle('tight', prior[i].tight);
      });
    };
    if (stackedHeight(items) <= capacity && items.every(item => !item.box.style.zoom)) return 1;
    applyFit(items, 1);
    if (stackedHeight(items) <= capacity) {
      items.forEach(item => { item.box.style.zoom = ''; item.box.style.width = ''; });
      return 1;
    }
    applyFit(items, MIN_FIT);
    if (stackedHeight(items) > capacity) {
      restore();
      return 0;
    }
    let lo = MIN_FIT, hi = 1;
    for (let i = 0; i < 8; i++) {
      const mid = (lo + hi) / 2;
      applyFit(items, mid);
      if (stackedHeight(items) <= capacity - 1) lo = mid;
      else hi = mid;
    }
    applyFit(items, lo);
    if (stackedHeight(items) > capacity) {
      restore();
      return 0;
    }
    for (const item of items) {
      const h = item.box.getBoundingClientRect().height;
      item.scale = lo;
      item.normal = item.min = item.max = item.relaxedMin = h;
      item.tail = item.tightTail = 0;
    }
    return lo;
  }
  function holdTogether(pages) {
    const exampleRun = pages.length > 1 && pages.every(page =>
      page.length && page.every(item => item.box.querySelector('.example') && !item.scale));
    if (exampleRun && fitScale(pages.flat())) return [pages.flat()];
    for (let p = 0; p < pages.length - 1; p++) {
      const prev = pages[p];
      const next = pages[p + 1];
      if (!prev.some(isDef) || prev.some(item => item.scale) || next.some(item => item.scale)) continue;
      let take = 0;
      while (take < next.length && isDef(next[take])) take++;
      if (!take) continue;
      const combined = prev.concat(next.slice(0, take));
      if (!fitScale(combined)) continue;
      pages[p] = combined;
      pages[p + 1] = next.slice(take);
      if (!pages[p + 1].length) {
        pages.splice(p + 1, 1);
        p -= 1;
      }
    }
    return pages.filter(page => page.length);
  }

  // Measure the real final container; paired columns, stacked guidance and
  // image-sized work boxes do not respond linearly to changes in min-height.
  function balance(body, items) {
    // Keep normal typography whenever the page fits at its minimum writing
    // space; only pages that need it use the slightly tighter type/leading.
    for (const item of items) if (!item.scale && !item.wide) item.box.classList.remove('tight');
    if (body.getBoundingClientRect().height > capacity) {
      for (const item of items) item.box.classList.add('tight');
    }
    if (!items.some(i => !i.scale && i.spaces.length)) return;
    let lo = -1, hi = 1;
    setSpace(items, hi);
    if (body.getBoundingClientRect().height <= capacity) return;
    for (let i = 0; i < 10; i++) {
      const mid = (lo + hi) / 2;
      setSpace(items, mid);
      if (body.getBoundingClientRect().height <= capacity) lo = mid;
      else hi = mid;
    }
    setSpace(items, lo);
  }

  async function pack() {
    if (document.readyState !== 'complete') {
      await new Promise(resolve => window.addEventListener('load', resolve, { once: true }));
    }
    document.body.getBoundingClientRect(); // requesting layout starts needed web fonts
    if (document.fonts) await document.fonts.ready;

    const sheets = Array.from(document.querySelectorAll('section.sheet'));
    const measured = [];
    for (const [index, sheet] of sheets.entries()) {
      const items = units(sheet);
      if (!items.length) continue;
      const staging = make('page-content');
      sheet.replaceChildren(staging);
      measure(items, staging);
      const group = partition(items);
      for (const [pageIndex, pageItems] of group.entries()) {
        const page = sheet.cloneNode(false);
        if (pageIndex) page.removeAttribute('id');
        page.dataset.group = String(index + 1);
        page.dataset.page = String(measured.length + 2); // page 1 is the cover
        const body = make('page-content');
        page.append(body);
        body.append(...pageItems.map(i => i.box));
        sheet.before(page);
        balance(body, pageItems);
        // Use the last few millimetres between activities rather than making
        // an individual answer box taller. Leave short, intentional pages alone.
        if (pageItems.length > 1 && body.querySelector('.practice,.example,.solution')) {
          const spare = capacity - body.getBoundingClientRect().height - 1;
          const gap = Math.min(2.5 * mm, spare / (pageItems.length - 1));
          if (gap > 1) for (const i of pageItems.slice(1)) i.box.style.marginTop = gap + 'px';
        }
        const used = body.getBoundingClientRect().height;
        const rows = pageItems.filter(i => i.row);
        const numbers = Array.from(body.querySelectorAll('.pnum'), e => Number(e.textContent));
        const questionIds = Array.from(body.querySelectorAll('.problem'), e => e.dataset.questionId);
        // Estimate additions with like-sized rows, without treating examples
        // or a lone single-column tail in a two-column section as a pair.
        const last = rows[rows.length - 1];
        const pair = !!last && last.row.classList.contains('pair');
        const like = rows.filter(i => i.row.classList.contains('pair') === pair);
        const avg = like.reduce((sum, {row}) => sum + row.getBoundingClientRect().height + (parseFloat(getComputedStyle(row).marginBottom) || 0), 0) / (like.length || 1);
        // The printer's room is after writing space is distributed. Generation
        // may reclaim that optional space, but not hard content or other pages.
        const natural = pageItems.reduce((sum, i) => sum + i.normal, 0) - pageItems[pageItems.length - 1].tail;
        measured.push({
          page: Number(page.dataset.page), group: index + 1, numbers, questionIds,
          problems: numbers.length, perRow: pair ? 2 : 1, avg,
          used, capacity, fill: used / capacity, room: Math.max(0, capacity - used),
          topUp: { fill: natural / capacity, room: Math.max(0, capacity - natural),
            avg: like.reduce((sum, i) => sum + i.rowHeight, 0) / (like.length || 1) },
          minScale: Math.min(1, ...pageItems.map(i => i.scale || 1))
        });
      }
      sheet.remove();
    }
    report = measured;
    return report;
  }

  window.packWorkbookPages = () => packing || (packing = pack());
  window.workbookPageReport = () => report || window.packWorkbookPages();
  window.packWorkbookPages();
};
