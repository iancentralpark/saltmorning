'use strict';

const MAX_OVERFLOW = 1.5;

// Runs inside Chromium in print media, both on the final numbered unit and
// on the actual document sent to printToPDF (including cover and clinics).
function readSheets() {
  return [...document.querySelectorAll('.a4-sheet')].map((sheet, index) => {
    const body = sheet.querySelector('.sheet-body, .cover');
    const page = index + 1;
    if (!body) throw new Error(page + '쪽 본문 누락');
    const rect = body.getBoundingClientRect();
    const style = getComputedStyle(body);
    const start = rect.top + parseFloat(style.paddingTop);
    const cap = rect.bottom - parseFloat(style.paddingBottom) - start;
    if (cap <= 0 || !rect.width) throw new Error(page + '쪽 인쇄 영역 누락');
    const used = body.lastElementChild ? body.lastElementChild.getBoundingClientRect().bottom - start : 0;
    let overflow = Math.max(0, used - cap, body.scrollHeight - body.clientHeight,
      sheet.scrollHeight - sheet.clientHeight, sheet.scrollWidth - sheet.clientWidth);
    for (const el of body.querySelectorAll('.sheet-fit, .sheet-fit > *, .clinic-table, .review-table, .cornell-frame, .cornell-main, .cornell-summary')) {
      const box = el.getBoundingClientRect();
      overflow = Math.max(overflow, rect.left - box.left, box.right - rect.right, rect.top - box.top, box.bottom - rect.bottom);
    }
    // The banner intentionally bleeds into both margins. Check its text and
    // the individual column widths instead of treating the bleed as a leak.
    for (const el of sheet.querySelectorAll('.flow-row, .q-item, .q-body, .ans-row, .hero-copy, .run-series, .sheet-foot, '
      + '.cover-hero, .cover-index, .cover-name, .cover-bottom, .review-table, .clinic-table, .cornell-frame, .cornell-colhead, .cornell-sumhead')) {
      if (el.querySelector('.unit-hero')) continue;
      // Tall Korean glyphs may extend into the banner's own vertical padding.
      // Only the banner parent (not the title's line box) can clip them.
      overflow = Math.max(overflow, el.scrollWidth - el.clientWidth);
      if (!el.matches('.hero-copy')) overflow = Math.max(overflow, el.scrollHeight - el.clientHeight);
    }
    const last = body.querySelector('.sheet-fit > :last-child > :last-child');
    if (last?.matches('.q-lead, .sec-head, .unit-hero')) throw new Error(page + '쪽 제목만 남았습니다.');
    for (const lead of sheet.querySelectorAll('.q-lead')) {
      const next = lead.parentElement.nextElementSibling?.querySelector('.q-num');
      const range = lead.querySelector('.q-range')?.innerText;
      if (!next || !range?.startsWith(next.innerText + '–')) throw new Error(page + '쪽 문항 묶음 누락');
    }
    for (const cell of sheet.querySelectorAll('th, td')) {
      if (cell.innerText.trim() === ';') throw new Error(page + '쪽 표 셀에 세미콜론이 남았습니다.');
    }
    const items = [...sheet.querySelectorAll('.q-item, .csat, .ans-row')].map((el) => {
      const label = el.querySelector('.q-num, .csat-label, .ans-badge');
      const answer = el.matches('.ans-row');
      const content = answer ? el.querySelector('.ans-key') : el.querySelector('.q-body, .csat-ask, .csat .mc-stack');
      const visible = (node) => node?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      if (!visible(el) || !visible(label) || !visible(content)
        || !(answer ? content.innerText.replace(/^(?:정답|관찰 예시)\s*/, '') : content.innerText).trim()) {
        throw new Error(page + '쪽 문항 또는 정답 누락: ' + el.dataset.qid);
      }
      return { id: el.dataset.qid, number: label.innerText.match(/\d+$/)?.[0], answer, text: el.innerText };
    });
    return {
      page, overflow, fill: cap > 0 ? Math.round(used / cap * 1000) / 1000 : 0,
      cover: sheet.matches('.cover-sheet'), blank: sheet.matches('.blank-sheet'),
      clinic: sheet.matches('.clinic-sheet'), cornell: sheet.matches('.cornell-sheet'), opener: sheet.matches('.sheet-open'),
      ids: sheet.dataset.printedIds ? JSON.parse(sheet.dataset.printedIds) : null,
      footer: sheet.querySelector('.page-pill')?.innerText,
      text: sheet.innerText, bodyText: body.innerText, items
    };
  });
}

// Leftover bind tokens and broken entities. Applied to DOM text and to each
// PDF text item (and to a spaced join of items).
const MARKER_RE = /\{\{|\}\}|\{(?:QNUM|LEAD|blank|hl|symbol|target)\b|\bQNUM\b|&;/i;
const CORRUPT_RE = /[\u0000\uFFFD]/;

function checkText(text, label) {
  if (MARKER_RE.test(text) || CORRUPT_RE.test(text)) {
    throw new Error(label + ': 미처리 표식 또는 깨진 문자');
  }
}

// pdf.js returns one item per glyph run. Joining with '' glues the end of one
// block to the start of the next (e.g. "&" + ";" → false "&;"). DOM innerText
// already inserts whitespace there. U+0000 / U+FFFD also appear when a CID
// font lacks ToUnicode — not a leftover HTML token. Screen markers per item
// and on a spaced join; leave corrupt-char detection to the DOM pass.
function checkPdfText(items, label) {
  for (const item of items) {
    if (MARKER_RE.test(String(item.str || ''))) {
      throw new Error(label + ': 미처리 표식 또는 깨진 문자');
    }
  }
  const joined = items.map((item) => String(item.str || '').replace(CORRUPT_RE, '')).join(' ');
  if (MARKER_RE.test(joined)) {
    throw new Error(label + ': 미처리 표식 또는 깨진 문자');
  }
}

async function inspectPrint(page, { edition, pageCount, printedIds, toc, summary }) {
  const sheets = await page.evaluate(readSheets);
  if (!sheets.length || sheets.length !== pageCount) throw new Error(edition + ' 인쇄 쪽수 불일치');
  const bound = sheets[0].cover;
  if (bound && (!sheets[1]?.blank || !sheets[2]?.blank)) throw new Error('표지 뒤 빈 쪽 누락');
  // Volume binds pass an array of per-unit rows; a single-unit preview passes
  // one summary object. Treat both the same way for the printed-count check.
  const rows = Array.isArray(summary) ? summary : (summary ? [summary] : null);
  const chapters = [];
  for (const sheet of sheets) {
    const label = edition + ' ' + sheet.page + '쪽';
    checkText(sheet.text, label);
    if (bound && sheet.page <= 3) continue;
    if (sheet.footer !== `PAGE ${sheet.page} / ${pageCount}` || !sheet.bodyText.trim()) {
      throw new Error(label + ': 본문 또는 쪽번호 누락');
    }
    if ((sheet.clinic || sheet.cornell) && bound) continue;
    if (sheet.opener) {
      if (!sheet.ids?.length || new Set(sheet.ids).size !== sheet.ids.length) {
        throw new Error(label + ': 인쇄 문항 목록 누락 또는 중복');
      }
      chapters.push({ page: sheet.page, ids: sheet.ids, count: 0, length: 0 });
    }
    const chapter = chapters.at(-1);
    if (!chapter) throw new Error(label + ': 단원 시작 누락');
    chapter.length++;
    for (const item of sheet.items) {
      if (item.id !== chapter.ids[chapter.count] || item.answer !== (edition === 'answer')
        || item.number !== String(chapter.count + 1).padStart(2, '0')) {
        throw new Error(label + ': 문항·정답 순서 불일치: ' + item.id);
      }
      chapter.count++;
    }
  }
  // The whole volume may be odd: the unnumbered cover and two blank leaves
  // precede the even-length chapters and optional clinic tail.
  if (!chapters.length || (!bound && chapters.length !== 1) || (toc && chapters.length !== toc.length)) {
    throw new Error(edition + ' 단원 수 불일치');
  }
  chapters.forEach((chapter, i) => {
    if (chapter.length % 2 || (toc && chapter.page !== toc[i].page)) {
      throw new Error(edition + ' ' + chapter.page + '쪽: 단원 짝수 조판 오류');
    }
    if (chapter.count !== chapter.ids.length
      || (printedIds && JSON.stringify(printedIds) !== JSON.stringify(chapter.ids))
      || (rows && chapter.count !== rows[i]?.printedQuestions)) {
      throw new Error(edition + ' ' + chapter.page + '쪽: 인쇄 문항·정답 누락');
    }
  });
  const pages = sheets.map(({ page, overflow, fill }) => ({ page, overflow, fill }));
  return { sheets, fit: { pages, max: Math.max(...pages.map((p) => p.overflow)) } };
}

function assertFits(fit, edition) {
  const bad = fit.pages.find((p) => !Number.isFinite(p.overflow) || p.overflow > MAX_OVERFLOW);
  if (bad) throw new Error(`${edition} ${bad.page}쪽: A4 인쇄 영역 ${bad.overflow.toFixed(2)}px 초과`);
}

// Chromium paints columns, running headers and footers in different orders
// and PDF.js may split Korean runs at every syllable. Compare content per
// question, not a literal HTML substring or the order of a page's text runs.
function letters(text) {
  return text.normalize('NFKC').replace(/[^\p{L}\p{N}]/gu, '');
}

// Include unnumbered material (concepts, notes, dictation answers, cover).
// The print stream can reorder cells and add list markers, but should not
// lose any of the body's Korean, Latin or numeric characters.
function containsBody(content, bodyText) {
  const counts = new Map();
  for (const ch of content) counts.set(ch, (counts.get(ch) || 0) + 1);
  for (const ch of letters(bodyText)) {
    if (!counts.get(ch)) return false;
    counts.set(ch, counts.get(ch) - 1);
  }
  return true;
}

async function verifyPdf(pdf, sheets, edition) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: new Uint8Array(pdf), useSystemFonts: true });
  try {
    const doc = await task.promise;
    if (doc.numPages !== sheets.length) throw new Error(`${edition} PDF 쪽수 불일치: ${doc.numPages}/${sheets.length}`);
    for (const sheet of sheets) {
      const page = await doc.getPage(sheet.page);
      const label = edition + ' PDF ' + sheet.page + '쪽';
      const { width, height } = page.getViewport({ scale: 96 / 72 });
      if (Math.abs(width - 210 * 96 / 25.4) > MAX_OVERFLOW || Math.abs(height - 297 * 96 / 25.4) > MAX_OVERFLOW) {
        throw new Error(label + ': A4 크기 불일치');
      }
      const { items } = await page.getTextContent();
      const text = items.map((item) => item.str).join('');
      checkPdfText(items, label);
      // A semicolon is also valid English punctuation. Fail only for a
      // semicolon-only table cell (DOM check) or one introduced in print.
      if (text.split(';').length > sheet.text.split(';').length) throw new Error(label + ': 세미콜론 오류');
      const content = letters(text);
      if (sheet.blank ? content : !content || !containsBody(content, sheet.bodyText)
        || (sheet.footer && !content.includes(letters(sheet.footer)))) {
        throw new Error(label + ': 본문 또는 쪽번호 불일치');
      }
      for (const item of sheet.items) {
        if (!content.includes(letters(item.text))) throw new Error(label + ': 문항 또는 정답 누락: ' + item.id);
      }
      page.cleanup();
    }
  } finally {
    await task.destroy();
  }
}

module.exports = { MAX_OVERFLOW, inspectPrint, assertFits, verifyPdf };
