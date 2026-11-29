/* Opening screen shown whenever the SAT test or review page is opened. */
(function () {
  'use strict';
  var root = document.documentElement;
  var el = document.getElementById('satIntro');
  if (!el || !root.classList.contains('sat-intro-on')) return;

  var finished = false;
  var timer = null;
  function finish() {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    root.classList.remove('sat-intro-on');
    document.removeEventListener('keydown', onKey);
  }
  function skip() {
    el.style.transition = 'opacity .25s ease';
    el.style.opacity = '0';
    setTimeout(finish, 260);
  }
  function onKey(e) { if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') skip(); }

  var started = false;
  function go() {
    if (started || finished) return;
    started = true;
    el.classList.add('go');
    timer = setTimeout(finish, 2700);
  }

  var btn = el.querySelector('.si-skip');
  if (btn) btn.onclick = skip;
  el.addEventListener('click', skip);
  document.addEventListener('keydown', onKey);

  var img = el.querySelector('.si-badge');
  var guard = setTimeout(go, 1500);
  var ready = img && img.decode ? img.decode() : Promise.resolve();
  ready.then(function () { clearTimeout(guard); go(); }, function () { clearTimeout(guard); go(); });

  window.SatIntro = { skip: skip };
})();
