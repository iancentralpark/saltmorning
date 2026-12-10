/**
 * Room chat filter for Magic Academy (kids chatting with classmates).
 * Blocks swearing, insults and personal info; messages that fail are not sent to anyone.
 */

const BLOCK_KO = [
  '씨발', '시발', '씨바', '시바', 'ㅅㅂ', 'ㅆㅂ', 'ㅅ ㅂ', '병신', 'ㅂㅅ', '븅신', '좆', 'ㅈㄴ', '존나', '졸라', '개새', '개색', '새끼', 'ㅅㄲ',
  '미친', 'ㅁㅊ', '닥쳐', '꺼져', '죽어', '죽을래', '뒤져', '등신', '멍청', '바보', '찐따', '애미', '애비', '느금', '니미', '엠창',
  '지랄', 'ㅈㄹ', '염병', '쓰레기', '못생', '돼지', '꼴통', '변태', '섹스', '야동'
];
const BLOCK_EN = [
  'fuck', 'fck', 'fuk', 'shit', 'bitch', 'btch', 'asshole', 'bastard', 'damn', 'dick', 'pussy', 'cunt', 'whore', 'slut',
  'nigg', 'retard', 'stupid', 'idiot', 'dumb', 'loser', 'ugly', 'fat', 'shut up', 'shutup', 'stfu', 'wtf', 'kill you',
  'kys', 'hate you', 'sex', 'porn', 'noob'
];

function squash(text) {
  return String(text || '').toLowerCase()
    .replace(/[0@]/g, 'o').replace(/[1!|]/g, 'i').replace(/3/g, 'e').replace(/[4]/g, 'a').replace(/[5$]/g, 's')
    .replace(/[\s._\-*~^'"`,]+/g, '');
}

function hasBlockedWord(text) {
  const raw = String(text || '').toLowerCase();
  const flat = squash(text);
  const koFlat = raw.replace(/[\s._\-*~^'"`,0-9]+/g, '');
  if (BLOCK_KO.some(function (w) { return koFlat.indexOf(w.replace(/\s/g, '')) >= 0; })) return true;
  return BLOCK_EN.some(function (w) {
    const re = new RegExp('(^|[^a-z])' + w.replace(/ /g, '\\s*') + '($|[^a-z])', 'i');
    return re.test(raw) || (w.length >= 4 && flat.indexOf(w.replace(/ /g, '')) >= 0);
  });
}

function hasPersonalInfo(text) {
  const t = String(text || '');
  if (/\d{2,4}[-\s.]?\d{3,4}[-\s.]?\d{4}/.test(t)) return true;
  if (/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(t)) return true;
  if (/https?:\/\/|www\.|\.com\b|\.kr\b|카톡|kakao|instagram|인스타|discord|디코/i.test(t)) return true;
  return false;
}

/** → { ok, text } or { ok:false, reason } with a kid-friendly reason. */
function checkChat(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return { ok: false, reason: 'Type a message first.' };
  if (t.length > 80) return { ok: false, reason: 'Keep it short — 80 letters max.' };
  if (hasBlockedWord(t)) return { ok: false, reason: 'Please use kind words. ✨' };
  if (hasPersonalInfo(t)) return { ok: false, reason: 'No phone numbers, emails or links in chat.' };
  if (/(.)\1{7,}/.test(t)) return { ok: false, reason: 'That looks like spam.' };
  return { ok: true, text: t };
}

module.exports = { checkChat };
