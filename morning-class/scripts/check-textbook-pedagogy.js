'use strict';

// Offline: exercise the curriculum, prompt planner and deterministic assignment
// saved by draft.js. No generation, storage, rendering or credentials required.
const assert = require('node:assert/strict');
const { meta, volumes, units } = require('../src/services/grammarTextbook/curriculum.json');
const { chapterFocus, formatPlan, reviewTargets } = require('../src/services/grammarTextbook/pedagogy');
const draft = require('../src/services/grammarTextbook/draft');

const stages = ['concept_check', 'basic', 'advanced'];
const reviews = units.filter((u) => u.kind === 'review');
const at = (number) => units[number - 1];
const assessed = (u) => u.kind === 'concept' && !u.preview;
const range = (first, last) => Array.from({ length: last - first + 1 }, (_, i) => first + i);

assert.equal(meta.version, 4);
assert.equal(units.length, 100);
assert.equal(volumes.length, 12);
assert.deepEqual(reviews.map((u) => u.number), [8, 16, 24, 32, 40, 48, 57, 66, 74, 82, 91, 100]);
assert.deepEqual(units.filter((u) => u.preview).map((u) => u.number), [30]);
assert.equal(units.filter(assessed).length, 87);
for (const [i, v] of volumes.entries()) {
  assert.equal(v.volume, i + 1);
  assert.equal(v.reviewUnit, reviews[i].number);
  assert.equal(v.endUnit, v.reviewUnit);
  const members = units.filter((u) => u.volume === v.volume);
  assert.equal(members.length, v.unitCount);
  assert.deepEqual(members.map((u) => u.number), range(v.startUnit, v.endUnit));
  assert.ok(members.every((u) => u.part === v.part && u.cycle === v.cycle));
}

function expand(scope) {
  return scope.split(', ').flatMap((term) => {
    assert.match(term, /^\d+(?:~\d+)?$/);
    const [first, last = first] = term.split('~').map(Number);
    assert.ok(first > 0 && last >= first && last <= units.length);
    return range(first, last);
  });
}

const plans = new Set();
for (const [i, u] of units.entries()) {
  assert.equal(u.number, i + 1);
  assert.equal(u.code, String(i + 1).padStart(3, '0'));
  assert.ok(meta.cycles.some((c) => c.id === u.cycle && c.startUnit <= u.number && u.number <= c.endUnit));
  for (const field of ['objective', 'boundary', 'spiral', 'mastery']) {
    assert.ok(u[field] && u.points.includes(u[field]), `${u.code}: stale ${field} in prompt brief`);
  }
  // Broad review ranges span 030; only their assessed subset may be sampled.
  if (u.kind !== 'review') {
    assert.ok(expand(u.spiral).every((n) => n !== u.number && !at(n).preview), `${u.code}: invalid spiral`);
  }
  if (assessed(u) && u.number !== 1) {
    for (const label of u.prerequisite.split(', ')) {
      const prior = at(parseInt(label, 10));
      assert.ok(prior && prior.number < u.number && assessed(prior), `${u.code}: invalid prerequisite ${label}`);
      assert.equal(label, `${prior.number}강 ${prior.title}`);
    }
  }
  const ctx = draft.buildContext(u, volumes[u.volume - 1]);
  for (const stage of stages) {
    const plan = formatPlan(ctx.unit, stage);
    assert.match(plan, /[가-힣]/);
    assert.doesNotMatch(plan, /\d+\s*번\s*문항|undefined|한 가지만/);
    assert.ok(!plans.has(plan), `${u.code}: non-specific ${stage} plan`);
    plans.add(plan);
    assert.equal(plan, draft.formatPlan(u, stage));
    if (u.kind !== 'review') assert.deepEqual(reviewTargets(ctx, stage, 5), []);
    if (u.preview) {
      assert.match(plan, /평가하지 않는 관찰/);
      assert.doesNotMatch(plan, /객관식|빈칸|선다형/);
      assert.match(draft.problemsPrompt(ctx, stage, 4, []), /"csat_preview":null/);
    }
  }
}

assert.equal(chapterFocus(at(1)), 'form');
assert.equal(chapterFocus(at(37)), 'transform');
assert.equal(chapterFocus(at(96)), 'error');
assert.equal(chapterFocus(at(30)), 'preview');
assert.match(at(6).objective, /^형용사는 명사를 수식하거나 문장에서 보어로 쓰인다\./);
assert.doesNotMatch(JSON.stringify(units), /명사·보어를 수식/);
assert.match(at(5).objective, /주어\(S\).*목적어\(O\).*보어\(C\).*수식어\(M\)/);
assert.doesNotMatch(at(5).objective + at(5).mastery + at(5).points.split('이번 강의에서 미루는 내용')[0], /3형식|4형식|SVOO|SVO\b|두 목적어|수여동사/);
assert.match(at(5).boundary, /몇 형식.*목적어가 둘 이상.*넣지 않는다.*31강.*33강/);
for (const n of [6, 31, 33]) assert.ok(at(n).prerequisite.includes(`5강 ${at(5).title}`));

for (const [n, terms] of [
  [1, ['am/is/are', '부정문', '의문문', '짧은 대답', '인칭', '배열', '영작', '오류 수정']],
  [2, ['3인칭 단수', '-s', '-es', '-ies', 'do/does', '동사원형']],
  [3, ['불규칙 복수형', '주격', '목적격', '소유격']],
  [4, ['품사', '구의 경계', '단어 덩어리']],
  [5, ['S·V·O·C·M', '목적어', '수식어', '보어']],
  [6, ['명사를 수식', '보어로 쓰인다', '부사의 수식 대상']],
  [7, ['1형식', '2형식', '주격 보어', '감각동사']],
  [8, ['진단', '문장 분석', '오류 수정', '오개념']],
  [37, ['문장 전환', '배열', 'by 행위자']]
]) {
  const text = stages.map((stage) => formatPlan(at(n), stage)).join(' ');
  for (const term of terms) assert.ok(text.includes(term), `${at(n).code}: missing ${term}`);
}

let questions = 0;
for (const review of reviews) {
  const ctx = draft.buildContext(review, volumes[review.volume - 1]);
  const counts = draft.reviewCounts(review);
  const scope = expand(review.spiral);
  const prereqs = expand(review.prerequisite.split('.')[0]);
  assert.ok(prereqs.every((n) => n < review.number && !at(n).preview));
  assert.ok(scope.every((n) => n < review.number));
  const eligible = scope.map(at).filter(assessed);
  const allowed = new Set(eligible.map((u) => u.number));
  assert.deepEqual(allowed, new Set(prereqs.filter((n) => assessed(at(n)))));
  assert.ok(review.points.includes(`복습 범위: ${review.spiral}`));
  const recent = units.filter((u) => u.volume === review.volume && assessed(u));
  ctx.monthUnits = recent.map(({ code, title, objective, mastery }) => ({ code, title, objective, mastery }));
  const buckets = {};
  const expected = {};
  for (const stage of stages) {
    const count = counts[stage];
    const targets = reviewTargets(ctx, stage, count);
    assert.equal(targets.length, count);
    assert.deepEqual(targets, reviewTargets({ unit: review }, stage, count));
    assert.equal(new Set(targets).size, Math.min(count, eligible.length));
    const prompt = draft.problemsPrompt(ctx, stage, count, []);
    for (const n of targets) {
      assert.ok(allowed.has(n), `${review.code}: out-of-scope target ${n}`);
      assert.ok(prompt.includes(at(n).title), `${review.code}: missing ${n} from prompt`);
    }
    expected[stage] = targets;
    buckets[stage] = { items: targets.map(() => ({})) };
    questions += count;
  }
  const doc = draft.assembleDoc(ctx, {}, buckets, counts);
  for (const stage of stages) {
    assert.deepEqual(doc.problems[stage].map((q) => q.review_unit), expected[stage]);
  }
  const sample = Object.values(expected).flat().map(at);
  assert.equal(new Set(sample).size, Math.min(counts.total, eligible.length));
  assert.ok(recent.every((u) => sample.includes(u)), `${review.code}: incomplete recent coverage`);
  for (const key of [(u) => u.volume, chapterFocus]) {
    assert.deepEqual(new Set(sample.map(key)), new Set(eligible.map(key)), `${review.code}: missing volume or skill`);
  }
  for (const count of [0, 1, allowed.size + 3]) {
    const targets = reviewTargets(ctx, 'reserve', count);
    assert.equal(targets.length, count);
    assert.ok(targets.every((n) => allowed.has(n)));
  }
}
const { scopeFaults, unitGuard } = require('../src/services/grammarTextbook/pedagogy');
assert.match(unitGuard(at(5)), /문장 형식 이름.*목적어가 둘 이상/);
assert.match(unitGuard(at(6)), /바꿔 쓰|문장 전환|품사 전환|paraphrase|패러프레이즈/i);
assert.match(unitGuard(at(7)), /3개|세 번|최대/);
assert.match(unitGuard(at(8)), /현재시제/);
assert.equal(unitGuard(at(21)), '');
assert.match(unitGuard(at(1)), /현재시제로만/);
assert.deepEqual(scopeFaults(at(21), ['I went home yesterday.']), []);
assert.ok(scopeFaults(at(8), ['She gave me a book.']).length);
assert.ok(scopeFaults(at(8), ['I visited Busan last summer.']).length);
assert.ok(scopeFaults(at(5), ['이 문장은 3형식(SVO)이다.']).length);
assert.ok(scopeFaults(at(5), ['Mina gives her friend a gift. 수여동사와 두 목적어']).length);
assert.ok(scopeFaults(at(6), ['같은 뜻이 되도록 바꿔 쓰시오.']).length);
assert.equal(scopeFaults(at(7), ['1형식은 S+V, 2형식은 S+V+C이다.']).length, 0);
assert.ok(scopeFaults(at(7), ['목적어를 가진 3형식 문장']).length);
assert.equal(scopeFaults(at(6), ['She buys them every day.']).length, 0);
console.log(`Pedagogy OK: ${volumes.length} volumes, ${plans.size} stage plans, ${questions} review assignments.`);
