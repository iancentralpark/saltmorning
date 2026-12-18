(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TextbookBoard = factory();
})(typeof window === 'undefined' ? globalThis : window, function () {
  'use strict';

  const labels = {
    HOOK: '도입예문', FORMULA: '핵심 규칙', ONE_LINER: '한줄 예문', USAGE: '용법 구분',
    PAIR: '짝꿍 표현', FORMS: '형태 변화', TRAP: '비문 ↔ 정문', BAN: '예외·금지',
    TRANSFORM: '전환 공식', FUN: '어원·배경', CONCEPT_CHECK: '개념 확인',
    QUIZ: '내신 퀴즈', CLOSER: '마무리', TABLE: '정리표', DICTATION: '강의 예문',
    WORKED: '문제 풀이', REVIEW: '복습'
  };

  // grammarLectureSlidesService.chalkBoardCss, in 1600×900 design coordinates.
  // One em in .content = one design vw, scaled as a unit during fitting.
  const css = `
  @page { size: 1600px 900px; margin: 0 }
  * { box-sizing: border-box }
  html,body { margin:0; background:#1a1a1a; color:white; font-family:"Noto Sans KR","Apple SD Gothic Neo",sans-serif }
  .stage { position:absolute; left:50%; top:50%; width:1600px; height:900px; transform-origin:0 0 }
  .slide { position:absolute; inset:0; background:#2F6B4F; color:#F7F1DE; visibility:hidden }
  .slide.active { visibility:visible }
  .teacher-zone { position:absolute; inset:0 0 0 75%; border-left:2px dashed rgba(255,255,255,.18); pointer-events:none }
  .content { position:absolute; inset:64px 448px 64px 64px; font-size:16px; overflow-wrap:anywhere }
  [data-text] { white-space:pre-wrap }
  .badge { display:inline-block; max-width:100%; font-size:1.1em; font-weight:800; letter-spacing:.04em;
    color:#245540; background:var(--accent); padding:.25em .7em; border-radius:999px; margin-bottom:1.091em }
  h1,h2 { font-weight:900; word-break:keep-all; text-wrap:balance }
  h1 { margin:0 0 .333em; font-size:3.6em; color:#fff; line-height:1.2 }
  h2 { margin:0 0 .5em; font-size:2.8em; color:var(--accent); line-height:1.25 }
  .lines { list-style:none; padding:0; margin:0 }
  .lines li { font-size:2em; font-weight:800; line-height:1.45; margin:.275em 0; word-break:keep-all;
    text-shadow:0 1px 0 rgba(0,0,0,.25) }
  .formula { margin:.417em 0; padding:.5em .583em; border:3px solid var(--accent); border-radius:12px;
    font-size:2.4em; font-weight:900; color:#fff; background:rgba(0,0,0,.12) }
  .ex { margin:.7em 0 }
  .en { font-size:2em; font-weight:800; color:#fff }
  .ko { font-size:1.4em; font-weight:600; color:#C8F0D8; opacity:.95 }
  .trap { margin:.444em 0; font-size:1.8em; font-weight:800 }
  .w { color:#FFB4A8 } .r { color:#B8F0C8 }
  .quiz { margin-top:.8em }
  .q { font-size:2em; font-weight:900; margin-bottom:.4em; word-break:keep-all; line-height:1.35 }
  .c { font-size:1.7em; font-weight:700; margin:.206em 0 }
  .pagenum { position:absolute; left:4%; bottom:3%; font-size:17.6px; color:rgba(247,241,222,.7) }
  table { width:100%; table-layout:fixed; border-collapse:collapse; font-size:1.65em; font-weight:700 }
  th,td { padding:.25em .5em; border:2px solid #ffffff55; text-align:left; word-break:keep-all }
  th { background:#245540; color:var(--accent) }
  mark { color:var(--accent); background:transparent; text-decoration:underline }
  div.reveal { color:var(--accent); font-size:1.8em; font-weight:800; margin-top:.3em; opacity:0 }
  div.reveal.shown { opacity:1 }
  .blank { display:inline-block; min-width:2.2em; padding:0 .2em; margin:0 .06em;
    border-bottom:.1em solid rgba(247,241,222,.85); color:var(--accent); text-align:center;
    vertical-align:baseline; line-height:1.2 }
  .blank.blank-wrap { display:inline; min-width:0; padding:0 .12em; text-align:left;
    -webkit-box-decoration-break:clone; box-decoration-break:clone }
  .blank-ans { opacity:0 }
  .blank.shown { border-bottom-color:var(--accent) }
  .blank.shown .blank-ans { opacity:1 }
  .hud { position:fixed; bottom:10px; left:50%; transform:translateX(-50%); display:flex; gap:6px;
    align-items:center; background:#000b; border-radius:99px; padding:5px 10px; white-space:nowrap; font-size:13px }
  button { background:#ffffff2e; border:0; border-radius:99px; color:white; padding:6px 10px; cursor:pointer }
  button:hover { background:#ffffff47 }
  .blackout::after { content:""; position:fixed; inset:0; background:black }
  body.recording .hud, body.recording .teacher-zone { display:none }
  body.recording { cursor:none }
  @media screen {
    body.student { overflow:hidden }
    .overflow::before { content:"내용 초과 · 슬라이드를 나누세요"; position:absolute; right:20px; top:20px;
      padding:12px; background:#991b1b; color:white; font-size:22px }
  }
  @media screen and (max-height:800px), screen and (max-width:1400px) {
    .hud { left:auto; right:1vw; transform:none; max-width:25vw; flex-wrap:wrap;
      justify-content:center; border-radius:12px; padding:4px; gap:3px; font-size:12px }
    button { padding:5px 8px }
  }
  @media print {
    .hud,.blackout::after { display:none }
    .stage { position:static; height:auto; transform:none!important }
    .slide { position:relative; width:1600px; height:900px; visibility:visible; break-after:page; print-color-adjust:exact; overflow:hidden }
    div.reveal, .blank .blank-ans { opacity:1 }
    .blank { border-bottom-color:var(--accent) }
  }`;

  function escape(value) {
    return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function render(slide, index, count) {
    const { kind, blockType, lines = [], quiz, table } = slide;
    const accent = /^#(?:[\da-f]{3}|[\da-f]{6})$/i.test(slide.accent) ? slide.accent : '#FFE08A';
    const terms = (slide.highlights || []).filter(Boolean).sort((a, b) => b.length - a.length);
    const pattern = terms.length && new RegExp('(' + terms.map(t => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'gi');
    const reveals = Array.isArray(slide.reveals) ? slide.reveals : [];
    const allowInlineBlanks = blockType !== 'QUIZ' && reveals.length > 0;
    let revealIndex = 0;
    function highlight(value) {
      return pattern ? String(value ?? '').split(pattern).map((part, i) =>
        i % 2 ? `<mark>${escape(part)}</mark>` : escape(part)).join('') : escape(value);
    }
    function text(value, inlineBlanks = false) {
      const raw = String(value ?? '');
      if (!inlineBlanks || !allowInlineBlanks || revealIndex >= reveals.length || !/_{3,}/.test(raw)) {
        return highlight(raw);
      }
      return raw.split(/(_{3,})/).map((part, i) => {
        if (i % 2 === 0) return highlight(part);
        if (revealIndex >= reveals.length) return escape(part);
        const answer = String(reveals[revealIndex++] ?? '');
        const wrap = answer.length > 18 ? ' blank-wrap' : '';
        return `<span class="blank reveal${wrap}"><span class="blank-ans">${escape(answer)}</span></span>`;
      }).join('');
    }
    const label = kind === 'title' ? 'GRAMMAR LECTURE' : kind === 'section' ? 'NEXT'
      : Object.hasOwn(labels, blockType) ? labels[blockType] : blockType;
    const badge = [label, slide.step, slide.questionNumber != null && `Q${slide.questionNumber}`,
      slide.page != null && `p. ${slide.page}`].filter(Boolean).join(' · ');
    const tag = kind === 'section' || kind === 'title' ? 'h1' : 'h2';
    const row = (cells, cell) => '<tr>' + cells.map(v => `<${cell} data-text>${text(v, true)}</${cell}>`).join('') + '</tr>';
    const headingHtml = text(slide.heading, true);
    const linesHtml = blockType === 'FORMULA' && lines.length === 1
      ? `<div class="formula" data-text>${text(lines[0], true)}</div>`
      : `<ul class="lines">${lines.map(l => `<li data-text>${text(l, true)}</li>`).join('')}</ul>`;
    const examplesHtml = (slide.examples || []).map(e =>
      `<div class="ex"><div class="en" data-text>${text(e.en, true)}</div><div class="ko" data-text>${text(e.ko, true)}</div></div>`).join('');
    const wrongRightHtml = (slide.wrongRight || []).map(w =>
      `<div class="trap"><div class="w" data-text>❌ ${text(w.wrong, true)}</div><div class="r" data-text>⭕ ${text(w.right, true)}</div></div>`).join('');
    const tableHtml = table
      ? `<table>${row(table.headers || [], 'th')}${(table.rows || []).map(r => row(r, 'td')).join('')}</table>`
      : '';
    const quizHtml = quiz
      ? `<div class="quiz"><div class="q" data-text>${text(quiz.prompt)}</div>${(quiz.choices || []).map(c => `<div class="c" data-text>${text(c)}</div>`).join('')}</div>`
      : '';
    const remainingRevealsHtml = reveals.slice(revealIndex).map(r =>
      `<div class="reveal" data-text>${highlight(r)}</div>`).join('');
    return `<section class="slide" style="--accent:${accent}" data-size="${Number(slide.fontSize) || 100}">
      <div class="teacher-zone"></div><div class="content">
      ${badge ? `<div class="badge" data-text>${escape(badge)}</div>` : ''}
      <${tag} data-text>${headingHtml}</${tag}>
      ${linesHtml}
      ${examplesHtml}
      ${wrongRightHtml}
      ${tableHtml}
      ${quizHtml}
      ${remainingRevealsHtml}
      </div><div class="pagenum" data-text>${index + 1} / ${count}</div></section>`;
  }

  // Serialized into the standalone document. Keep all runtime dependencies local.
  function play(preview, showAll, scripts) {
    const stage = document.querySelector('.stage');
    const slides = [...stage.children];
    if (!slides.length) return;
    const answers = slides.map(s => [...s.querySelectorAll('.reveal')]);
    let i = 0, step = 0, popup, timer, started = Date.now();
    if (showAll) answers.flat().forEach(r => r.classList.add('shown'));
    function resize() {
      const scale = Math.min(innerWidth / 1600, innerHeight / 900);
      stage.style.transform = `scale(${scale}) translate(-50%,-50%)`;
    }
    function fit(slide) {
      const box = slide.querySelector('.content');
      // Invisible answers still participate in layout so nothing moves on reveal.
      const fits = size => {
        box.style.fontSize = size + 'px';
        return box.scrollHeight <= box.clientHeight && box.scrollWidth <= box.clientWidth;
      };
      let low = 9, high = Math.max(low, Math.min(64, Number(slide.dataset.size) * .16));
      if (fits(high)) return;
      while (high - low > .1) {
        const mid = (high + low) / 2;
        if (fits(mid)) low = mid;
        else high = mid;
      }
      slide.classList.toggle('overflow', !fits(low));
    }
    function tick() {
      if (!popup || popup.closed) return clearInterval(timer);
      const seconds = Math.floor((Date.now() - started) / 1000);
      popup.document.querySelector('time').textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    }
    function updatePresenter(progress) {
      if (!popup || popup.closed) return;
      const doc = popup.document;
      doc.querySelector('strong').textContent = progress + (document.body.classList.contains('blackout') ? ' · 암전' : '');
      doc.querySelector('pre').textContent = scripts[i];
      const pair = doc.querySelector('main');
      pair.replaceChildren();
      for (const s of slides.slice(i, i + 2)) {
        const frame = doc.createElement('div');
        const clone = s.cloneNode(true);
        clone.classList.add('active');
        if (s !== slides[i]) clone.querySelectorAll('.reveal').forEach(r => r.classList.add('shown'));
        frame.append(clone);
        pair.append(frame);
      }
      tick();
    }
    function present() {
      if (!scripts) return;
      if (popup && !popup.closed) return popup.focus();
      popup = window.open('', '_blank', 'width=1050,height=760');
      if (!popup) return alert('발표자 창을 열려면 팝업을 허용해 주세요.');
      const doc = popup.document;
      doc.head.append(document.querySelector('style').cloneNode(true));
      doc.title = '발표자';
      doc.body.innerHTML = `<style>body{padding:2vw}main{display:flex;gap:2vw;margin:1em 0}
        main>div{width:47vw;aspect-ratio:16/9;position:relative;container-type:inline-size}
        .slide{width:1600px;height:900px;transform-origin:0 0;transform:scale(var(--scale))}
        pre{font:22px/1.6 sans-serif;white-space:pre-wrap;overflow-wrap:anywhere}</style>
        <strong></strong> · <time></time> · 현재 / 다음 <main></main><pre></pre>`;
      const scale = () => doc.body.style.setProperty('--scale', popup.innerWidth * .47 / 1600);
      scale();
      popup.addEventListener('resize', scale);
      popup.addEventListener('keydown', key);
      doc.querySelector('main').onclick = next;
      timer = setInterval(tick, 1000);
      draw();
    }
    function draw() {
      slides.forEach((s, n) => s.classList.toggle('active', n === i));
      answers[i].forEach((r, n) => r.classList.toggle('shown', showAll || n < step));
      if (preview) return;
      const progress = `${i + 1} / ${slides.length}` + (!showAll && answers[i].length ? ` · ${step}/${answers[i].length}` : '');
      document.querySelector('output').textContent = progress;
      updatePresenter(progress);
    }
    function next() {
      if (!showAll && step < answers[i].length) step++;
      else if (i < slides.length - 1) { i++; step = 0; }
      draw();
    }
    function previous() {
      if (step) step--;
      else if (i) { i--; step = showAll ? 0 : answers[i].length; }
      draw();
    }
    function action(k) {
      switch (k) {
        case 'arrowright': case ' ': return next();
        case 'arrowleft': return previous();
        case 'p': return present();
        case 'h': document.body.classList.toggle('recording'); break;
        case 'b': document.body.classList.toggle('blackout'); break;
        case 'r': i = step = 0; started = Date.now(); document.body.classList.remove('blackout'); break;
        case 'f': return document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.();
        default: return;
      }
      draw();
    }
    function key(event) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === ' ') event.preventDefault();
      action(event.key.toLowerCase());
    }
    resize();
    window.addEventListener('resize', resize);
    slides.forEach(fit);
    draw();
    if (!preview) {
      window.addEventListener('keydown', key);
      window.addEventListener('click', e => {
        if (document.body.classList.contains('blackout')) return action('b');
        if (!e.target.closest('.hud')) next();
        else if (e.target.dataset.key) action(e.target.dataset.key);
      });
    }
  }

  function html(deck, { preview = false, presenter = false, showAll = false, position } = {}) {
    const slides = deck.slides.filter(s => preview || !s.hidden);
    const scripts = presenter && !preview ? slides.map(s => [s.script, s.notes].filter(Boolean).join('\n\n')) : null;
    const args = JSON.stringify([!!preview, !!showAll, scripts]).replace(/</g, '\\u003c');
    return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>${escape(deck.title)}</title><style>${css}</style></head><body class="student">
      <main class="stage">${slides.map((s, i) => render(s, position?.index ?? i, position?.count ?? slides.length)).join('')}</main>
      ${preview ? '' : `<nav class="hud"><button data-key="arrowleft">←</button><output></output><button data-key="arrowright">→</button>
        <button data-key="f" title="전체 화면">F</button><button data-key="b" title="암전">B</button><button data-key="r" title="처음부터">R</button>
        ${presenter ? '<button data-key="p">발표자 P</button><button data-key="h" title="H로 조작 버튼과 안내선 숨기기 / 다시 표시">녹화용 H</button>' : ''}</nav>`}
      <script>(${play.toString()})(...${args});</script></body></html>`;
  }

  return { html };
});
