'use strict';

/** Excel and PDF downloads of the teacher SAT mock-test statistics. */

const JSZip = require('jszip');

const DIFF = { easy: '쉬움', medium: '보통', hard: '어려움' };
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function xml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function html(value) {
  return xml(value).replace(/'/g, '&#39;');
}

function colName(index) {
  let n = index;
  let name = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    name = String.fromCharCode(65 + rem) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function cellXml(value, ref) {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return '<c r="' + ref + '"><v>' + value + '</v></c>';
  }
  const text = value == null ? '' : String(value);
  return '<c r="' + ref + '" t="inlineStr"><is><t xml:space="preserve">' + xml(text) + '</t></is></c>';
}

function sheetXml(rows, freeze) {
  const body = (rows || []).map((row, r) => {
    const cells = (row || []).map((value, c) => cellXml(value, colName(c + 1) + (r + 1))).join('');
    return '<row r="' + (r + 1) + '">' + cells + '</row>';
  }).join('');
  const view = freeze
    ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
    : '';
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
    + view + '<sheetData>' + body + '</sheetData></worksheet>';
}

function seoulStamp(date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false
  }).formatToParts(date || new Date());
  const get = (type) => (parts.find((p) => p.type === type) || {}).value || '';
  return {
    file: get('year') + get('month') + get('day'),
    label: get('year') + '-' + get('month') + '-' + get('day') + ' ' + get('hour') + ':' + get('minute')
  };
}

function seoulTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat('ko-KR', {
    timeZone: 'Asia/Seoul',
    year: 'numeric', month: 'numeric', day: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false
  }).format(date);
}

function num(value) {
  return value == null || value === '' ? '' : Number(value);
}

function dash(value) {
  return value == null || value === '' ? '—' : value;
}

function filterLabels(data, filter) {
  const f = filter || {};
  const sets = (data && data.filters && data.filters.sets) || [];
  const classes = (data && data.filters && data.filters.classes) || [];
  const set = sets.find((item) => String(item.id) === String(f.setId || ''));
  const cls = classes.find((item) => String(item.classId) === String(f.classId || ''));
  return {
    setName: f.setId ? ((set && set.name) || String(f.setId)) : '모든 시험 세트',
    className: f.classId ? ((cls && cls.className) || String(f.classId)) : '모든 반'
  };
}

function filename(kind, filter, data) {
  const labels = filterLabels(data, filter);
  const bits = ['SAT_응시통계', seoulStamp().file];
  if (filter && filter.classId) bits.push(labels.className);
  if (filter && filter.setId) bits.push(labels.setName);
  const safe = bits.join('_').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, '_');
  return safe + (kind === 'pdf' ? '.pdf' : '.xlsx');
}

function summaryRows(data, filter) {
  const labels = filterLabels(data, filter);
  const c = data.counts || {};
  const sc = data.scores || {};
  const time = data.time || {};
  const review = data.review || {};
  const routes = data.routes || {};
  return [
    ['항목', '값'],
    ['만든 시각', seoulStamp().label + ' (한국 시간)'],
    ['시험 세트', labels.setName],
    ['반', labels.className],
    ['안내', '교사 미리보기 응시는 포함하지 않습니다. 점수는 추정치입니다.'],
    ['응시', num(c.sessions)],
    ['완료', num(c.completed)],
    ['응시 중', num(c.inProgress)],
    ['학생', num(c.students)],
    ['평균 총점', num(sc.avg)],
    ['중앙값', num(sc.median)],
    ['최고', num(sc.max)],
    ['최저', num(sc.min)],
    ['R&W 평균', num(sc.avgRw)],
    ['Math 평균', num(sc.avgMath)],
    ['R&W 상위 모듈 2 비율(%)', num(routes.rwHardPct)],
    ['Math 상위 모듈 2 비율(%)', num(routes.mathHardPct)],
    ['R&W 평균 풀이(분)', num(time.avgRwMin)],
    ['Math 평균 풀이(분)', num(time.avgMathMin)],
    ['오답 복습 완료', num(review.done)],
    ['오답 복습 전체', num(review.total)],
    ['오답 복습 완료율(%)', num(review.pct)]
  ];
}

function distributionRows(data) {
  const bins = (data.scores && data.scores.distribution) || [];
  return [['구간 시작', '구간 끝', '인원']].concat(bins.map((bin) => [num(bin.from), num(bin.to), num(bin.n)]));
}

function skillRows(data) {
  const rows = [['영역', '유형', '스킬', '문항 수', '오답', '정답률(%)', '평균 시간(초)']];
  (data.skills || []).forEach((skill) => {
    rows.push([
      skill.section === 'rw' ? 'R&W' : 'Math',
      skill.domain || '',
      skill.skill || '',
      num(skill.attempts),
      num(skill.wrong),
      num(skill.correctRate),
      num(skill.avgSec)
    ]);
  });
  return rows;
}

function hardestRows(data) {
  const rows = [['문항', '영역', '스킬', '난이도', '응시', '오답', '무응답', '오답률(%)', '가장 많은 오답', '그 오답 인원', '평균 시간(초)', '내용']];
  (data.hardest || []).forEach((item) => {
    rows.push([
      item.sourceId || item.id || '',
      item.section === 'rw' ? 'R&W' : 'Math',
      item.skill || '',
      DIFF[item.difficulty] || item.difficulty || '',
      num(item.attempts),
      num(item.wrong),
      num(item.blank),
      num(item.wrongRate),
      item.topWrong ? item.topWrong.answer : '',
      item.topWrong ? num(item.topWrong.n) : '',
      num(item.avgSec),
      item.snippet || ''
    ]);
  });
  return rows;
}

function studentRows(data) {
  const rows = [['학생', '반', '시험', '범위', '상태', '총점', '정답', '오답', 'R&W', 'Math', '시작', '완료', '복습 완료', '복습 전체']];
  (data.students || []).forEach((student) => {
    rows.push([
      student.name || '',
      student.className || '',
      student.setName || '',
      student.scope === 'rw' ? 'R&W' : (student.scope === 'math' ? 'Math' : '전체'),
      student.status === 'completed' ? '완료' : '응시 중',
      num(student.total),
      num(student.correct),
      num(student.wrong),
      num(student.rw),
      num(student.math),
      seoulTime(student.startedAt),
      seoulTime(student.completedAt),
      num(student.reviewDone),
      num(student.reviewTotal)
    ]);
  });
  return rows;
}

function workbookSheets(data, filter) {
  return [
    { name: '요약', rows: summaryRows(data, filter), freeze: true },
    { name: '점수분포', rows: distributionRows(data), freeze: true },
    { name: '취약유형', rows: skillRows(data), freeze: true },
    { name: '많이틀린문항', rows: hardestRows(data), freeze: true },
    { name: '학생별현황', rows: studentRows(data), freeze: true }
  ];
}

async function buildXlsx(data, filter) {
  const sheets = workbookSheets(data || {}, filter);
  const zip = new JSZip();
  zip.file('[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
    + '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
    + '<Default Extension="xml" ContentType="application/xml"/>'
    + '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
    + sheets.map((_, i) => '<Override PartName="/xl/worksheets/sheet' + (i + 1) + '.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>').join('')
    + '</Types>');
  zip.folder('_rels').file('.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
    + '</Relationships>');
  zip.folder('xl').file('workbook.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
    + '<sheets>'
    + sheets.map((sheet, i) => '<sheet name="' + xml(sheet.name) + '" sheetId="' + (i + 1) + '" r:id="rId' + (i + 1) + '"/>').join('')
    + '</sheets></workbook>');
  zip.folder('xl').folder('_rels').file('workbook.xml.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + sheets.map((_, i) => '<Relationship Id="rId' + (i + 1) + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet' + (i + 1) + '.xml"/>').join('')
    + '</Relationships>');
  sheets.forEach((sheet, i) => {
    zip.folder('xl').folder('worksheets').file('sheet' + (i + 1) + '.xml', sheetXml(sheet.rows, sheet.freeze));
  });
  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  return { buffer, mime: XLSX_MIME, filename: filename('xlsx', filter, data) };
}

function table(headers, rows) {
  const head = '<tr>' + headers.map((h) => '<th>' + html(h) + '</th>').join('') + '</tr>';
  const body = rows.length
    ? rows.map((row) => '<tr>' + row.map((cell) => '<td>' + html(dash(cell)) + '</td>').join('') + '</tr>').join('')
    : '<tr><td colspan="' + headers.length + '" class="empty">기록이 없습니다.</td></tr>';
  return '<table><thead>' + head + '</thead><tbody>' + body + '</tbody></table>';
}

function reportHtml(data, filter) {
  const labels = filterLabels(data, filter);
  const c = data.counts || {};
  const sc = data.scores || {};
  const time = data.time || {};
  const review = data.review || {};
  const routes = data.routes || {};
  const kpis = [
    ['평균 총점', dash(sc.avg), sc.median != null ? '중앙값 ' + sc.median : '완료된 응시 없음'],
    ['응시 완료', (c.completed || 0) + ' / ' + (c.sessions || 0), '응시 중 ' + (c.inProgress || 0) + ' · 학생 ' + (c.students || 0)],
    ['최고 / 최저', sc.max != null ? sc.max + ' / ' + sc.min : '—', ''],
    ['R&W 평균', dash(sc.avgRw), routes.rwHardPct != null ? '상위 모듈 2 ' + routes.rwHardPct + '%' : ''],
    ['Math 평균', dash(sc.avgMath), routes.mathHardPct != null ? '상위 모듈 2 ' + routes.mathHardPct + '%' : ''],
    ['평균 풀이 시간', time.avgRwMin != null ? ((time.avgRwMin || 0) + (time.avgMathMin || 0)) + '분' : '—', time.avgRwMin != null ? 'R&W ' + time.avgRwMin + '분 · Math ' + time.avgMathMin + '분' : ''],
    ['오답 복습 완료', review.total ? review.pct + '%' : '—', review.total ? review.done + ' / ' + review.total + '문항' : '복습할 오답 없음']
  ];
  const dist = ((sc.distribution) || []).map((bin) => [bin.from + '–' + bin.to, bin.n]);
  const skills = (data.skills || []).map((skill) => [
    skill.section === 'rw' ? 'R&W' : 'Math', skill.skill, skill.attempts, skill.correctRate == null ? '' : skill.correctRate + '%', skill.avgSec + '초'
  ]);
  const hardest = (data.hardest || []).map((item) => [
    item.sourceId || '',
    item.section === 'rw' ? 'R&W' : 'Math',
    item.skill || '',
    DIFF[item.difficulty] || item.difficulty || '',
    item.attempts,
    item.wrongRate + '%',
    item.topWrong ? item.topWrong.answer + ' (' + item.topWrong.n + '명)' : '—',
    item.avgSec + '초'
  ]);
  const students = (data.students || []).map((student) => [
    student.name || '',
    student.className || '',
    student.setName || '',
    student.status === 'completed' ? '완료' : '응시 중',
    student.total,
    student.correct,
    student.wrong,
    student.rw,
    student.math,
    seoulTime(student.completedAt || student.startedAt),
    student.reviewTotal ? student.reviewDone + ' / ' + student.reviewTotal : '—'
  ]);
  return '<!DOCTYPE html><html lang="ko"><head><meta charset="utf-8"><title>SAT 응시 통계</title>'
    + '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;700&display=swap">'
    + '<style>'
    + '@page { size: A4 landscape; margin: 12mm 10mm; }'
    + 'body { margin: 0; color: #14213a; font-family: "Noto Sans KR", "WenQuanYi Micro Hei", sans-serif; font-size: 10.5px; }'
    + 'h1 { margin: 0 0 4px; font-size: 20px; color: #1F4A98; }'
    + 'h2 { margin: 16px 0 6px; font-size: 13px; color: #1F4A98; }'
    + '.meta { color: #5d6b82; margin-bottom: 10px; }'
    + '.kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }'
    + '.kpi { border: 1px solid #dbe3ee; border-radius: 8px; padding: 8px 10px; }'
    + '.kpi .l { color: #5d6b82; font-size: 10px; }'
    + '.kpi .v { font-size: 18px; font-weight: 700; margin-top: 2px; }'
    + '.kpi .s { color: #5d6b82; font-size: 10px; margin-top: 2px; }'
    + 'table { width: 100%; border-collapse: collapse; }'
    + 'th, td { border: 1px solid #dbe3ee; padding: 4px 6px; text-align: left; vertical-align: top; }'
    + 'th { background: #e8f0fd; color: #163A7A; font-weight: 700; }'
    + 'td.empty { text-align: center; color: #5d6b82; }'
    + 'thead { display: table-header-group; }'
    + 'tr { break-inside: avoid; }'
    + '</style></head><body>'
    + '<h1>SAT 모의고사 응시 통계</h1>'
    + '<div class="meta">' + html(labels.className) + ' · ' + html(labels.setName) + ' · ' + html(seoulStamp().label) + ' (한국 시간)<br>'
    + '교사 미리보기 응시는 포함하지 않습니다. 점수는 추정치입니다.</div>'
    + '<div class="kpis">' + kpis.map((kpi) => '<div class="kpi"><div class="l">' + html(kpi[0]) + '</div><div class="v">' + html(kpi[1]) + '</div><div class="s">' + html(kpi[2] || ' ') + '</div></div>').join('') + '</div>'
    + '<h2>총점 분포</h2>' + table(['구간', '인원'], dist)
    + '<h2>취약 유형</h2>' + table(['영역', '스킬', '문항 수', '정답률', '평균 시간'], skills)
    + '<h2>가장 많이 틀린 문항</h2>' + table(['문항', '영역', '스킬', '난이도', '응시', '오답률', '가장 많은 오답', '평균 시간'], hardest)
    + '<h2>학생별 현황</h2>' + table(['학생', '반', '시험', '상태', '총점', '정답', '오답', 'R&W', 'Math', '일시', '오답 복습'], students)
    + '</body></html>';
}

async function buildPdf(data, filter) {
  const { launchChromium } = require('../chromiumLaunch');
  const browser = await launchChromium();
  try {
    const page = await browser.newPage();
    await page.setContent(reportHtml(data || {}, filter), { waitUntil: 'networkidle0', timeout: 45000 });
    await page.evaluate(() => document.fonts.ready);
    const pdf = await page.pdf({
      format: 'A4',
      landscape: true,
      printBackground: true,
      margin: { top: '12mm', right: '10mm', bottom: '12mm', left: '10mm' }
    });
    return { buffer: Buffer.from(pdf), mime: 'application/pdf', filename: filename('pdf', filter, data) };
  } finally {
    await browser.close().catch(() => {});
  }
}

module.exports = { buildXlsx, buildPdf, reportHtml, workbookSheets, filename };
