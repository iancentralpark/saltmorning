'use strict';

const board = require('../../../public/tools/textbook-board');
const { launchChromium } = require('../chromiumLaunch');

function invalid(message) {
  return Object.assign(new Error(message), { statusCode: 400 });
}

function visible(deck) {
  const slides = (deck?.slides || []).filter(s => !s.hidden);
  if (!slides.length) throw invalid('표시할 슬라이드가 없습니다.');
  return { ...deck, slides };
}

function scriptHtml(deck) {
  const escape = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const title = escape(deck.title);
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · 강의 대본</title>
    <style>body{max-width:48rem;margin:auto;padding:2rem;font:18px/1.7 sans-serif;overflow-wrap:anywhere}
    section{border-top:2px solid #2F6B4F;break-inside:avoid}h2{color:#245540}p{white-space:pre-wrap}
    aside{background:#eef7ef;padding:.5rem 1rem;margin-bottom:1rem}</style></head>
    <body><h1>${title} · 강의 대본</h1>${deck.slides.map((s, i) => `
    <section><h2>${i + 1}. ${escape(s.heading)}</h2><p>${escape(s.script)}</p>
    ${s.notes ? `<aside>메모<p>${escape(s.notes)}</p></aside>` : ''}</section>`).join('')}</body></html>`;
}

// Validate and export the same layout, including every answer, in one browser.
async function withBoard(deck, run) {
  const viewport = { width: 1600, height: 900, deviceScaleFactor: 1 };
  const browser = await launchChromium({ defaultViewport: viewport });
  try {
    const page = await browser.newPage();
    await page.setContent(board.html(deck, { preview: true, showAll: true }));
    const failed = await page.evaluate(async () => {
      await document.fonts.ready;
      return [...document.querySelectorAll('.slide')].flatMap((slide, i) => {
        const box = slide.querySelector('.content');
        const bounds = box.getBoundingClientRect();
        const overflow = box.scrollHeight > box.clientHeight || box.scrollWidth > box.clientWidth ||
          [...box.querySelectorAll('[data-text]')].some(el => {
            const r = el.getBoundingClientRect();
            return r.bottom > bounds.bottom + 1 || r.right > bounds.right + 1 || r.left < bounds.left - 1;
          });
        return overflow ? [i + 1] : [];
      });
    });
    if (failed.length) throw invalid(`${failed.join(', ')}번 슬라이드의 내용이 화면을 초과합니다. 슬라이드를 나눠 주세요.`);
    if (run) return await run(page);
  } finally {
    await browser.close();
  }
}

async function validateDeck(deck) {
  await withBoard(visible(deck));
}

// Keep the background, rules, badge and table grid as artwork. Text boxes use
// the actual fitted DOM coordinates rather than a second, lossy slide schema.
function editableText() {
  const boxes = [];
  for (const el of document.querySelectorAll('.slide.active [data-text]')) {
    const style = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const inset = side => parseFloat(style[`padding${side}`]) + parseFloat(style[`border${side}Width`]);
    const color = node => getComputedStyle(node).color.match(/\d+/g).slice(0, 3)
      .map(v => Number(v).toString(16).padStart(2, '0')).join('');
    if (el.textContent) boxes.push({
      x: r.x + inset('Left'), y: r.y + inset('Top'),
      w: r.width - inset('Left') - inset('Right'), h: r.height - inset('Top') - inset('Bottom'),
      size: parseFloat(style.fontSize), bold: Number(style.fontWeight) >= 700,
      runs: [...el.childNodes].map(node => ({
        text: node.textContent,
        options: node.nodeType === 3 ? { color: color(el) } : { color: color(node), underline: true }
      }))
    });
  }
  return boxes;
}

async function pptx(page, deck, editable) {
  const PptxGenJS = require('pptxgenjs');
  const file = new PptxGenJS();
  file.layout = 'LAYOUT_WIDE';
  file.title = deck.title;
  file.author = 'Salt Morning';
  for (const [index, s] of deck.slides.entries()) {
    await page.evaluate(i => {
      document.querySelectorAll('.slide').forEach((slide, n) => slide.classList.toggle('active', n === i));
      document.querySelectorAll('.active .reveal').forEach(r => r.classList.add('shown'));
    }, index);
    const slide = file.addSlide();
    const boxes = editable ? await page.evaluate(editableText) : [];
    const hide = editable && await page.addStyleTag({ content:
      '[data-text],mark,.blank,.blank-ans{color:transparent!important;text-shadow:none!important;text-decoration:none!important;border-bottom-color:transparent!important}' });
    const png = await page.screenshot({ type: 'png', encoding: 'base64' });
    if (hide) await hide.evaluate(el => el.remove());
    slide.addImage({ data: `data:image/png;base64,${png}`, x: 0, y: 0, w: '100%', h: '100%' });
    // 1600 × 900 px / 13⅓ × 7½ in = 120 px/in.
    for (const b of boxes) slide.addText(b.runs, {
      x: b.x / 120, y: b.y / 120, w: b.w / 120, h: b.h / 120,
      fontSize: b.size * 72 / 120, fontFace: 'Noto Sans KR', bold: b.bold,
      margin: 0, paraSpaceAfter: 0, valign: 'middle', fit: 'shrink'
    });
    const notes = [s.script, s.notes].filter(Boolean).join('\n\n');
    if (notes) slide.addNotes(notes);
  }
  return Buffer.from(await file.write({ outputType: 'nodebuffer' }));
}

async function exportDeck(deck, format) {
  const data = visible(deck);
  if (format === 'script') return Buffer.from(scriptHtml(data));
  if (!['html', 'pdf', 'pptx', 'editable'].includes(format)) throw invalid('지원하지 않는 내보내기 형식입니다.');
  return withBoard(data, async page => {
    if (format === 'html') return Buffer.from(board.html(data, { presenter: true }));
    if (format === 'pdf') return Buffer.from(await page.pdf({ printBackground: true, preferCSSPageSize: true }));
    return pptx(page, data, format === 'editable');
  });
}

module.exports = { exportDeck, validateDeck };
