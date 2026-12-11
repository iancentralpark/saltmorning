/**
 * Weekend Festival — a small pop-up region that only opens Saturday & Sunday (Asia/Seoul).
 * The theme rotates every weekend; nodes cost 0 steps and pay double XP, so weekends feel special
 * without eating into the weekday trail. Progress is keyed per weekend (node ids carry the Saturday date),
 * so every festival is a fresh run even when the theme comes back.
 */
const { TIMEZONE } = require('../config');

const TZ = TIMEZONE || 'Asia/Seoul';
const EPOCH_SATURDAY = '2026-10-03';
const DAY_MS = 86400000;

function ymdOf(date) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
function dowOf(ymd) { return new Date(ymd + 'T12:00:00Z').getUTCDay(); }
function shiftYmd(ymd, days) { return new Date(Date.parse(ymd + 'T12:00:00Z') + days * DAY_MS).toISOString().slice(0, 10); }
function daysBetween(a, b) { return Math.round((Date.parse(b + 'T12:00:00Z') - Date.parse(a + 'T12:00:00Z')) / DAY_MS); }

/** { key: Saturday ymd of the current/next festival, open: bool, daysUntil: 0 when open } */
function status(now) {
  const today = ymdOf(now || new Date());
  const dow = dowOf(today);
  if (dow === 6) return { key: today, open: true, daysUntil: 0, today: today };
  if (dow === 0) return { key: shiftYmd(today, -1), open: true, daysUntil: 0, today: today };
  const until = 6 - dow;
  return { key: shiftYmd(today, until), open: false, daysUntil: until, today: today };
}

// img() is injected by content.js so this file stays free of asset paths.
let img = function (name) { return '/img/magic/explore/' + name; };
function setImg(fn) { img = fn; }

const THEMES = [
  {
    id: 'lightning', name: 'Lightning Fair', icon: '⚡', theme: '#f0b429',
    blurb: 'Gale runs the fastest fair in the land. Quick words, quick feet!',
    host: { name: 'Gale', role: 'Storm eagle', img: 'npc_eagle.webp' },
    intro: [
      { who: 'Gale', text: 'Weekend! The Lightning Fair is open and every stall is FAST.' },
      { who: 'Gale', text: 'Festival stops cost no steps and pay double pages. Ready? Go!' }
    ],
    acts: [
      { type: 'speed', name: 'Bolt Booth', scene: 'scene_speed.webp', story: 'Forty-five seconds. How many can you catch?' },
      { type: 'synant', name: 'Twin Tent', scene: 'scene_tower.webp', story: 'Two doors, one right. Same or opposite?' },
      { type: 'sentence', name: 'Word Carousel', scene: 'scene_sentence.webp', story: 'The carousel scrambled a sentence. Put it back before the music stops.' },
      { type: 'speed', name: 'Thunder Finale', scene: 'scene_speed.webp', story: 'One more sprint. Beat your Bolt Booth score!' }
    ]
  },
  {
    id: 'ghost', name: 'Ghost Parade', icon: '👻', theme: '#8a7dc9',
    blurb: 'Whisper leads a lantern parade of words you once forgot. Catch them for good.',
    host: { name: 'Whisper', role: 'Library ghost', img: 'npc_ghost.webp' },
    intro: [
      { who: 'Whisper', text: 'Boo! Don\'t worry — only the words are haunted tonight.' },
      { who: 'Whisper', text: 'Every word you ever missed is marching in the parade. Catch them and they\'re yours forever.' }
    ],
    acts: [
      { type: 'ghost', name: 'Lantern Walk', scene: 'scene_ghost.webp', story: 'The first lanterns drift by, each one an old mistake.' },
      { type: 'odd', name: 'Masked Stall', scene: 'scene_tower.webp', story: 'Four masks, one is wearing the wrong word.' },
      { type: 'sort', name: 'Pumpkin Baskets', scene: 'scene_workshop.webp', story: 'Nouns, verbs, adjectives — the pumpkins want sorting.' },
      { type: 'ghost', name: 'Grand Parade', scene: 'scene_ghost.webp', story: 'The whole parade at once. Catch every ghost!' }
    ]
  },
  {
    id: 'story', name: 'Lantern Story Night', icon: '🏮', theme: '#e0705a',
    blurb: 'Professor Hoot hangs stories from the lanterns. Read, prove, and put them in order.',
    host: { name: 'Professor Hoot', role: 'Star librarian', img: 'npc_owl.webp' },
    intro: [
      { who: 'Professor Hoot', text: 'Hoo! Welcome to Story Night. Every lantern holds a tale.' },
      { who: 'Professor Hoot', text: 'Read closely — the best readers win the brightest lanterns.' }
    ],
    acts: [
      { type: 'scroll', qtype: 'MAIN_IDEA', name: 'First Lantern', scene: 'scene_library.webp', story: 'A short tale swings from the first lantern.' },
      { type: 'sequence', name: 'Stepping Stories', scene: 'scene_sequence.webp', story: 'The pages fell out of order. Set the stones right.' },
      { type: 'evidence', name: 'Proof Pavilion', scene: 'scene_evidence.webp', story: 'Answer, then light the sentence that proves it.' },
      { type: 'deep', name: 'Great Lantern', scene: 'scene_deep.webp', story: 'The biggest lantern, the longest story. Take your time.' }
    ]
  },
  {
    id: 'forge', name: 'Spell Forge Fair', icon: '🔨', theme: '#d08a2a',
    blurb: 'Cog fires up the forge. Letters, sounds and pairs — build words all weekend.',
    host: { name: 'Cog', role: 'Workshop robot', img: 'npc_robot.webp' },
    intro: [
      { who: 'Cog', text: 'BEEP. Forge Fair online. Hammers ready.' },
      { who: 'Cog', text: 'Spell it, hear it, match it. Double pages for every word you forge.' }
    ],
    acts: [
      { type: 'spell', name: 'Anvil Stall', scene: 'scene_crystal.webp', story: 'Letter tiles glow red-hot on the anvil.' },
      { type: 'match', name: 'Gear Pairs', scene: 'scene_workshop.webp', story: 'Every gear needs its matching tooth.' },
      { type: 'sound', name: 'Bell Tent', scene: 'scene_echo.webp', story: 'The bells ring a word. Which one?' },
      { type: 'sentence', name: 'Assembly Line', scene: 'scene_sentence.webp', story: 'A sentence rolls by in pieces. Assemble it.' }
    ]
  }
];

// Stops follow the golden road painted on map_festival.webp (bottom → ferris wheel).
const SPOTS = [[52, 94], [60, 80], [44, 66], [58, 52], [44, 37], [53, 18]];

function themeFor(key) {
  const weeks = Math.floor(daysBetween(EPOCH_SATURDAY, key) / 7);
  return THEMES[((weeks % THEMES.length) + THEMES.length) % THEMES.length];
}

const cache = {};

/** Region object for the festival of weekend `key` (Saturday ymd). Same shape as a content region. */
function regionFor(key) {
  if (cache[key]) return cache[key];
  const t = themeFor(key);
  const id = 'festival:' + key;
  const host = { name: t.host.name, role: t.host.role, img: img(t.host.img) };
  const nodes = [];
  nodes.push({ id: 'fv_' + key + '_0', type: 'npc', name: 'Festival Gate', scene: img('scene_festival.webp'), lines: t.intro });
  t.acts.forEach(function (a, i) {
    nodes.push({ id: 'fv_' + key + '_' + (i + 1), type: a.type, qtype: a.qtype, name: a.name, scene: img(a.scene), story: a.story });
  });
  nodes.push({ id: 'fv_' + key + '_5', type: 'treasure', name: 'Prize Tent', scene: img('scene_chest.webp'), story: 'Every festival ends at the Prize Tent!' });
  nodes.forEach(function (n, i) {
    n.region = id; n.order = i; n.steps = 0; n.hidden = false; n.festival = true;
    n.x = SPOTS[i][0]; n.y = SPOTS[i][1];
  });
  const region = {
    id: id, festival: true, key: key, themeId: t.id,
    order: 99, name: t.name, icon: t.icon, blurb: t.blurb, map: img('map_festival.webp'), theme: t.theme,
    npc: host, boss: { name: t.name, img: img('icon_festival.png') }, unlock: null,
    intro: t.intro, nodes: nodes, hidden: [], hiddenFrom: {}
  };
  cache[key] = region;
  return region;
}

function parseNodeId(id) {
  const m = /^fv_(\d{4}-\d{2}-\d{2})_(\d)$/.exec(String(id || ''));
  return m ? { key: m[1], i: Number(m[2]) } : null;
}

function nodeOf(id) {
  const p = parseNodeId(id);
  if (!p) return null;
  const region = regionFor(p.key);
  return region.nodes[p.i] || null;
}

function regionOf(id) {
  const s = String(id || '');
  if (s === 'festival') return regionFor(status().key);
  const m = /^festival:(\d{4}-\d{2}-\d{2})$/.exec(s);
  return m ? regionFor(m[1]) : null;
}

/** Upcoming festival teaser (closed days) or the open one. */
function brief(now) {
  const s = status(now);
  const t = themeFor(s.key);
  return { key: s.key, open: s.open, daysUntil: s.daysUntil, name: t.name, icon: t.icon, blurb: t.blurb, theme: t.theme, host: t.host.name };
}

module.exports = { THEMES, status, themeFor, regionFor, nodeOf, regionOf, parseNodeId, brief, setImg };
