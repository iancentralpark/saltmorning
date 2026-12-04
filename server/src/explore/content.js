/**
 * Word Trail content — "The Lost Lexicon". Regions and nodes are pure data: the map only decides
 * WHICH activity happens where; the words / passages are picked live for each student's level.
 *
 * Node types: find · npc · match · spell · cloze · sound · scroll · treasure · boss
 *             sentence · synant · odd · sort · speed · ghost · evidence · sequence · deep
 * Hidden nodes (region.hidden) sit off the path and are discovered by clearing their `from` node.
 */
const V = '?v=20261027q';
const IMG = '/img/magic/explore/';

function img(name) { return IMG + name + V; }

const ICONS = {
  find: img('icon_find.png'),
  npc: img('icon_npc.png'),
  match: img('icon_match.png'),
  spell: img('icon_spell.png'),
  cloze: img('icon_cloze.png'),
  sound: img('icon_sound.png'),
  scroll: img('icon_scroll.png'),
  treasure: img('icon_treasure.png'),
  boss: img('icon_boss.png'),
  sentence: img('icon_sentence.png'),
  synant: img('icon_synant.png'),
  odd: img('icon_odd.png'),
  sort: img('icon_sort.png'),
  speed: img('icon_speed.png'),
  ghost: img('icon_ghost.png'),
  evidence: img('icon_evidence.png'),
  sequence: img('icon_sequence.png'),
  deep: img('icon_deep.png'),
  crossword: img('icon_match.png'),
  hidden: img('icon_hidden.png'),
  cleared: img('icon_cleared.png'),
  locked: img('icon_node.png')
};

const TYPE_META = {
  find: { label: 'Word Find', hint: 'Something is hidden here. Tap to look around!', xp: 3 },
  npc: { label: 'Story', hint: 'Someone wants to talk to you.', xp: 2 },
  match: { label: 'Match Pairs', hint: 'Match each word with its meaning.', xp: 6 },
  spell: { label: 'Spell Forge', hint: 'Build the word from the letter tiles.', xp: 6 },
  cloze: { label: 'Cloze Bridge', hint: 'Fill the missing plank with the right word.', xp: 6 },
  sound: { label: 'Sound Stone', hint: 'Listen, then pick the word you heard.', xp: 6 },
  scroll: { label: 'Story Scroll', hint: 'Read a short story and answer.', xp: 8 },
  treasure: { label: 'Treasure', hint: 'A chest! Open it.', xp: 0 },
  boss: { label: 'Boss', hint: 'An Ink Blot minion blocks the way. Answer to drive it off!', xp: 25 },
  sentence: { label: 'Sentence Builder', hint: 'Put the words back in order to rebuild the sentence.', xp: 7 },
  synant: { label: 'Twin Gate', hint: 'Pick the word with the SAME or the OPPOSITE meaning.', xp: 6 },
  odd: { label: 'Odd One Out', hint: 'One of these words doesn\'t belong. Which?', xp: 6 },
  sort: { label: 'Word Sort', hint: 'Drop each word into the right basket.', xp: 6 },
  speed: { label: 'Speed Run', hint: 'Answer as many as you can before the clock runs out!', xp: 8 },
  ghost: { label: 'Ghost of Mistakes', hint: 'Words you missed before come back to haunt you. Catch them!', xp: 8 },
  evidence: { label: 'Evidence Hunt', hint: 'Answer, then tap the sentence in the story that proves it.', xp: 9 },
  sequence: { label: 'Sequence Stones', hint: 'Put the story\'s sentences back in the right order.', xp: 8 },
  deep: { label: 'Deep Dive', hint: 'A longer passage with more questions. Take your time.', xp: 12 },
  crossword: { label: 'Crossword', hint: 'Fit the words into the grid. Crossings help!', xp: 8 }
};

const VILLAIN = { name: 'Ink Blot', img: img('villain_inkblot.webp') };

const REGIONS = [
  {
    id: 'meadow',
    order: 0,
    name: 'Whispering Meadow',
    icon: '🌼',
    blurb: 'The first page of the Lost Lexicon blew into this sunny meadow.',
    map: img('map_meadow.webp'),
    theme: '#5fa85a',
    npc: { name: 'Pip', role: 'Librarian fairy', img: img('scene_npc.webp') },
    boss: { name: 'Inkling', img: img('boss_inkling.webp'), scene: img('scene_boss_meadow.webp'), hearts: 6 },
    unlock: null,
    intro: [
      { who: 'Pip', text: 'Oh! A new student! I\'m Pip, keeper of the Lexicon — or I was, until Ink Blot tore it apart.' },
      { who: 'Pip', text: 'The pages flew everywhere. Every page you find brings a word back to the world!' },
      { who: 'Pip', text: 'Follow the glowing stops. Look, listen, spell — and we\'ll fix this together.' }
    ],
    nodes: [
      { id: 'm01', type: 'find', name: 'Trail Sign', x: 50, y: 95, scene: img('scene_meadow.webp'),
        story: 'Something sparkles in the grass by the old sign…' },
      { id: 'm02', type: 'npc', name: 'Meet Pip', x: 28, y: 89, scene: img('scene_npc.webp'),
        lines: [
          { who: 'Pip', text: 'You found a Word Crystal already? You\'re a natural!' },
          { who: 'Pip', text: 'Ink Blot\'s little Inkling is somewhere past the windmill. Collect pages on the way and it will have no power over you.' }
        ] },
      { id: 'm03', type: 'match', name: 'Flower Patch', x: 72, y: 87, scene: img('scene_meadow.webp'),
        story: 'The flowers whisper words and meanings. Pair them up!' },
      { id: 'm04', type: 'cloze', name: 'Brook Bridge', x: 54, y: 77, scene: img('scene_brook.webp'),
        story: 'A plank is missing from the bridge. Only the right word will hold your weight.' },
      { id: 'm05', type: 'sound', name: 'Echo Stone', x: 84, y: 68, scene: img('scene_echo.webp'),
        story: 'A smooth stone hums a word when you touch it. Listen closely.' },
      { id: 'm06', type: 'find', name: 'Mossy Stones', x: 70, y: 58, scene: img('scene_find.webp'),
        story: 'Something glints between the mossy stones by the brook.' },
      { id: 'm07', type: 'spell', name: 'Old Stump', x: 78, y: 46, scene: img('scene_meadow.webp'),
        story: 'Letter tiles are scattered on the stump. Put the word back together.' },
      { id: 'm08', type: 'scroll', name: 'Picnic Blanket', x: 48, y: 52, scene: img('scene_find.webp'),
        story: 'Someone left a short story on the blanket. Read it before the wind takes it!' },
      { id: 'm09', type: 'match', name: 'Oak Hollow', x: 22, y: 50, scene: img('scene_meadow.webp'),
        story: 'Words are carved inside the hollow oak. Match them to their meanings.' },
      { id: 'm10', type: 'treasure', name: 'Hidden Chest', x: 36, y: 40, scene: img('scene_chest.webp'),
        story: 'A chest half-buried in the wildflowers!' },
      { id: 'm11', type: 'cloze', name: 'Hillside Path', x: 56, y: 32, scene: img('scene_brook.webp'),
        story: 'Stepping stones up the hill — each one is a missing word.' },
      { id: 'm11c', type: 'crossword', name: 'Puzzle Picnic', x: 40, y: 26, scene: img('scene_meadow.webp'),
        story: 'A picnic cloth is printed with empty word boxes. Fill them using the clues!' },
      { id: 'm12', type: 'sound', name: 'Windmill', x: 80, y: 21, scene: img('scene_echo.webp'),
        story: 'The windmill sails whistle words in the breeze. Listen!' },
      { id: 'm13', type: 'spell', name: 'Nest Tree', x: 18, y: 15, scene: img('scene_meadow.webp'),
        story: 'The birds have woven letter tiles into their nest.' },
      { id: 'm14', type: 'npc', name: 'Pip\'s Warning', x: 38, y: 9, scene: img('scene_npc.webp'),
        lines: [
          { who: 'Pip', text: 'Careful! The Inkling is just ahead. It hates words it can\'t erase.' },
          { who: 'Pip', text: 'Every correct answer burns away its ink. You can do this!' }
        ] },
      { id: 'm15', type: 'boss', name: 'Inkling', x: 62, y: 5, steps: 2, scene: img('scene_boss_meadow.webp'),
        story: 'The Inkling bubbles up from a puddle of ink. "No more words!" it gurgles.' }
    ],
    hidden: [
      { id: 'mh1', type: 'treasure', name: 'Fox Den', from: 'm04', x: 20, y: 72, scene: img('scene_chest.webp'),
        story: 'A fox dug a tunnel under the bridge — and buried a chest in it!' },
      { id: 'mh2', type: 'find', name: 'Fairy Ring', from: 'm09', x: 10, y: 38, scene: img('scene_find.webp'),
        story: 'A circle of mushrooms hides a word only fairies know.' },
      { id: 'mh3', type: 'ghost', name: 'Scarecrow', from: 'm12', x: 90, y: 32, scene: img('scene_ghost.webp'),
        story: 'The scarecrow whispers words you once forgot…' }
    ]
  },
  {
    id: 'caves',
    order: 1,
    name: 'Crystal Caves',
    icon: '💎',
    blurb: 'Pages echo deep in the glowing caves. Listen and spell your way through.',
    map: img('map_caves.webp'),
    theme: '#5a73c9',
    npc: { name: 'Digby', role: 'Mole miner', img: img('npc_digby.webp') },
    boss: { name: 'Crystal Crab', img: img('boss_crab.webp'), scene: img('scene_boss_cave.webp'), hearts: 7 },
    unlock: { region: 'meadow', starsPct: 0.6 },
    egg: 'egg_slime',
    intro: [
      { who: 'Digby', text: 'Mind yer head! Name\'s Digby. These caves repeat every word you say — handy for learning, I reckon.' },
      { who: 'Digby', text: 'A big crab with ink on its claws took over the deep tunnel. Reckon you can out-spell it?' }
    ],
    nodes: [
      { id: 'c01', type: 'npc', name: 'Cave Mouth', x: 50, y: 95, scene: img('npc_digby.webp'),
        lines: [
          { who: 'Digby', text: 'A meadow hero! Pip sent word by sparrow.' },
          { who: 'Digby', text: 'The crystals here hum words. Listen first, then spell. Off ya go!' }
        ] },
      { id: 'c02', type: 'sound', name: 'Humming Crystal', x: 32, y: 89, scene: img('scene_crystal.webp'),
        story: 'The crystal hums a word. Which one is it?' },
      { id: 'c03', type: 'spell', name: 'Letter Veins', x: 64, y: 83, scene: img('scene_crystal.webp'),
        story: 'Glowing letters run through the rock like veins of gold.' },
      { id: 'c04', type: 'find', name: 'Mushroom Grove', x: 36, y: 77, scene: img('scene_mushroom.webp'),
        story: 'Tiny lights dance between the mushrooms. One of them is a word!' },
      { id: 'c05', type: 'cloze', name: 'Lily Pad Lake', x: 66, y: 71, scene: img('scene_crystal.webp'),
        story: 'Hop across the lily pads — only the right word floats.' },
      { id: 'c06', type: 'match', name: 'Mirror Pool', x: 38, y: 64, scene: img('scene_crystal.webp'),
        story: 'The pool reflects words and their meanings. Match the reflections.' },
      { id: 'c07', type: 'scroll', name: 'Miner\'s Journal', x: 66, y: 58, scene: img('scene_mushroom.webp'),
        story: 'Digby left a page of his journal here. Read what happened.' },
      { id: 'c08', type: 'sound', name: 'Echo Chamber', x: 34, y: 51, scene: img('scene_echo.webp'),
        story: 'The chamber repeats a word three times. Catch it!' },
      { id: 'c09', type: 'treasure', name: 'Gem Cache', x: 62, y: 45, scene: img('scene_chest.webp'),
        story: 'A miner\'s chest wedged between two crystals.' },
      { id: 'c10', type: 'spell', name: 'Crystal Forge', x: 32, y: 38, scene: img('scene_crystal.webp'),
        story: 'Heat glows under the forge. Hammer the letters into a word.' },
      { id: 'c11', type: 'cloze', name: 'Rope Bridge', x: 60, y: 32, scene: img('scene_brook.webp'),
        story: 'A rope bridge over the dark. Each knot is a missing word.' },
      { id: 'c12', type: 'find', name: 'Glow Worm Nook', x: 36, y: 25, scene: img('scene_mushroom.webp'),
        story: 'Glow worms spell something on the ceiling…' },
      { id: 'c13', type: 'match', name: 'Stalactite Hall', x: 64, y: 19, scene: img('scene_crystal.webp'),
        story: 'Drips of water ring like bells — each one a word to match.' },
      { id: 'c14', type: 'npc', name: 'Digby\'s Lamp', x: 42, y: 13, scene: img('npc_digby.webp'),
        lines: [
          { who: 'Digby', text: 'The crab\'s shell is made of crystal — it cracks when you spell right!' },
          { who: 'Digby', text: 'Take my lamp. Light always finds the right word.' }
        ] },
      { id: 'c15', type: 'boss', name: 'Crystal Crab', x: 50, y: 5, steps: 2, scene: img('scene_boss_cave.webp'),
        story: 'The Crystal Crab clacks its inky claws and blocks the deep tunnel.' }
    ],
    hidden: [
      { id: 'ch1', type: 'treasure', name: 'Bat Roost', from: 'c05', x: 88, y: 76, scene: img('scene_chest.webp'),
        story: 'Behind the sleeping bats — a dusty old chest.' },
      { id: 'ch2', type: 'sound', name: 'Whisper Crack', from: 'c10', x: 10, y: 44, scene: img('scene_echo.webp'),
        story: 'A thin crack in the wall whispers very quietly.' },
      { id: 'ch3', type: 'find', name: 'Geode Pocket', from: 'c13', x: 88, y: 24, scene: img('scene_crystal.webp'),
        story: 'A cracked geode with a word glowing inside.' }
    ]
  },
  {
    id: 'library',
    order: 2,
    name: 'Sunken Library',
    icon: '📚',
    blurb: 'A flooded library where the stories still float. Read your way to the surface.',
    map: img('map_library.webp'),
    theme: '#2f8f8f',
    npc: { name: 'Whisper', role: 'Ghost librarian', img: img('npc_ghost.webp') },
    boss: { name: 'Bookworm', img: img('boss_bookworm.webp'), scene: img('scene_boss_library.webp'), hearts: 7 },
    unlock: { region: 'caves', starsPct: 0.6, mastered: 20 },
    intro: [
      { who: 'Whisper', text: 'Shhh… welcome to the Sunken Library. I\'m Whisper. I\'ve kept these stories dry for a hundred years.' },
      { who: 'Whisper', text: 'Ink Blot sent a Bookworm to chew through the titles. Read carefully — a story you understand can\'t be eaten.' }
    ],
    nodes: [
      { id: 'l01', type: 'npc', name: 'Reading Room', x: 50, y: 95, scene: img('npc_ghost.webp'),
        lines: [
          { who: 'Whisper', text: 'Every scroll here asks one thing: what is this story really about?' },
          { who: 'Whisper', text: 'Find the title, find the order, find the proof. Then the Bookworm has nothing to chew.' }
        ] },
      { id: 'l02', type: 'scroll', qtype: 'MAIN_IDEA', name: 'Title Pick', x: 28, y: 89, scene: img('scene_library.webp'),
        story: 'The title has washed off this scroll. What is the story mostly about?' },
      { id: 'l03', type: 'sequence', name: 'Floating Pages', x: 72, y: 86, scene: img('scene_sequence.webp'),
        story: 'The pages of a story drift apart in the water. Put them back in order.' },
      { id: 'l04', type: 'match', name: 'Card Catalog', x: 54, y: 78, scene: img('scene_library.webp'),
        story: 'The catalog cards are shuffled. Match each word with its meaning.' },
      { id: 'l05', type: 'sound', name: 'Jellyfish Lanterns', x: 82, y: 69, scene: img('scene_echo.webp'),
        story: 'The jellyfish glow and hum a word each time they pulse.' },
      { id: 'l06', type: 'find', name: 'Sunken Desk', x: 66, y: 60, scene: img('scene_library.webp'),
        story: 'A word is pressed into the wax of an old desk.' },
      { id: 'l07', type: 'evidence', name: 'Proof Shelf', x: 36, y: 56, scene: img('scene_evidence.webp'),
        story: 'Whisper wants proof. Answer, then point to the sentence that shows it.' },
      { id: 'l08', type: 'scroll', qtype: 'DETAIL', name: 'Detail Drawer', x: 22, y: 47, scene: img('scene_library.webp'),
        story: 'A drawer of tiny details. Read closely — the answer is right there in the story.' },
      { id: 'l09', type: 'treasure', name: 'Librarian\'s Chest', x: 48, y: 42, scene: img('scene_chest.webp'),
        story: 'A chest tucked behind the returns desk.' },
      { id: 'l10', type: 'spell', name: 'Ink Well', x: 74, y: 36, scene: img('scene_crystal.webp'),
        story: 'Letters swirl in the ink well. Fish them out in the right order.' },
      { id: 'l10c', type: 'crossword', name: 'Catalog Grid', x: 42, y: 33, scene: img('scene_library.webp'),
        story: 'Whisper left a crossword in the catalog. Crossings unlock the shelf.' },
      { id: 'l11', type: 'sequence', name: 'Stair of Stories', x: 58, y: 29, scene: img('scene_sequence.webp'),
        story: 'Each stair is a sentence. Climb them in story order.' },
      { id: 'l12', type: 'scroll', qtype: 'MAIN_IDEA', name: 'Grand Hall Scroll', x: 30, y: 24, scene: img('scene_library.webp'),
        story: 'The biggest scroll in the hall. What is its main idea?' },
      { id: 'l13', type: 'cloze', name: 'Bubble Bridge', x: 20, y: 15, scene: img('scene_brook.webp'),
        story: 'A bridge of bubbles — fill each gap before it pops.' },
      { id: 'l14', type: 'npc', name: 'Whisper\'s Warning', x: 44, y: 10, scene: img('npc_ghost.webp'),
        lines: [
          { who: 'Whisper', text: 'The Bookworm is in the vault. It gets smaller every time you read a story right.' },
          { who: 'Whisper', text: 'Go on. I\'ll hold the lantern.' }
        ] },
      { id: 'l15', type: 'boss', name: 'Bookworm', x: 62, y: 5, steps: 2, scene: img('scene_boss_library.webp'),
        story: 'The Bookworm bursts out of a giant book, chewing on the title page!' }
    ],
    hidden: [
      { id: 'lh1', type: 'treasure', name: 'Lost & Found', from: 'l04', x: 14, y: 76, scene: img('scene_chest.webp'),
        story: 'A box of lost things — and a chest nobody claimed.' },
      { id: 'lh2', type: 'scroll', qtype: 'CHARACTER', name: 'Secret Diary', from: 'l08', x: 10, y: 34, scene: img('scene_page.webp'),
        story: 'Someone\'s diary, hidden behind the shelf. Who is this person?' },
      { id: 'lh3', type: 'find', name: 'Bookmark Nook', from: 'l12', x: 88, y: 22, scene: img('scene_find.webp'),
        story: 'A golden bookmark with a word stitched into it.' }
    ]
  },
  {
    id: 'workshop',
    order: 3,
    name: 'Clockwork Workshop',
    icon: '⚙️',
    blurb: 'Gears, pipes and word-machines. Build sentences and sort the parts.',
    map: img('map_workshop.webp'),
    theme: '#c07a2a',
    npc: { name: 'Cog', role: 'Clockwork artisan', img: img('npc_robot.webp') },
    boss: { name: 'Gearhead', img: img('boss_gearhead.webp'), scene: img('scene_boss_workshop.webp'), hearts: 8 },
    unlock: { region: 'library', starsPct: 0.6, mastered: 40 },
    egg: 'egg_penguin',
    intro: [
      { who: 'Cog', text: 'Beep! Visitor detected. I am Cog. I build sentences — nouns, verbs, adjectives, all in the right slots.' },
      { who: 'Cog', text: 'Ink Blot jammed my machines with a Gearhead. Help me sort the parts and I\'ll show you how words fit together.' }
    ],
    nodes: [
      { id: 'w01', type: 'npc', name: 'Workbench', x: 50, y: 95, scene: img('npc_robot.webp'),
        lines: [
          { who: 'Cog', text: 'A sentence is a machine: every word is a part with a job.' },
          { who: 'Cog', text: 'Naming words, action words, describing words. Sort them, and the machine runs!' }
        ] },
      { id: 'w02', type: 'sentence', name: 'Conveyor Belt', x: 28, y: 89, scene: img('scene_sentence.webp'),
        story: 'Word blocks tumble off the belt. Put them back in order.' },
      { id: 'w03', type: 'sort', name: 'Parts Bins', x: 72, y: 86, scene: img('scene_workshop.webp'),
        story: 'Three bins, three kinds of words. Drop each word where it belongs.' },
      { id: 'w04', type: 'odd', name: 'Faulty Gear', x: 54, y: 78, scene: img('scene_workshop.webp'),
        story: 'One gear in each set doesn\'t fit. Find the odd one out.' },
      { id: 'w05', type: 'find', name: 'Toolbox', x: 82, y: 69, scene: img('scene_find.webp'),
        story: 'A word is engraved on the bottom of the toolbox.' },
      { id: 'w06', type: 'sentence', name: 'Assembly Line', x: 66, y: 60, scene: img('scene_sentence.webp'),
        story: 'The assembly line stopped. Rebuild the sentence to restart it.' },
      { id: 'w07', type: 'match', name: 'Blueprint Wall', x: 36, y: 56, scene: img('scene_workshop.webp'),
        story: 'Blueprints and labels got mixed up. Match them.' },
      { id: 'w08', type: 'treasure', name: 'Spare Parts Crate', x: 22, y: 47, scene: img('scene_chest.webp'),
        story: 'A crate marked SPARE PARTS. Something rattles inside.' },
      { id: 'w09', type: 'odd', name: 'Loose Bolt', x: 48, y: 42, scene: img('scene_workshop.webp'),
        story: 'Every set has one loose bolt. Which word is different?' },
      { id: 'w10', type: 'sort', name: 'Sorting Machine', x: 74, y: 36, scene: img('scene_workshop.webp'),
        story: 'Cog\'s sorting machine is jammed. Do its job by hand.' },
      { id: 'w11', type: 'cloze', name: 'Steam Pipes', x: 58, y: 29, scene: img('scene_brook.webp'),
        story: 'Each pipe is missing a word-valve. Fit the right one.' },
      { id: 'w12', type: 'sentence', name: 'Big Press', x: 30, y: 24, scene: img('scene_sentence.webp'),
        story: 'The press stamps sentences — but only in the right order.' },
      { id: 'w13', type: 'spell', name: 'Letter Stamps', x: 20, y: 15, scene: img('scene_crystal.webp'),
        story: 'Metal letter stamps in a drawer. Line them up to spell the word.' },
      { id: 'w14', type: 'npc', name: 'Cog\'s Warning', x: 44, y: 10, scene: img('npc_robot.webp'),
        lines: [
          { who: 'Cog', text: 'Gearhead is in the engine room. Its gears are stuck with ink.' },
          { who: 'Cog', text: 'Every right answer loosens a gear. Beep — good luck!' }
        ] },
      { id: 'w15', type: 'boss', name: 'Gearhead', x: 62, y: 5, steps: 2, scene: img('scene_boss_workshop.webp'),
        story: 'Gearhead stomps out of the steam, ink dripping from every joint.' }
    ],
    hidden: [
      { id: 'wh1', type: 'treasure', name: 'Oil Can Shelf', from: 'w04', x: 14, y: 70, scene: img('scene_chest.webp'),
        story: 'Behind the oil cans — a small locked box.' },
      { id: 'wh2', type: 'synant', name: 'Mirror Gears', from: 'w09', x: 88, y: 48, scene: img('scene_workshop.webp'),
        story: 'Two gears that turn opposite ways. Same or opposite?' },
      { id: 'wh3', type: 'find', name: 'Cuckoo Clock', from: 'w12', x: 10, y: 28, scene: img('scene_find.webp'),
        story: 'The cuckoo pops out holding a word!' }
    ]
  },
  {
    id: 'peaks',
    order: 4,
    name: 'Thunder Peaks',
    icon: '⚡',
    blurb: 'Storm-wrapped mountains where words come fast. Think quick!',
    map: img('map_peaks.webp'),
    theme: '#7c5cc4',
    npc: { name: 'Gale', role: 'Eagle sentinel', img: img('npc_eagle.webp') },
    boss: { name: 'Stormbelly', img: img('boss_storm.webp'), scene: img('scene_boss_peaks.webp'), hearts: 8 },
    unlock: { region: 'workshop', starsPct: 0.65, mastered: 60 },
    intro: [
      { who: 'Gale', text: 'Up here the wind doesn\'t wait, and neither do I. I\'m Gale, sentinel of Thunder Peaks.' },
      { who: 'Gale', text: 'Stormbelly is throwing lightning at the summit. Answer fast, pick the twin words, and the storm will break.' }
    ],
    nodes: [
      { id: 'p01', type: 'npc', name: 'Base Camp', x: 50, y: 95, scene: img('npc_eagle.webp'),
        lines: [
          { who: 'Gale', text: 'Rule of the peaks: a word you know fast is a word you truly own.' },
          { who: 'Gale', text: 'Same-meaning words open the gold gate. Opposite words open the silver one. Climb!' }
        ] },
      { id: 'p02', type: 'speed', name: 'Lightning Ridge', x: 28, y: 89, scene: img('scene_speed.webp'),
        story: 'Lightning flashes — answer as many as you can before it fades!' },
      { id: 'p03', type: 'synant', name: 'Twin Gate', x: 72, y: 86, scene: img('scene_peaks.webp'),
        story: 'Two gates: gold for the SAME meaning, silver for the OPPOSITE.' },
      { id: 'p04', type: 'cloze', name: 'Rope Bridge', x: 54, y: 78, scene: img('scene_peaks.webp'),
        story: 'The bridge sways in the wind. Each missing plank is a word.' },
      { id: 'p05', type: 'synant', name: 'Echo Cliff', x: 82, y: 69, scene: img('scene_peaks.webp'),
        story: 'The cliff echoes a word back — but changed. Same or opposite?' },
      { id: 'p06', type: 'find', name: 'Eagle Nest', x: 66, y: 60, scene: img('scene_find.webp'),
        story: 'A shiny word tucked into the nest.' },
      { id: 'p07', type: 'speed', name: 'Thunder Run', x: 36, y: 56, scene: img('scene_speed.webp'),
        story: 'Run between thunderclaps. Fast answers only!' },
      { id: 'p08', type: 'match', name: 'Crystal Ledge', x: 22, y: 47, scene: img('scene_crystal.webp'),
        story: 'Storm crystals hum words and meanings. Match them.' },
      { id: 'p09', type: 'treasure', name: 'Climber\'s Cache', x: 48, y: 42, scene: img('scene_chest.webp'),
        story: 'A chest left by a climber long ago.' },
      { id: 'p10', type: 'synant', name: 'Mirror Lake', x: 74, y: 36, scene: img('scene_peaks.webp'),
        story: 'The lake shows every word\'s twin — or its opposite.' },
      { id: 'p11', type: 'sound', name: 'Wind Chimes', x: 58, y: 29, scene: img('scene_echo.webp'),
        story: 'Chimes ring a word in the gale. Listen hard!' },
      { id: 'p12', type: 'speed', name: 'Summit Sprint', x: 30, y: 24, scene: img('scene_speed.webp'),
        story: 'The last sprint to the summit. Go, go, go!' },
      { id: 'p13', type: 'odd', name: 'Storm Stones', x: 20, y: 15, scene: img('scene_peaks.webp'),
        story: 'Four stones, one struck by lightning. Which doesn\'t belong?' },
      { id: 'p14', type: 'npc', name: 'Gale\'s Warning', x: 44, y: 10, scene: img('npc_eagle.webp'),
        lines: [
          { who: 'Gale', text: 'Stormbelly is right above us. Every right answer thins the cloud.' },
          { who: 'Gale', text: 'Breathe. Then answer fast.' }
        ] },
      { id: 'p15', type: 'boss', name: 'Stormbelly', x: 62, y: 5, steps: 2, scene: img('scene_boss_peaks.webp'),
        story: 'Stormbelly rumbles down from the clouds, crackling with purple ink-lightning.' }
    ],
    hidden: [
      { id: 'ph1', type: 'treasure', name: 'Goat Trail', from: 'p04', x: 14, y: 72, scene: img('scene_chest.webp'),
        story: 'A narrow goat trail leads to a chest on a ledge.' },
      { id: 'ph2', type: 'speed', name: 'Lightning Rod', from: 'p08', x: 88, y: 50, scene: img('scene_speed.webp'),
        story: 'Touch the rod and the clock starts!' },
      { id: 'ph3', type: 'find', name: 'Ice Cave', from: 'p12', x: 88, y: 20, scene: img('scene_find.webp'),
        story: 'A word frozen in the ice.' }
    ]
  },
  {
    id: 'marsh',
    order: 5,
    name: 'Shadow Marsh',
    icon: '🏮',
    blurb: 'A misty marsh where forgotten words drift as ghosts. Catch them again.',
    map: img('map_marsh.webp'),
    theme: '#4f8a63',
    npc: { name: 'Lumen', role: 'Lantern frog', img: img('npc_frog.webp') },
    boss: { name: 'Bogwart', img: img('boss_bog.webp'), scene: img('scene_boss_marsh.webp'), hearts: 9 },
    unlock: { region: 'peaks', starsPct: 0.65, mastered: 80 },
    egg: 'egg_frog',
    intro: [
      { who: 'Lumen', text: 'Ribbit. Stay close to the lantern. I\'m Lumen — I light the boardwalk for travellers.' },
      { who: 'Lumen', text: 'The marsh keeps the words you forgot. They float about as little ghosts. Catch them, and they\'re yours for good.' }
    ],
    nodes: [
      { id: 's01', type: 'npc', name: 'Lantern Dock', x: 50, y: 95, scene: img('npc_frog.webp'),
        lines: [
          { who: 'Lumen', text: 'Everyone forgets words. The brave ones come back for them.' },
          { who: 'Lumen', text: 'And read between the lines here — the marsh never says things straight.' }
        ] },
      { id: 's02', type: 'ghost', name: 'Will-o-Wisp', x: 28, y: 89, scene: img('scene_ghost.webp'),
        story: 'A wisp flickers with a word you once missed.' },
      { id: 's03', type: 'scroll', qtype: 'INFERENCE', name: 'Mind Reader', x: 72, y: 86, scene: img('scene_marsh.webp'),
        story: 'The story doesn\'t say it outright. What can you tell anyway?' },
      { id: 's04', type: 'ghost', name: 'Foggy Hollow', x: 54, y: 78, scene: img('scene_ghost.webp'),
        story: 'Ghost words drift in the fog. Catch them before they fade.' },
      { id: 's05', type: 'find', name: 'Lily Pads', x: 82, y: 69, scene: img('scene_find.webp'),
        story: 'A word floats on a lily pad.' },
      { id: 's06', type: 'evidence', name: 'Footprint Trail', x: 66, y: 60, scene: img('scene_evidence.webp'),
        story: 'Follow the footprints to the sentence that proves your answer.' },
      { id: 's07', type: 'sequence', name: 'Stepping Stones', x: 36, y: 56, scene: img('scene_sequence.webp'),
        story: 'Cross the stones in story order or you\'ll get wet.' },
      { id: 's08', type: 'treasure', name: 'Sunken Boat', x: 22, y: 47, scene: img('scene_chest.webp'),
        story: 'A chest inside a half-sunk rowing boat.' },
      { id: 's09', type: 'ghost', name: 'Haunted Hut', x: 48, y: 42, scene: img('scene_ghost.webp'),
        story: 'The hut is full of ghosts — all words you\'ve met before.' },
      { id: 's10', type: 'scroll', qtype: 'INFERENCE', name: 'Fog Reader', x: 74, y: 36, scene: img('scene_marsh.webp'),
        story: 'Read through the fog. What does the story suggest?' },
      { id: 's11', type: 'spell', name: 'Reed Loom', x: 58, y: 29, scene: img('scene_crystal.webp'),
        story: 'Letters woven into the reeds. Pull them out in order.' },
      { id: 's12', type: 'ghost', name: 'Graveyard of Words', x: 30, y: 24, scene: img('scene_ghost.webp'),
        story: 'Every stone names a word you forgot. Wake them up.' },
      { id: 's13', type: 'synant', name: 'Mirror Marsh', x: 20, y: 15, scene: img('scene_marsh.webp'),
        story: 'The still water shows each word\'s twin — or its shadow.' },
      { id: 's14', type: 'npc', name: 'Lumen\'s Warning', x: 44, y: 10, scene: img('npc_frog.webp'),
        lines: [
          { who: 'Lumen', text: 'Bogwart sleeps in the deep pool. It wakes when it smells forgotten words.' },
          { who: 'Lumen', text: 'You haven\'t forgotten any today. Go show it.' }
        ] },
      { id: 's15', type: 'boss', name: 'Bogwart', x: 62, y: 5, steps: 2, scene: img('scene_boss_marsh.webp'),
        story: 'Bogwart rises from the pool, dripping mud and ink.' }
    ],
    hidden: [
      { id: 'sh1', type: 'ghost', name: 'Lantern Graveyard', from: 's04', x: 14, y: 72, scene: img('scene_ghost.webp'),
        story: 'Old lanterns flicker with very old mistakes.' },
      { id: 'sh2', type: 'treasure', name: 'Heron\'s Nest', from: 's09', x: 88, y: 50, scene: img('scene_chest.webp'),
        story: 'The heron collected shiny things — including a chest.' },
      { id: 'sh3', type: 'find', name: 'Firefly Jar', from: 's12', x: 10, y: 30, scene: img('scene_find.webp'),
        story: 'Fireflies spell a word inside the jar.' }
    ]
  },
  {
    id: 'observatory',
    order: 6,
    name: 'Starfall Observatory',
    icon: '🔭',
    blurb: 'Read deeply under the stars. Why did the author write it? How is it built?',
    map: img('map_observatory.webp'),
    theme: '#3b4fa8',
    npc: { name: 'Professor Hoot', role: 'Owl astronomer', img: img('npc_owl.webp') },
    boss: { name: 'Comet Gobbler', img: img('boss_comet.webp'), scene: img('scene_boss_observatory.webp'), hearts: 9 },
    unlock: { region: 'marsh', starsPct: 0.7, mastered: 100 },
    egg: 'egg_owl',
    intro: [
      { who: 'Professor Hoot', text: 'Hoo! A night visitor. I am Professor Hoot. Up here we read stories the way we read stars — slowly, and all the way through.' },
      { who: 'Professor Hoot', text: 'A Comet Gobbler is eating the star charts. Show it you can see the whole picture.' }
    ],
    nodes: [
      { id: 'o01', type: 'npc', name: 'Star Gate', x: 50, y: 95, scene: img('npc_owl.webp'),
        lines: [
          { who: 'Professor Hoot', text: 'Ask of every story: why was it written? how is it built? who is this person, really?' },
          { who: 'Professor Hoot', text: 'Long passages await. Take your time — the stars aren\'t going anywhere.' }
        ] },
      { id: 'o02', type: 'deep', name: 'Deep Sky Dive', x: 28, y: 89, scene: img('scene_deep.webp'),
        story: 'A long passage, many questions. Dive in.' },
      { id: 'o03', type: 'scroll', qtype: 'AUTHOR_PURPOSE', name: 'Author\'s Desk', x: 72, y: 86, scene: img('scene_observatory.webp'),
        story: 'Why did the author write this? Sit at the desk and think.' },
      { id: 'o04', type: 'evidence', name: 'Telescope Lens', x: 54, y: 78, scene: img('scene_evidence.webp'),
        story: 'Focus the lens on the exact sentence that proves it.' },
      { id: 'o05', type: 'scroll', qtype: 'TEXT_STRUCTURE', name: 'Star Chart', x: 82, y: 69, scene: img('scene_observatory.webp'),
        story: 'How is this text built? Compare, cause and effect, steps…' },
      { id: 'o06', type: 'find', name: 'Meteor Crater', x: 66, y: 60, scene: img('scene_find.webp'),
        story: 'A word fell from the sky and landed here.' },
      { id: 'o07', type: 'deep', name: 'Planetarium', x: 36, y: 56, scene: img('scene_deep.webp'),
        story: 'The dome lights up with a long story.' },
      { id: 'o08', type: 'scroll', qtype: 'CHARACTER', name: 'Character Mask', x: 22, y: 47, scene: img('scene_observatory.webp'),
        story: 'Put on the mask. What is this character really like?' },
      { id: 'o09', type: 'treasure', name: 'Comet Capsule', x: 48, y: 42, scene: img('scene_chest.webp'),
        story: 'A capsule that fell with the last comet.' },
      { id: 'o10', type: 'scroll', qtype: 'VOCAB_IN_CONTEXT', name: 'Word in Orbit', x: 74, y: 36, scene: img('scene_observatory.webp'),
        story: 'A word orbits a sentence. What does it mean right here?' },
      { id: 'o11', type: 'sequence', name: 'Constellation', x: 58, y: 29, scene: img('scene_sequence.webp'),
        story: 'Connect the sentences like stars, in order.' },
      { id: 'o12', type: 'deep', name: 'Great Telescope', x: 30, y: 24, scene: img('scene_deep.webp'),
        story: 'The biggest lens shows the longest story.' },
      { id: 'o13', type: 'sentence', name: 'Orbit Builder', x: 20, y: 15, scene: img('scene_sentence.webp'),
        story: 'Set the words in orbit, in the right order.' },
      { id: 'o14', type: 'npc', name: 'Hoot\'s Warning', x: 44, y: 10, scene: img('npc_owl.webp'),
        lines: [
          { who: 'Professor Hoot', text: 'The Comet Gobbler is on the roof. It hates a reader who finishes the whole page.' },
          { who: 'Professor Hoot', text: 'Hoo! Up you go.' }
        ] },
      { id: 'o15', type: 'boss', name: 'Comet Gobbler', x: 62, y: 5, steps: 2, scene: img('scene_boss_observatory.webp'),
        story: 'The Comet Gobbler streaks down, trailing black ink across the stars.' }
    ],
    hidden: [
      { id: 'oh1', type: 'treasure', name: 'Moon Garden', from: 'o04', x: 14, y: 72, scene: img('scene_chest.webp'),
        story: 'Flowers that only bloom at night — around a chest.' },
      { id: 'oh2', type: 'ghost', name: 'Shooting Star', from: 'o08', x: 88, y: 50, scene: img('scene_ghost.webp'),
        story: 'A star streaks by carrying words you missed.' },
      { id: 'oh3', type: 'find', name: 'Owl Library', from: 'o12', x: 88, y: 18, scene: img('scene_find.webp'),
        story: 'Professor Hoot\'s private shelf holds one special word.' }
    ]
  },
  {
    id: 'tower',
    order: 7,
    name: 'Lexicon Tower',
    icon: '🗼',
    blurb: 'Every skill you learned, every floor of the tower. Ink Blot waits at the top.',
    map: img('map_tower.webp'),
    theme: '#8a4fc4',
    npc: { name: 'Pip', role: 'Librarian fairy', img: img('scene_npc.webp') },
    boss: { name: 'Ink Blot', img: img('boss_inkblot.webp'), scene: img('scene_boss_tower.webp'), hearts: 10, lives: 4, final: true },
    unlock: { region: 'observatory', starsPct: 0.7, mastered: 130 },
    egg: 'egg_dragon',
    intro: [
      { who: 'Pip', text: 'You made it. The Lexicon Tower — where the great dictionary used to live.' },
      { who: 'Pip', text: 'Ink Blot is at the very top with the last pages. Every floor will test something you learned. I believe in you.' }
    ],
    nodes: [
      { id: 't01', type: 'npc', name: 'Tower Gate', x: 50, y: 95, scene: img('scene_npc.webp'),
        lines: [
          { who: 'Pip', text: 'Meadow, caves, library, workshop, peaks, marsh, observatory — you carry them all now.' },
          { who: 'Pip', text: 'Climb. I\'ll meet you at the top.' }
        ] },
      { id: 't02', type: 'match', name: 'Floor of Pairs', x: 28, y: 89, scene: img('scene_tower.webp'),
        story: 'The first floor hums with word pairs.' },
      { id: 't03', type: 'spell', name: 'Floor of Letters', x: 72, y: 86, scene: img('scene_crystal.webp'),
        story: 'Letters float loose on this floor. Forge them.' },
      { id: 't04', type: 'synant', name: 'Floor of Twins', x: 54, y: 78, scene: img('scene_tower.webp'),
        story: 'Twin doors on every wall. Same or opposite?' },
      { id: 't05', type: 'sentence', name: 'Floor of Sentences', x: 82, y: 69, scene: img('scene_sentence.webp'),
        story: 'Sentences in pieces. Rebuild them.' },
      { id: 't06', type: 'sort', name: 'Floor of Parts', x: 66, y: 60, scene: img('scene_tower.webp'),
        story: 'Cog\'s baskets stand ready. Sort the words.' },
      { id: 't07', type: 'odd', name: 'Floor of Oddities', x: 36, y: 56, scene: img('scene_tower.webp'),
        story: 'On this floor one word never fits.' },
      { id: 't08', type: 'speed', name: 'Floor of Lightning', x: 22, y: 47, scene: img('scene_speed.webp'),
        story: 'Gale\'s lightning crackles through the floor. Fast!' },
      { id: 't09', type: 'ghost', name: 'Floor of Ghosts', x: 48, y: 42, scene: img('scene_ghost.webp'),
        story: 'Every word you ever missed drifts here. Catch them for good.' },
      { id: 't10', type: 'evidence', name: 'Floor of Proof', x: 74, y: 36, scene: img('scene_evidence.webp'),
        story: 'Whisper\'s lantern lights the sentence that proves it.' },
      { id: 't11', type: 'deep', name: 'Floor of Stars', x: 58, y: 29, scene: img('scene_deep.webp'),
        story: 'Professor Hoot\'s longest story, written on the ceiling.' },
      { id: 't12', type: 'treasure', name: 'Keeper\'s Vault', x: 30, y: 24, scene: img('scene_chest.webp'),
        story: 'The Lexicon Keeper\'s own vault.' },
      { id: 't13', type: 'sound', name: 'Floor of Echoes', x: 20, y: 15, scene: img('scene_echo.webp'),
        story: 'Digby\'s crystals hum one last word.' },
      { id: 't14', type: 'npc', name: 'Pip at the Top', x: 44, y: 10, scene: img('scene_npc.webp'),
        lines: [
          { who: 'Pip', text: 'This is it. Ink Blot has the last pages of the Lexicon.' },
          { who: 'Pip', text: 'It has no power over words you truly know. And you know so many now. Go!' }
        ] },
      { id: 't15', type: 'boss', name: 'Ink Blot', x: 62, y: 5, steps: 2, scene: img('scene_boss_tower.webp'),
        story: 'Ink Blot towers over the top floor, pages swirling in its black tendrils. "You cannot keep them all!"' }
    ],
    hidden: [
      { id: 'th1', type: 'treasure', name: 'Secret Study', from: 't04', x: 14, y: 72, scene: img('scene_chest.webp'),
        story: 'A hidden study behind a bookcase.' },
      { id: 'th2', type: 'sequence', name: 'Spiral Archive', from: 't09', x: 88, y: 50, scene: img('scene_sequence.webp'),
        story: 'Pages spiral up the archive. Set them in order.' },
      { id: 'th3', type: 'find', name: 'Keeper\'s Window', from: 't12', x: 10, y: 20, scene: img('scene_find.webp'),
        story: 'A word written in frost on the Keeper\'s window.' }
    ]
  }
];

// ------------------------------------------------------------ seasons (JSON-only expansion)
// Drop a region file into src/explore/seasons/*.json (files starting with "_" are templates and skipped).
// Same shape as the regions above, except image fields are bare file names inside /img/magic/explore/.

const IMAGE_KEYS = ['map', 'scene', 'img'];
function resolveImages(obj) {
  if (Array.isArray(obj)) { obj.forEach(resolveImages); return obj; }
  if (!obj || typeof obj !== 'object') return obj;
  Object.keys(obj).forEach(function (k) {
    const v = obj[k];
    if (IMAGE_KEYS.indexOf(k) >= 0 && typeof v === 'string' && v && v.indexOf('/') < 0) obj[k] = img(v);
    else if (v && typeof v === 'object') resolveImages(v);
  });
  return obj;
}

function validateRegion(r, knownIds) {
  const bad = [];
  const need = ['id', 'name', 'icon', 'blurb', 'map', 'theme', 'npc', 'boss', 'nodes'];
  need.forEach(function (k) { if (r[k] == null) bad.push('missing ' + k); });
  if (r.id && knownIds[r.id]) bad.push('duplicate region id ' + r.id);
  if (r.unlock && r.unlock.region && !knownIds[r.unlock.region]) bad.push('unlock.region ' + r.unlock.region + ' is not an earlier region');
  const nodes = Array.isArray(r.nodes) ? r.nodes : [];
  if (!nodes.some(function (n) { return n.type === 'boss'; })) bad.push('no boss node');
  nodes.concat(r.hidden || []).forEach(function (n) {
    if (!n.id) bad.push('node without id');
    else if (NODE_INDEX[n.id]) bad.push('duplicate node id ' + n.id);
    if (!TYPE_META[n.type]) bad.push('node ' + n.id + ' has unknown type ' + n.type);
    if (!(n.x >= 0 && n.x <= 100 && n.y >= 0 && n.y <= 100)) bad.push('node ' + n.id + ' needs x/y in 0..100');
    if (n.type === 'npc' && !(Array.isArray(n.lines) && n.lines.length)) bad.push('npc ' + n.id + ' needs lines');
  });
  (r.hidden || []).forEach(function (n) {
    if (!nodes.some(function (m) { return m.id === n.from; })) bad.push('hidden ' + n.id + ' from=' + n.from + ' is not a main node');
  });
  return bad;
}

function loadSeasons() {
  const fs = require('fs');
  const path = require('path');
  const dir = path.join(__dirname, 'seasons');
  if (!fs.existsSync(dir)) return;
  const known = {};
  REGIONS.forEach(function (r) { known[r.id] = true; });
  fs.readdirSync(dir).filter(function (f) { return /\.json$/i.test(f) && f[0] !== '_'; }).sort().forEach(function (f) {
    let data;
    try { data = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) {
      console.error('[trail] season file ' + f + ' is not valid JSON: ' + e.message); return;
    }
    (Array.isArray(data) ? data : [data]).forEach(function (r) {
      resolveImages(r);
      const bad = validateRegion(r, known);
      if (bad.length) { console.error('[trail] season region ' + (r.id || f) + ' skipped: ' + bad.join('; ')); return; }
      r.order = REGIONS.length;
      REGIONS.push(r);
      known[r.id] = true;
      console.log('[trail] season region loaded: ' + r.id + ' (' + r.nodes.length + ' nodes) from ' + f);
    });
  });
}

// ------------------------------------------------------------ worlds (chapter entrances)
// Each region is entered from one of the shared maps; the map shows its chapter's regions as pins.
const WORLDS = {
  hadoji: { id: 'hadoji', chapter: 1, name: 'Haedoji Park', title: 'Sunrise Chapter', icon: '🌅', blurb: 'Where the first pages fell. Meadow, caves and the sunken library.' },
  central: { id: 'central', chapter: 2, name: 'Central Park', title: 'Lake Chapter', icon: '🌊', blurb: 'Gears, storms and mist. The weekend festival sets up here too.' },
  mrpark: { id: 'mrpark', chapter: 3, name: 'Mr. Park\'s Class', title: 'Tower Chapter', icon: '🍎', blurb: 'Stars on the ceiling and the Lexicon Tower itself.' }
};
const REGION_WORLD = { meadow: 'hadoji', caves: 'hadoji', library: 'hadoji', workshop: 'central', peaks: 'central', marsh: 'central', observatory: 'mrpark', tower: 'mrpark' };
const FESTIVAL_WORLD = 'central';
// Pin spots on each shared map: percent of the 9:16 park art (lawn / bridge / classroom floor),
// kept clear of the plaza portals (≈46% on the sides) and the Word Trail button at the bottom.
const WORLD_PINS = {
  hadoji: [[20, 63], [50, 57], [80, 63]],
  central: [[18, 61], [50, 50], [82, 61]],
  mrpark: [[24, 48], [70, 43]]
};

const NODE_INDEX = {};
loadSeasons();
REGIONS.forEach(function (r) {
  r.world = WORLDS[r.world] ? r.world : (REGION_WORLD[r.id] || 'mrpark');
  r.hiddenFrom = {};
  r.nodes.forEach(function (n, i) {
    n.region = r.id;
    n.order = i;
    n.steps = n.steps || 1;
    n.hidden = false;
    n.icon = ICONS[n.type];
    NODE_INDEX[n.id] = n;
  });
  (r.hidden || []).forEach(function (n) {
    n.region = r.id;
    n.order = -1;
    n.steps = n.steps || 1;
    n.hidden = true;
    n.icon = ICONS[n.type];
    NODE_INDEX[n.id] = n;
    (r.hiddenFrom[n.from] = r.hiddenFrom[n.from] || []).push(n);
  });
});

// Weekend festival: a virtual region built per weekend (see festival.js).
const festival = require('./festival');
festival.setImg(img);

function regionOf(id) {
  const s = String(id || '');
  if (s.indexOf('festival') === 0) return festival.regionOf(s);
  return REGIONS.find(function (r) { return r.id === s; }) || null;
}

function nodeOf(id) {
  const s = String(id || '');
  return NODE_INDEX[s] || festival.nodeOf(s) || null;
}

function maxStarsOf(region) {
  return region.nodes.length * 3;
}

const BOSS_IDS = REGIONS.map(function (r) { return r.nodes.find(function (n) { return n.type === 'boss'; }).id; });
const FINAL_BOSS_ID = 't15';

/** Regions entered from a shared map, each with its pin position on that map. */
function regionsOfWorld(worldId) {
  const pins = WORLD_PINS[worldId] || [];
  return REGIONS.filter(function (r) { return r.world === worldId; }).map(function (r, i) {
    const p = pins[i] || [20 + i * 25, 40];
    return { region: r, x: p[0], y: p[1] };
  });
}

module.exports = { REGIONS, ICONS, TYPE_META, VILLAIN, BOSS_IDS, FINAL_BOSS_ID, WORLDS, FESTIVAL_WORLD, regionOf, nodeOf, maxStarsOf, regionsOfWorld, img, festival, validateRegion };
