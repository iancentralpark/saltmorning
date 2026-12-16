/* Unit-scoped lecture editor. The host owns authenticated requests and downloads. */
(() => {
  'use strict';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  const button = (action, label, disabled = false, style = '') =>
    `<button type="button" data-action="${action}" class="${style}" ${disabled ? 'disabled' : ''}>${esc(label)}</button>`;
  const types = {
    HOOK: '도입', FORMULA: '핵심 공식', ONE_LINER: '한 줄 예문', USAGE: '용법',
    PAIR: '짝 표현', FORMS: '형태 변화', TRAP: '오류 교정', BAN: '주의 사항',
    TRANSFORM: '문장 전환', FUN: '읽을거리', CONCEPT_CHECK: '개념 확인',
    QUIZ: '퀴즈', CLOSER: '마무리', TABLE: '표', DICTATION: '강의 예문',
    WORKED: '풀이', REVIEW: '복습'
  };
  const formats = { html: '강의 HTML', script: '강의 대본', pdf: 'PDF', pptx: 'PPTX', editable: '편집용 PPTX', json: 'JSON' };
  const versions = { confirm: '현재 버전 확정', restoreOriginal: '최초 생성본 복원', restoreConfirmed: '확정본 복원', restorePrevious: '직전 버전 복원' };
  const uid = () => 'manual-' + (crypto.randomUUID?.() || crypto.getRandomValues(new Uint32Array(4)).join('-'));
  const lines = text => text ? text.split('\n') : [];
  const count = n => String(n).padStart(2, '0');
  const frame = title => `<iframe title="${title}" sandbox="allow-scripts" tabindex="-1"></iframe>`;

  function field(path, title, value, type = 'text', rows = 3) {
    const attr = `data-field="${path}"`;
    let control;
    if (typeof type === 'object') {
      control = `<select ${attr}>${Object.entries(type).map(([key, name]) =>
        `<option value="${key}" ${key === value ? 'selected' : ''}>${name}</option>`).join('')}</select>`;
    } else if (type === 'area') {
      control = `<textarea ${attr} rows="${rows}">${esc(value)}</textarea>`;
    } else {
      const limits = path === 'fontSize' ? 'min="40" max="200"' : type === 'number' ? 'min="1"' : '';
      control = `<input ${attr} type="${type}" value="${esc(value)}" ${limits}>`;
    }
    return `<label>${title}${control}</label>`;
  }

  async function open({ unitNumber, view = 'slides', request, download, onChange }) {
    if (document.querySelector('dialog.tb-studio')) return;
    const root = document.createElement('dialog');
    root.className = 'tb-studio';
    root.setAttribute('aria-label', `Unit ${unitNumber} 강의 편집`);
    root.innerHTML = `<div class="ts-work"></div><div class="ts-message" role="status"></div>
      <dialog class="ts-sheet" aria-labelledby="ts-sheet-title"></dialog>`;
    const $ = selector => root.querySelector(selector);
    const work = $('.ts-work'), sheet = $('.ts-sheet'), message = $('.ts-message');
    const overflow = document.body.style.overflow;
    document.body.append(root);
    document.body.style.overflow = 'hidden';
    root.showModal();

    let state = {}, deck, index = 0, history = [], keep = false;
    let dirty = false, saving, timer, previewTimer, busy = false, blocked = false;
    let patch, dragged;
    const current = () => deck?.slides[index];
    const changed = s => state.changedIds?.includes(s.id) || state.changedIds?.includes(s.sourceKey);
    const notify = () => Promise.resolve().then(() => onChange?.()).catch(console.error);
    const warnLeave = event => {
      if (dirty || saving) { event.preventDefault(); event.returnValue = ''; }
    };
    window.addEventListener('beforeunload', warnLeave);

    function status() {
      const target = $('.ts-status');
      if (target) target.textContent = blocked ? '저장 중단' : saving ? '저장 중…' : dirty ? '수정 중' :
        state.confirmed ? '확정됨' : deck ? `저장됨 · v${state.revision}` : '';
      const undo = $('[data-action="undo"]');
      if (undo) undo.disabled = !history.length;
    }
    function error(e, saveFailed = false) {
      if (sheet.open) sheet.close();
      const conflict = e.status === 409 || /409|revision|conflict|충돌|다른 (창|기기|사용자)|새로고침/i.test(e.message);
      blocked ||= conflict || saveFailed;
      message.innerHTML = `<span>${conflict ? '다른 곳에서 수정되었습니다. 최신본을 불러오기 전에 작업본을 보관하세요.' : esc(e.message || '요청에 실패했습니다.')}</span>
        ${deck && blocked ? button('backup', '작업본 JSON') : ''}
        ${saveFailed && !conflict ? button('retry', '저장 재시도') : ''}
        ${blocked || !state.revision ? button('reload', '최신본 불러오기') : button('dismiss', '확인')}`;
      status();
    }
    // Each PUT uses the revision returned by the previous PUT. Edits made in
    // flight stay in the working copy and are flushed in the next iteration.
    async function flush() {
      clearTimeout(timer);
      if (blocked) return false;
      if (saving) return saving;
      if (!dirty) return true;
      saving = (async () => {
        try {
          while (dirty) {
            const snapshot = structuredClone(deck);
            dirty = false;
            const priorStatus = state.status;
            state = await request('', { method: 'PUT', body: { revision: state.revision, deck: snapshot } });
            if (!priorStatus || priorStatus !== state.status) notify();
          }
          return true;
        } catch (e) {
          dirty = true;
          error(e, true);
          return false;
        }
      })();
      status();
      const ok = await saving;
      saving = null;
      status();
      return ok;
    }
    function checkpoint(key) {
      const last = history.at(-1);
      if (key && last?.key === key && last.index === index && Date.now() - last.time < 1200) return;
      history.push({ key, time: Date.now(), deck: structuredClone(deck), index });
      if (history.length > 40) history.shift();
    }
    function edited(redraw = true) {
      dirty = true;
      clearTimeout(timer);
      timer = setTimeout(flush, 800);
      if (redraw) render();
      else {
        status();
        const item = $('.ts-thumb.active');
        if (item) item.innerHTML = thumb(current(), index);
        const lock = $('[data-action="lock"]');
        if (lock) lock.textContent = current().locked ? '잠금 해제' : '잠금';
        clearTimeout(previewTimer);
        previewTimer = setTimeout(preview, 180);
      }
    }
    async function run(task, label, skipSave = false) {
      if (busy) return;
      busy = true;
      work.inert = sheet.inert = true;
      root.dataset.busy = sheet.dataset.busy = label;
      try {
        if (skipSave || await flush()) {
          message.replaceChildren();
          await task();
        } else if (sheet.open) sheet.close();
      } catch (e) {
        error(e);
      } finally {
        busy = work.inert = sheet.inert = false;
        delete root.dataset.busy;
        delete sheet.dataset.busy;
      }
    }
    async function load(suffix = '', body) {
      const next = await request(suffix, body ? { method: 'POST', body } : {});
      const selected = current()?.id;
      state = next;
      deck = structuredClone(state.deck);
      index = Math.max(0, deck?.slides.findIndex(s => s.id === selected) ?? 0);
      dirty = blocked = keep = false;
      history = [];
      render();
      if (body) notify();
    }
    function preview(target = $('.ts-stage iframe'), slide = current()) {
      if (!target || !slide) return;
      target.srcdoc = window.TextbookBoard.html({ ...deck, slides: [{ ...slide, hidden: false }] },
        { preview: true, showAll: true, position: slide === current() ? { index, count: deck.slides.length } : undefined });
    }
    function thumb(s, i) {
      const meta = [s.step, s.page && `p.${s.page}`, s.questionNumber && `${s.questionNumber}번`,
        s.locked && '잠금', s.hidden && '숨김', changed(s) && '변경'].filter(Boolean);
      return `<small>${count(i + 1)} · ${esc(meta.join(' · ') || types[s.blockType] || '강의')}</small>
        <strong>${esc(s.heading || '제목 없음')}</strong><span>${esc(s.lines?.[0] || s.examples?.[0]?.en || s.quiz?.prompt || s.script)}</span>`;
    }
    function inspector(s) {
      const group = (title, html, expanded) => `<details ${expanded ? 'open' : ''}><summary>${title}</summary>${html}</details>`;
      const list = (key, title) => field(key, title, s[key]?.join('\n'), 'area');
      function pairs(key, labels) {
        return (s[key] || []).map((pair, i) => `<div class="ts-pair">${Object.entries(labels).map(([prop, title]) =>
          field(`${key}.${i}.${prop}`, title, pair[prop])).join('')}${button(`remove:${key}:${i}`, '삭제')}</div>`).join('') +
          button(`pair:${key}`, '+ 항목 추가');
      }
      return `<div class="ts-grid">${field('kind', '구분', s.kind, { title: '표지', section: '단원 구분', content: '본문' })}
        ${s.kind === 'content' ? field('blockType', '판서 유형', s.blockType, types) : ''}</div>
        ${field('heading', '제목', s.heading)}${list('lines', '판서 내용 · 한 줄에 한 항목')}
        ${group('예문 · 해석', pairs('examples', { en: '영어', ko: '해석' }), s.examples?.length)}
        ${group('오답 · 정답', pairs('wrongRight', { wrong: '오답', right: '정답' }), s.wrongRight?.length)}
        ${group('퀴즈', s.quiz ? field('quiz.prompt', '질문', s.quiz.prompt, 'area', 2) +
          field('quiz.choices', '선택지 · 한 줄에 하나씩', s.quiz.choices.join('\n'), 'area') +
          button('quiz', '퀴즈 삭제') : button('quiz', '+ 퀴즈 추가'), s.quiz)}
        ${group('표', s.table ? field('table.headers', '열 제목 · | 로 구분', s.table.headers.join(' | ')) +
          field('table.rows', '셀은 | 로, 행은 줄바꿈으로 구분', s.table.rows.map(row => row.join(' | ')).join('\n'), 'area', 5) +
          button('table', '표 삭제') : button('table', '+ 표 추가'), s.table)}
        ${group('단계별 공개 · 강조', list('reveals', '공개할 내용 · 한 줄에 하나씩') + list('highlights', '강조할 표현 · 한 줄에 하나씩'), s.reveals?.length || s.highlights?.length)}
        ${group('서식 · 교재 위치', `<div class="ts-grid">${field('fontSize', '글자 크기 (40~200%)', s.fontSize || 100, 'number')}
          ${field('accent', '강조색', s.accent || '#ffe08a', 'color')}${field('page', '쪽', s.page, 'number')}
          ${field('questionNumber', '문항 번호', s.questionNumber, 'number')}</div>${field('step', '단계', s.step)}`, true)}`;
    }
    function render() {
      clearTimeout(previewTimer);
      const s = current(), script = view === 'script';
      const oldScroll = $('.ts-rail')?.scrollTop || 0;
      work.innerHTML = `<div class="ts-top">
        <strong>UNIT ${String(unitNumber).padStart(3, '0')}</strong>
        <small>${state.current === false ? '구버전 원고 · ' : ''}${state.bound ? '합본' : '단원'} 쪽수</small>
        ${deck ? `<input aria-label="강의 제목" data-field="title" value="${esc(deck.title)}">` : '강의 스튜디오'}
        <span class="ts-status" role="status"></span>
        ${deck ? `<div class="ts-tabs">${button('slides', '슬라이드', false, !script ? 'selected' : '')}
          ${button('script', '대본', false, script ? 'selected' : '')}</div>
          ${button('undo', '실행 취소')}${button('versions', '버전')}${button('export', '내보내기', !s)}
          ${button('present', '▶ 발표', !deck.slides.some(x => !x.hidden), 'primary')}` : ''}
        ${button('close', '닫기')}</div>
        ${deck && state.stale && !keep ? `<div class="ts-banner"><span>교재가 변경되었습니다. ${state.changedIds?.length ? `변경 ${state.changedIds.length}건 · ` : ''}잠긴 장은 동기화 후에도 이전 내용이 유지되므로 쪽수와 문항을 확인하세요.</span>
          ${button('sync', '동기화', false, 'primary')}${button('new', '새로 생성')}${button('keep', '현재본 유지')}</div>` : ''}
        ${!deck ? `<div class="ts-empty"><h2>강의 자료 만들기</h2><p>교재를 바탕으로 판서와 강의 대본을 함께 준비합니다.</p>
          ${button('missing', '강의 생성', false, 'primary')}</div>` :
          `<div class="ts-layout ${script ? 'script' : ''}">
          <div class="ts-nav"><div class="ts-actions">${button('add', '+ 새 장')}${button('questions', '+ 교재 문항')}</div>
            <div class="ts-rail">${deck.slides.map((slide, i) =>
              `<button class="ts-thumb ${i === index ? 'active' : ''} ${slide.hidden ? 'dim' : ''}" draggable="true" data-index="${i}" data-action="select:${i}">${thumb(slide, i)}</button>`).join('')}</div></div>
          ${s ? `<div class="ts-center">
            <div class="ts-actions"><b>${index + 1} / ${deck.slides.length}</b>
              ${button('up', '↑ 이동', !index)}${button('down', '↓ 이동', index === deck.slides.length - 1)}
              ${button('duplicate', '복제')}${button('hide', s.hidden ? '표시' : '숨김')}
              ${button('lock', s.locked ? '잠금 해제' : '잠금')}${button('delete', '삭제', deck.slides.length === 1, 'danger')}
              ${button('patch', '✦ AI 수정', false, 'soft')}</div>
            <div class="ts-stage">${frame('판서 미리보기')}</div>
            <div class="ts-script">${field('script', '강의 대본', s.script, 'area', script ? 13 : 4)}
              ${field('notes', '교사용 메모', s.notes, 'area', 2)}</div>
          </div>
          ${script ? '' : `<div class="ts-inspector"><h3>슬라이드 편집</h3><p>수정하면 자동 잠금되어 동기화 시 보존됩니다.</p>${inspector(s)}</div>`}` : ''}
          </div>`}`;
      status();
      if ($('.ts-rail')) $('.ts-rail').scrollTop = oldScroll;
      const rail = $('.ts-rail'), active = $('.ts-thumb.active');
      if (active) {
        const bounds = rail.getBoundingClientRect(), item = active.getBoundingClientRect();
        rail.scrollBy({
          left: Math.min(0, item.left - bounds.left - 6) + Math.max(0, item.right - bounds.right + 6),
          top: Math.min(0, item.top - bounds.top - 6) + Math.max(0, item.bottom - bounds.bottom + 6)
        });
      }
      preview();
    }
    work.addEventListener('input', event => {
      const el = event.target, key = el.dataset.field;
      if (!key) return;
      checkpoint(key);
      const s = current();
      let value = el.value;
      if (el.type === 'number') value = value ? Math.max(1, Math.round(Number(value))) : key === 'fontSize' ? 100 : null;
      if (key === 'fontSize') value = Math.min(200, Math.max(40, value));
      if (['lines', 'reveals', 'highlights', 'quiz.choices'].includes(key)) value = lines(value);
      const cells = row => row.split('|').map(cell => cell.trim());
      if (key === 'table.headers') value = cells(value);
      if (key === 'table.rows') value = lines(value).map(cells);
      if (key === 'title') deck.title = value;
      else {
        const path = key.split('.'), prop = path.pop();
        path.reduce((obj, k) => obj[k], s)[prop] = value;
        if (key === 'kind') s.blockType = value === 'content' ? 'ONE_LINER' : null;
        s.locked = true;
      }
      edited(key === 'kind');
    });
    work.addEventListener('change', event => {
      if (event.target.dataset.field === 'fontSize') event.target.value = current().fontSize;
    });
    function move(from, to) {
      if (from === to || !deck.slides[from] || !deck.slides[to]) return;
      checkpoint();
      deck.slides.splice(to, 0, deck.slides.splice(from, 1)[0]);
      index = to;
      edited();
    }
    work.addEventListener('dragstart', e => {
      const item = e.target.closest('.ts-thumb');
      if (!item) return;
      dragged = Number(item.dataset.index);
      e.dataTransfer.setData('text/plain', String(dragged));
    });
    work.addEventListener('dragover', e => {
      if (dragged != null && e.target.closest('.ts-thumb')) e.preventDefault();
    });
    work.addEventListener('drop', e => {
      const target = e.target.closest('.ts-thumb');
      if (!target || dragged == null) return;
      e.preventDefault();
      move(dragged, Number(target.dataset.index));
      dragged = null;
    });
    work.addEventListener('dragend', () => { dragged = null; });

    function panel(mode, title, body) {
      sheet.dataset.mode = mode;
      sheet.innerHTML = `<div class="ts-actions"><h2 id="ts-sheet-title">${title}</h2>${button('cancel', '취소')}</div>${body}`;
      if (!sheet.open) sheet.showModal();
    }
    async function propose(instruction) {
      patch = await request('/patch', { method: 'POST', body: { revision: state.revision, slideId: current().id, instruction } });
      if (!patch.slides?.length || !['insertAfter', 'replace'].includes(patch.operation)) throw new Error('수정안을 만들지 못했습니다.');
      panel('apply', patch.operation === 'replace' ? 'AI 제안 · 현재 장 교체' : 'AI 제안 · 다음에 삽입',
        patch.slides.map(slide => `<div class="ts-stage">${frame('수정안')}</div><p>${esc(slide.script)}</p>`).join('') +
        button('apply', '수정안 적용', false, 'primary'));
      sheet.querySelectorAll('iframe').forEach((el, i) => preview(el, patch.slides[i]));
    }
    function insert(items, replace = false) {
      checkpoint();
      const start = replace ? index : deck.slides.length ? index + 1 : 0;
      const slides = items.map((item, i) => {
        const slide = structuredClone(item);
        if (replace && !i) {
          slide.id = current().id;
          slide.sourceKey = current().sourceKey;
        } else {
          slide.id = uid();
          slide.sourceKey ||= '';
        }
        slide.locked = true;
        return slide;
      });
      deck.slides.splice(start, replace ? 1 : 0, ...slides);
      index = start;
      edited();
    }
    function close() {
      clearTimeout(timer);
      clearTimeout(previewTimer);
      window.removeEventListener('beforeunload', warnLeave);
      document.body.style.overflow = overflow;
      root.close();
      root.remove();
    }
    function action(command) {
      if (busy) return;
      const [name, arg, num] = command.split(':');
      if (blocked && ['patch', 'versions', 'export', 'new', 'sync', 'missing'].includes(name)) return;
      const s = current();
      switch (name) {
        case 'close':
          if (blocked) {
            if (!dirty || confirm('저장하지 못한 변경 내용을 버리고 닫을까요?')) close();
          } else run(close, '저장 중…');
          return;
        case 'cancel': sheet.close(); return;
        case 'dismiss': message.replaceChildren(); return;
        case 'backup': {
          const link = document.createElement('a');
          link.href = URL.createObjectURL(new Blob([JSON.stringify(deck, null, 2)], { type: 'application/json' }));
          link.download = `unit-${unitNumber}-draft.json`;
          link.click();
          setTimeout(() => URL.revokeObjectURL(link.href), 1000);
          return;
        }
        case 'retry': blocked = false; message.replaceChildren(); flush(); return;
        case 'reload':
          if (!dirty || confirm('저장하지 못한 작업본을 버리고 최신본을 불러올까요?')) run(() => load(), '불러오는 중…', true);
          return;
        case 'keep': keep = true; render(); return;
        case 'new': case 'sync': case 'missing':
          if (name === 'new' && !confirm('잠긴 장은 유지하고 나머지를 교재 기준으로 새로 생성할까요?')) return;
          sheet.close();
          run(() => load('/generate', name === 'missing' ? { mode: name } : { mode: name, revision: state.revision }), '강의 준비 중…');
          return;
        case 'versions':
          run(() => panel('versions', '버전 관리', `<p>저장 버전 ${state.revision} · ${state.confirmed ? '확정됨' : '작업 중'}</p>
            <div class="ts-options">${Object.entries(versions).map(([key, text]) =>
              button(`version:${key}`, text, key === 'confirm' && state.stale || key === 'restoreConfirmed' && !state.hasConfirmed || key === 'restorePrevious' && !state.hasPrevious)).join('')}
            ${button('sync', '교재 동기화')}${button('new', '새로 생성')}</div>
            <label>같은 단원의 작업본 복원<input type="file" accept=".json" class="ts-json"></label>
            ${button('import', 'JSON 불러오기')}`), '버전 확인 중…');
          return;
        case 'import': {
          const file = sheet.querySelector('.ts-json').files[0];
          if (!file || !confirm('현재 작업본을 JSON 파일로 교체할까요?')) return;
          sheet.close();
          run(async () => {
            if (file.size > 5000000) throw new Error('파일이 너무 큽니다.');
            const backup = JSON.parse(await file.text());
            if (backup?.unitNumber !== unitNumber) throw new Error('같은 단원의 JSON을 선택하세요.');
            const next = await request('', { method: 'PUT', body: { revision: state.revision, deck: backup } });
            checkpoint();
            state = next;
            deck = structuredClone(next.deck);
            index = 0;
            render();
            notify();
          }, '작업본 복원 중…');
          return;
        }
        case 'version':
          if (!confirm(`${versions[arg]} 작업을 진행할까요?`)) return;
          sheet.close();
          run(() => load('/version', { revision: state.revision, action: arg }), '버전 적용 중…');
          return;
        case 'export':
          panel(name, '내보내기', `<p>PDF는 정답을 포함합니다. HTML·PPTX·JSON에는 교사용 대본과 메모도 들어 있습니다.</p><div class="ts-options">${Object.entries(formats).map(([key, title]) => button(`download:${key}`, title)).join('')}</div>`);
          return;
        case 'download':
          sheet.close();
          run(() => download(arg, state.revision), '다운로드 준비 중…');
          return;
        case 'present': {
          const popup = window.open('', '_blank');
          if (!popup) { error(new Error('발표 창을 열려면 팝업을 허용하세요.')); return; }
          popup.opener = null;
          popup.document.write(window.TextbookBoard.html(deck, { presenter: true }));
          popup.document.close();
          return;
        }
        case 'questions':
          panel(name, '교재 문항 추가', state.questions?.length ?
            state.questions.map((q, i) => `<label class="ts-choice"><input type="checkbox" value="${i}">${esc([q.step, q.questionNumber && `${q.questionNumber}번`, q.quiz?.prompt || q.heading || q.lines?.[0]].filter(Boolean).join(' · '))}</label>`).join('') +
            button('pick', '선택 문항 추가', false, 'primary') : '<p>추가할 교재 문항이 없습니다.</p>');
          return;
        case 'pick': {
          const items = Array.from(sheet.querySelectorAll(':checked'), el => state.questions[el.value]);
          if (items.length) { sheet.close(); insert(items); }
          return;
        }
        case 'patch':
          panel(name, 'AI로 슬라이드 수정', '<label>수정 요청<textarea rows="5" placeholder="예: 다음 장에 오답 비교 예문을 추가해 줘."></textarea></label>' +
            button('propose', '수정안 미리보기', false, 'primary'));
          return;
        case 'propose': {
          const instruction = sheet.querySelector('textarea').value.trim();
          if (instruction) run(() => propose(instruction), '수정안 작성 중…');
          return;
        }
        case 'apply': sheet.close(); insert(patch.slides, patch.operation === 'replace'); return;
        case 'script': case 'slides': view = name; render(); return;
        case 'select':
          index = Number(arg);
          render();
          if (work.scrollTop) work.scrollTop = $('.ts-top').offsetHeight + ($('.ts-banner')?.offsetHeight || 0);
          return;
        case 'up': case 'down': move(index, index + (name === 'up' ? -1 : 1)); return;
        case 'undo': {
          if (!history.length) return;
          ({ deck, index } = history.pop());
          edited();
          return;
        }
        case 'add':
          insert([{ heading: '새 슬라이드', kind: 'content', blockType: 'ONE_LINER', lines: [], examples: [],
            wrongRight: [], quiz: null, table: null, reveals: [], script: '', notes: '', page: null, step: s?.step || '',
            questionNumber: null, hidden: false, fontSize: 100, accent: '#ffe08a', highlights: [] }]);
          return;
        case 'duplicate': insert([s]); return;
      }
      checkpoint();
      if (name === 'delete') {
        deck.slides.splice(index, 1);
        index = Math.min(index, deck.slides.length - 1);
      } else if (name === 'lock') s.locked = !s.locked;
      else {
        s.locked = true;
        if (name === 'hide') s.hidden = !s.hidden;
        if (name === 'quiz') s.quiz = s.quiz ? null : { prompt: '', choices: [] };
        if (name === 'table') s.table = s.table ? null : { headers: [], rows: [] };
        if (name === 'remove') s[arg].splice(Number(num), 1);
        if (name === 'pair') (s[arg] ||= []).push(arg === 'examples' ? { en: '', ko: '' } : { wrong: '', right: '' });
      }
      const scroll = $('.ts-inspector')?.scrollTop;
      edited();
      if (name === 'pair' || name === 'remove' || name === 'quiz' || name === 'table') {
        $('.ts-inspector').scrollTop = scroll;
        const key = arg || name;
        const target = $(`[data-field^="${key}."]`) || $(`[data-action="${command}"]`);
        if (target) target.closest('details').open = true;
      }
    }
    root.addEventListener('click', e => {
      const el = e.target.closest('[data-action]');
      if (el) action(el.dataset.action);
    });
    root.addEventListener('cancel', e => {
      e.preventDefault();
      action('close');
    });
    sheet.addEventListener('cancel', e => {
      e.stopPropagation();
      if (busy) e.preventDefault();
    });
    root.addEventListener('keydown', e => {
      e.stopPropagation();
      if (sheet.open || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        action('undo');
      }
    });
    work.innerHTML = `<div class="ts-top">${button('close', '닫기')}</div>`;
    await run(() => load(), '강의 불러오는 중…');
  }
  window.TextbookStudio = { open };
})();
