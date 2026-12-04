/**
 * Magic Academy student endpoints, mounted at /api/student/game (Mr.Park login only).
 * Handlers read req.studentSession = { studentId, classId }.
 */
const express = require('express');
const game = require('./gameService');
const battle = require('./gameBattleService');
const quests = require('./gameQuestService');
const seasons = require('./gameSeasonService');
const pets = require('./gamePetService');
const rateLimit = require('./gameRateLimit');
const social = require('./gameSocialService');

function realtime() {
  return require('./gameRealtime');
}

function createGameRouter(opts) {
  const auth = opts.auth;
  const router = express.Router();

  router.get('/status', auth, async function (req, res) {
    try {
      res.json({ enabled: await game.isGameEnabled(req.studentSession.classId) });
    } catch (e) {
      console.error('GET /game/status', e);
      res.json({ enabled: false });
    }
  });

  function handle(label, fn, live) {
    return async function (req, res) {
      if (!rateLimit.allow(req.studentSession.studentId, req.method === 'GET' ? 'read' : 'write')) {
        return res.status(429).json({ error: 'Whoa, slow down a little! ✨', code: 'RATE_LIMIT' });
      }
      try {
        await game.assertGameEnabled(req.studentSession.classId);
        res.json(await fn(req, req.studentSession));
        if (live) realtime().touch(req.studentSession.studentId);
      } catch (e) {
        if (!e.code) require('./gameErrorLog').record(label, e);
        res.status(e.status || (e.code ? 400 : 500)).json({ error: e.message || 'Server error', code: e.code || null });
      }
    };
  }

  router.get('/me', auth, handle('GET /game/me', function (req, s) {
    return game.getProfileView(s.studentId, s.classId);
  }));
  router.get('/shop', auth, handle('GET /game/shop', function (req, s) {
    return game.getShop(s.studentId);
  }));
  router.post('/shop/buy', auth, handle('POST /game/shop/buy', function (req, s) {
    return game.buyItem(s.studentId, s.classId, String((req.body && req.body.itemId) || ''));
  }, true));
  router.post('/shop/sell', auth, handle('POST /game/shop/sell', function (req, s) {
    return game.sellItem(s.studentId, s.classId, req.body && req.body.inventoryId);
  }, true));
  router.post('/room/save', auth, handle('POST /game/room/save', function (req, s) {
    return game.saveRoom(s.studentId, req.body && req.body.placements);
  }, true));
  router.post('/room/light', auth, handle('POST /game/room/light', function (req, s) {
    return game.setLight(s.studentId, req.body && req.body.inventoryId, !!(req.body && req.body.on));
  }, true));
  router.post('/equip', auth, handle('POST /game/equip', function (req, s) {
    return game.equip(s.studentId, String((req.body && req.body.inventoryId) || ''));
  }, true));
  router.post('/character', auth, handle('POST /game/character', function (req, s) {
    return game.chooseCharacter(s.studentId, req.body && req.body.characterId, s.classId);
  }, true));
  router.get('/room/:studentId', auth, handle('GET /game/room', function (req, s) {
    return game.getRoom(s.studentId, s.classId, req.params.studentId);
  }));
  router.post('/room/:studentId/like', auth, handle('POST /game/room/like', function (req, s) {
    return social.likeRoom(s.studentId, s.classId, req.params.studentId);
  }));
  router.get('/guestbook-new', auth, handle('GET /game/guestbook-new', function (req, s) {
    return social.guestbookNew(s.studentId, req.query.since);
  }));
  router.get('/guestbook/:studentId', auth, handle('GET /game/guestbook', function (req, s) {
    return social.getGuestbook(s.studentId, s.classId, req.params.studentId);
  }));
  router.post('/guestbook/:studentId', auth, handle('POST /game/guestbook', function (req, s) {
    return social.signGuestbook(s.studentId, s.classId, req.params.studentId, req.body && req.body.sticker, req.body && req.body.note);
  }));
  router.get('/plaza', auth, handle('GET /game/plaza', function () {
    return game.getPlaza();
  }));
  router.get('/world/:placeId', auth, handle('GET /game/world', function (req) {
    return game.getWorld(req.params.placeId);
  }));
  router.get('/friends', auth, handle('GET /game/friends', function (req, s) {
    return social.listFriends(s.studentId);
  }));
  router.get('/friends/with/:studentId', auth, handle('GET /game/friends/with', async function (req, s) {
    const other = await game.studentRow(req.params.studentId);
    return {
      status: await social.friendStatus(s.studentId, req.params.studentId),
      classmate: !!(other && String(other.class_id) === String(s.classId))
    };
  }));
  router.post('/friends', auth, handle('POST /game/friends', function (req, s) {
    return social.requestFriend(s.studentId, s.classId, req.body && req.body.studentId);
  }));
  router.post('/friends/:studentId/reply', auth, handle('POST /game/friends/reply', function (req, s) {
    return social.replyFriend(s.studentId, req.params.studentId, !!(req.body && req.body.accept));
  }));
  router.get('/classmates', auth, handle('GET /game/classmates', function (req, s) {
    return game.listClassmates(s.studentId, s.classId);
  }));
  router.get('/visit/random', auth, handle('GET /game/visit/random', function (req, s) {
    return game.pickRandomVisit(s.studentId);
  }));
  router.get('/pets', auth, handle('GET /game/pets', function (req, s) {
    return pets.getPets(s.studentId);
  }));
  router.post('/pets/:petId/hatch', auth, handle('POST /game/pets/hatch', function (req, s) {
    return pets.hatch(s.studentId, req.params.petId);
  }, true));
  router.post('/pets/:petId/nest', auth, handle('POST /game/pets/nest', function (req, s) {
    const nest = req.body && Object.prototype.hasOwnProperty.call(req.body, 'nestInvId') ? req.body.nestInvId : 'auto';
    return pets.setNest(s.studentId, req.params.petId, nest);
  }, true));
  router.post('/pets/:petId/feed', auth, handle('POST /game/pets/feed', function (req, s) {
    return pets.feed(s.studentId, s.classId, req.params.petId, req.body && req.body.foodId);
  }, true));
  router.post('/pets/:petId/active', auth, handle('POST /game/pets/active', function (req, s) {
    return pets.setActive(s.studentId, req.params.petId);
  }, true));
  router.post('/pets/:petId/duel', auth, handle('POST /game/pets/duel', function (req, s) {
    return pets.setDuelPet(s.studentId, req.params.petId);
  }, true));
  router.post('/pets/:petId/name', auth, handle('POST /game/pets/name', function (req, s) {
    return pets.rename(s.studentId, req.params.petId, req.body && req.body.name);
  }, true));
  router.post('/battle/start', auth, handle('POST /game/battle/start', function (req, s) {
    return battle.startBattle(s.studentId, s.classId);
  }));
  router.get('/battle/active', auth, handle('GET /game/battle/active', function (req, s) {
    return battle.getBattle(s.studentId, null);
  }));
  router.post('/battle/:battleId/question', auth, handle('POST /game/battle/question', function (req, s) {
    return battle.askQuestion(s.studentId, req.params.battleId);
  }));
  router.post('/battle/:battleId/cast', auth, handle('POST /game/battle/cast', function (req, s) {
    return battle.castSpell(s.studentId, req.params.battleId, String((req.body && req.body.skill) || 'basic'));
  }));
  router.post('/battle/practice', auth, handle('POST /game/battle/practice', function (req, s) {
    return battle.startPractice(s.studentId, s.classId);
  }));
  router.post('/battle/:battleId/answer', auth, handle('POST /game/battle/answer', function (req, s) {
    const choice = req.body && req.body.choice;
    return battle.answerQuestion(s.studentId, req.params.battleId, choice == null ? null : String(choice));
  }));
  router.get('/duel/history', auth, handle('GET /game/duel/history', function (req, s) {
    return game.duelHistory(s.studentId);
  }));
  router.get('/duel/:matchId', auth, handle('GET /game/duel/:id', function (req, s) {
    return game.getMatch(s.studentId, req.params.matchId);
  }));
  router.get('/quests', auth, handle('GET /game/quests', function (req, s) {
    return quests.getQuests(s.studentId);
  }));
  router.post('/quests/claim', auth, handle('POST /game/quests/claim', function (req, s) {
    return quests.claimQuest(s.studentId, String((req.body && req.body.questId) || ''));
  }));
  router.get('/words', auth, handle('GET /game/words', function (req, s) {
    return require('./gameWordDex').getCollection(s.studentId);
  }));
  router.post('/words/claim', auth, handle('POST /game/words/claim', function (req, s) {
    return require('./gameWordDex').claimMilestone(s.studentId, String((req.body && req.body.milestoneId) || ''));
  }));
  router.get('/crossword', auth, handle('GET /game/crossword', function (req, s) {
    return require('./gameCrosswordService').status(s.studentId);
  }));
  router.post('/crossword/start', auth, handle('POST /game/crossword/start', function (req, s) {
    return require('./gameCrosswordService').start(s.studentId, s.classId, req.body || {});
  }));
  router.post('/crossword/answer', auth, handle('POST /game/crossword/answer', function (req, s) {
    return require('./gameCrosswordService').answer(s.studentId, s.classId, req.body || {});
  }));
  router.post('/crossword/abandon', auth, handle('POST /game/crossword/abandon', function (req, s) {
    return require('./gameCrosswordService').abandon(s.studentId);
  }));
  router.post('/tutorial/step', auth, handle('POST /game/tutorial/step', function (req, s) {
    return quests.setTutorialStep(s.studentId, req.body && req.body.step);
  }));
  router.get('/season', auth, handle('GET /game/season', function (req, s) {
    return seasons.getSeason(s.studentId);
  }));
  router.post('/season/claim', auth, handle('POST /game/season/claim', function (req, s) {
    return seasons.claimSeason(s.studentId, String((req.body && req.body.rewardId) || ''));
  }));
  router.get('/album', auth, handle('GET /game/album', function (req, s) {
    return seasons.getAlbum(s.studentId);
  }));
  router.post('/album/claim', auth, handle('POST /game/album/claim', function (req, s) {
    return seasons.claimAlbum(s.studentId, String((req.body && req.body.milestoneId) || ''));
  }));
  router.get('/ranking', auth, handle('GET /game/ranking', function (req, s) {
    return game.ranking(s.studentId, s.classId, String(req.query.scope || 'class'), String(req.query.by || 'trophies'));
  }));
  router.get('/duels/friendly', auth, handle('GET /game/duels/friendly', function (req, s) {
    return require('./gameFriendDuel').history(s.studentId, req.query.vs ? String(req.query.vs) : null);
  }));
  router.get('/titles', auth, handle('GET /game/titles', function (req, s) {
    return require('./gameTitleService').getTitles(s.studentId);
  }));
  router.post('/title', auth, handle('POST /game/title', function (req, s) {
    return require('./gameTitleService').setTitle(s.studentId, req.body && req.body.titleId);
  }, true));

  router.get('/explore', auth, handle('GET /game/explore', function (req, s) {
    return require('./gameExploreService').getOverview(s.studentId, s.classId);
  }));
  router.get('/explore/book', auth, handle('GET /game/explore/book', function (req, s) {
    return require('./gameExploreService').getBook(s.studentId);
  }));
  router.get('/explore/world/:worldId', auth, handle('GET /game/explore/world', function (req, s) {
    return require('./gameExploreService').getWorld(s.studentId, s.classId, req.params.worldId);
  }));
  router.post('/explore/world/:worldId/spot', auth, handle('POST /game/explore/spot', function (req, s) {
    return require('./gameExploreService').claimSpot(s.studentId, s.classId, req.params.worldId);
  }));
  router.get('/explore/region/:regionId', auth, handle('GET /game/explore/region', function (req, s) {
    return require('./gameExploreService').getRegion(s.studentId, s.classId, req.params.regionId);
  }));
  router.post('/explore/region/:regionId/intro', auth, handle('POST /game/explore/intro', function (req, s) {
    return require('./gameExploreService').markIntro(s.studentId, req.params.regionId);
  }));
  router.post('/explore/start', auth, handle('POST /game/explore/start', function (req, s) {
    return require('./gameExploreService').startNode(s.studentId, s.classId, String((req.body && req.body.nodeId) || ''));
  }));
  router.post('/explore/:runId/answer', auth, handle('POST /game/explore/answer', function (req, s) {
    return require('./gameExploreService').answer(s.studentId, s.classId, req.params.runId, req.body || {});
  }));
  router.post('/explore/abandon', auth, handle('POST /game/explore/abandon', function (req, s) {
    return require('./gameExploreService').abandon(s.studentId);
  }));
  /** Pronunciation for the current spell / sound round — streamed so the answer word never appears in a URL. */
  router.get('/explore/:runId/audio', auth, async function (req, res) {
    try {
      const word = await require('./gameExploreService').audioWord(req.studentSession.studentId, req.params.runId);
      const result = await require('./vocabPronounceService').resolvePronunciation(word);
      res.set({ 'Content-Type': result.contentType || 'audio/mpeg', 'Cache-Control': 'no-store' });
      res.send(result.buf);
    } catch (e) {
      res.status(e.status || (e.code ? 400 : 500)).json({ error: e.message || 'Audio unavailable', code: e.code || null });
    }
  });

  return router;
}

/**
 * Teacher "master" endpoints, mounted at /api/game/master: play as the MASTER identity in any room of any class
 * (Magic Academy on or off) and read every student's game logs.
 */
function createMasterRouter(opts) {
  const master = require('./gameMasterService');
  const router = express.Router();
  router.use(opts.auth, function (req, res, next) {
    const persona = req.teacherSession && req.teacherSession.persona === 'brooks' ? 'brooks' : 'mrpark';
    req.studentSession = {
      studentId: game.masterIdForPersona(persona),
      classId: null,
      master: true,
      persona: persona
    };
    next();
  });

  function handle(label, fn, live) {
    return async function (req, res) {
      try {
        res.json(await fn(req, req.studentSession));
        if (live) realtime().touch(req.studentSession.studentId);
      } catch (e) {
        if (!e.code) require('./gameErrorLog').record(label, e);
        res.status(e.status || (e.code ? 400 : 500)).json({ error: e.message || 'Server error', code: e.code || null });
      }
    };
  }

  router.get('/status', function (req, res) { res.json({ enabled: true, master: true }); });
  router.get('/me', handle('GET /game/master/me', function (req, s) {
    return game.getProfileView(s.studentId, null);
  }));
  router.post('/character', handle('POST /game/master/character', function (req, s) {
    return game.chooseCharacter(s.studentId, req.body && req.body.characterId);
  }, true));
  router.post('/equip', handle('POST /game/master/equip', function (req, s) {
    return game.equip(s.studentId, String((req.body && req.body.inventoryId) || ''));
  }, true));
  router.post('/room/save', handle('POST /game/master/room/save', function (req, s) {
    return game.saveRoom(s.studentId, req.body && req.body.placements);
  }, true));
  router.post('/room/light', handle('POST /game/master/room/light', function (req, s) {
    return game.setLight(s.studentId, req.body && req.body.inventoryId, !!(req.body && req.body.on));
  }, true));
  router.get('/shop', handle('GET /game/master/shop', function (req, s) {
    return game.getShop(s.studentId);
  }));
  router.post('/shop/buy', handle('POST /game/master/shop/buy', function (req, s) {
    return game.buyItem(s.studentId, null, String((req.body && req.body.itemId) || ''));
  }, true));
  router.post('/shop/sell', handle('POST /game/master/shop/sell', function (req, s) {
    return game.sellItem(s.studentId, null, req.body && req.body.inventoryId);
  }, true));
  router.get('/pets', handle('GET /game/master/pets', function (req, s) {
    return pets.getPets(s.studentId);
  }));
  router.post('/pets/:petId/hatch', handle('POST /game/master/pets/hatch', function (req, s) {
    return pets.hatch(s.studentId, req.params.petId);
  }, true));
  router.post('/pets/:petId/nest', handle('POST /game/master/pets/nest', function (req, s) {
    const nest = req.body && Object.prototype.hasOwnProperty.call(req.body, 'nestInvId') ? req.body.nestInvId : 'auto';
    return pets.setNest(s.studentId, req.params.petId, nest);
  }, true));
  router.post('/pets/:petId/feed', handle('POST /game/master/pets/feed', function (req, s) {
    return pets.feed(s.studentId, null, req.params.petId, req.body && req.body.foodId);
  }, true));
  router.post('/pets/:petId/active', handle('POST /game/master/pets/active', function (req, s) {
    return pets.setActive(s.studentId, req.params.petId);
  }, true));
  router.post('/pets/:petId/name', handle('POST /game/master/pets/name', function (req, s) {
    return pets.rename(s.studentId, req.params.petId, req.body && req.body.name);
  }, true));
  router.get('/room/:studentId', handle('GET /game/master/room', function (req, s) {
    return game.getRoom(s.studentId, null, req.params.studentId);
  }));
  router.get('/plaza', handle('GET /game/master/plaza', function () {
    return game.getPlaza();
  }));
  router.get('/world/:placeId', handle('GET /game/master/world', function (req) {
    return game.getWorld(req.params.placeId);
  }));
  router.get('/duels/friendly', handle('GET /game/master/duels/friendly', function (req, s) {
    return require('./gameFriendDuel').history(s.studentId, req.query.vs ? String(req.query.vs) : null);
  }));
  router.get('/guestbook-new', handle('GET /game/master/guestbook-new', function (req, s) {
    return social.guestbookNew(s.studentId, req.query.since);
  }));
  router.get('/guestbook/:studentId', handle('GET /game/master/guestbook', function (req, s) {
    return social.getGuestbook(s.studentId, null, req.params.studentId);
  }));
  router.post('/guestbook/:studentId', handle('POST /game/master/guestbook', function (req, s) {
    return social.signGuestbook(s.studentId, null, req.params.studentId, req.body && req.body.sticker, req.body && req.body.note);
  }));
  router.get('/directory', handle('GET /game/master/directory', function (req) {
    return master.directory(require('./teacherAuth').teacherAllowedClassIds(req.teacherSession));
  }));
  router.get('/logs', handle('GET /game/master/logs', function (req) {
    return master.logs(
      String(req.query.classId || 'all'),
      req.query.days,
      require('./teacherAuth').teacherAllowedClassIds(req.teacherSession)
    );
  }));
  router.get('/errors', handle('GET /game/master/errors', function () {
    return { errors: require('./gameErrorLog').list(100) };
  }));
  router.get('/logs/student/:studentId', handle('GET /game/master/logs/student', async function (req) {
    const allowed = require('./teacherAuth').teacherAllowedClassIds(req.teacherSession);
    if (allowed) {
      const stu = await game.studentRow(req.params.studentId);
      if (!stu || allowed.indexOf(String(stu.class_id)) < 0) {
        const e = new Error('That class is not on this page.');
        e.status = 403;
        throw e;
      }
    }
    return master.studentLog(req.params.studentId, req.query.days);
  }));
  router.get('/chat', handle('GET /game/master/chat', function (req) {
    return master.chatFeed(req.query.limit, req.query.blocked === '1');
  }));
  return router;
}

module.exports = { createGameRouter, createMasterRouter };
