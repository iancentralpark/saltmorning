/* Opening animation shown once when a student starts a test from the home screen. */
(function () {
  'use strict';
  var root = document.documentElement;
  var el = document.getElementById('satIntro');
  if (!el || !root.classList.contains('sat-intro-on')) return;

  var finished = false;
  function finish() {
    if (finished) return;
    finished = true;
    root.classList.remove('sat-intro-on');
    document.removeEventListener('keydown', onKey);
    var v = el.querySelector('video');
    if (v) { try { v.pause(); } catch (e) { /* ignore */ } }
  }
  function skip() {
    el.style.transition = 'opacity .25s ease';
    el.style.opacity = '0';
    setTimeout(finish, 260);
  }
  function onKey(e) { if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') skip(); }

  var v = el.querySelector('video');
  if (v) {
    var p = v.play();
    if (p && p.catch) p.catch(function () { /* poster stays visible */ });
  }
  var btn = el.querySelector('.si-skip');
  if (btn) btn.onclick = skip;
  el.addEventListener('click', skip);
  document.addEventListener('keydown', onKey);
  setTimeout(finish, 2950);

  window.SatIntro = { skip: skip };
})();
