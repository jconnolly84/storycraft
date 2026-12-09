/* StoryCraft player (https://jconnolly84.github.io/storycraft/). Plays a story made in StoryCraft.
   MIT licence. No libraries, nothing is sent anywhere. The story is in the page's
   <script id="storycraft-data" type="application/json"> tag. */
(function () {
  'use strict';
  var root = document.getElementById('storycraft');
  function fail(msg) {
    if (root) root.innerHTML = '<div class="sc-fail"><h1>This story could not start</h1><p>' + esc(msg) + '</p></div>';
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var data;
  try { data = JSON.parse(document.getElementById('storycraft-data').textContent); } catch (e) { fail('The story data is missing or damaged.'); return; }
  var S = data.story, URLS = data.urls || {}, TEST = !!data.test;
  if (!S || !S.passages || !S.passages.length) { fail('This story has no passages yet.'); return; }

  var byId = {}, itemById = {};
  S.passages.forEach(function (p) { byId[p.id] = p; });
  (S.items || []).forEach(function (i) { itemById[i.id] = i; });
  document.documentElement.className = 'sc-theme-' + (S.theme || 'paper');
  document.title = S.title || 'Story';

  var KEY = 'storycraft:' + S.id;
  var st; // { at, bag: {id: n}, got: {key: 1}, used: {choiceId: 1}, seen: {pid: 1}, steps }
  var sound = null, soundId = '';
  var notes = []; // messages for the next passage ("You used the key")

  function fresh() { return { at: data.startAt && byId[data.startAt] ? data.startAt : (byId[S.start] ? S.start : S.passages[0].id), bag: {}, got: {}, used: {}, seen: {}, steps: 0 }; }
  function save() {
    if (TEST || !S.remember) return;
    try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) { /* private mode or full: carry on */ }
  }
  function load() {
    if (TEST || !S.remember) return null;
    try {
      var v = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (v && byId[v.at] && v.bag && v.got && v.used) return v;
    } catch (e) {}
    return null;
  }

  // Text: blank lines make paragraphs, **bold** and *italic*.
  function format(t) {
    var parts = String(t || '').replace(/\r/g, '').split(/\n\s*\n/);
    return parts.filter(function (p) { return p.trim(); }).map(function (p) {
      var h = esc(p.trim())
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/\*(.+?)\*/g, '<em>$1</em>')
        .replace(/\n/g, '<br>');
      return '<p>' + h + '</p>';
    }).join('');
  }

  function itemPic(it, cls) {
    return it && it.pic && URLS[it.pic] ? '<img class="' + cls + '" src="' + esc(URLS[it.pic]) + '" alt="">' : '<span class="' + cls + ' sc-noimg" aria-hidden="true">' + esc((it && it.name || '?').charAt(0)) + '</span>';
  }

  function has(id) { return (st.bag[id] || 0) > 0; }

  function stopSound() { if (sound) { try { sound.pause(); } catch (e) {} sound = null; soundId = ''; } }

  function playSound(p) {
    if (!p.sound || !URLS[p.sound]) { stopSound(); return; }
    if (sound && soundId === p.sound && p.soundLoop && !sound.paused) return; // same music carries on
    stopSound();
    sound = new Audio(URLS[p.sound]);
    sound.loop = !!p.soundLoop;
    soundId = p.sound;
    var pr = sound.play();
    if (pr && pr.catch) pr.catch(function () { /* the browser wants a click first: the next choice will start it */ });
  }

  function enter(pid) {
    var p = byId[pid];
    if (!p) { notes.push('That choice does not go anywhere yet.'); p = byId[st.at]; }
    st.at = p.id;
    st.steps++;
    st.seen[p.id] = 1;
    var found = [];
    (p.gives || []).forEach(function (iid, n) {
      var k = p.id + ':' + n;
      if (st.got[k] || !itemById[iid]) return;
      st.got[k] = 1;
      st.bag[iid] = (st.bag[iid] || 0) + 1;
      found.push(itemById[iid]);
    });
    save();
    render(p, found);
  }

  function choose(p, c) {
    if (c.needs && !has(c.needs)) {
      var it = itemById[c.needs];
      showLocked(c.lockedText || ('You need ' + (it ? aName(it.name) : 'something') + ' first.'));
      return;
    }
    if (c.needs && c.uses) {
      st.bag[c.needs]--;
      if (st.bag[c.needs] <= 0) delete st.bag[c.needs];
      notes.push('You used ' + aName(itemById[c.needs].name) + '.');
    }
    if (c.once) st.used[c.id] = 1;
    enter(c.to);
  }

  function aName(n) {
    n = String(n || 'it');
    if (/^(the|some|my|your)\s/i.test(n)) return n;
    return 'the ' + n.replace(/^(a|an)\s/i, '');
  }

  var lockTimer = 0;
  function showLocked(msg) {
    var el = root.querySelector('.sc-locked-msg');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    el.classList.remove('sc-shake'); void el.offsetWidth; el.classList.add('sc-shake');
    clearTimeout(lockTimer);
    lockTimer = setTimeout(function () { el.hidden = true; }, 5000);
  }

  function mediaHtml(p) {
    var id = p.media, m = id && S.media && S.media[id], url = id && URLS[id];
    if (!m || !url) return '';
    if (m.kind === 'video') {
      return '<figure class="sc-media"><video src="' + esc(url) + '" controls playsinline preload="metadata"' + (p.videoAuto ? ' autoplay' : '') + (p.videoLoop ? ' loop' : '') + (p.alt ? ' aria-label="' + esc(p.alt) + '"' : '') + '></video></figure>';
    }
    return '<figure class="sc-media"><img src="' + esc(url) + '" alt="' + esc(p.alt || '') + '"></figure>';
  }

  function render(p, found) {
    var layout = p.media && S.media && S.media[p.media] ? (p.layout || 'top') : 'none';
    var choices = (p.choices || []).filter(function (c) {
      if (c.once && st.used[c.id]) return false;
      if (c.needs && c.hideLocked && !has(c.needs)) return false;
      return true;
    });
    var html = '';
    html += '<header class="sc-bar"><span class="sc-title">' + esc(S.title) + '</span><span class="sc-sp"></span>';
    if (TEST) html += '<span class="sc-test">Testing</span>';
    html += '<button type="button" class="sc-btn" data-act="restart">Start again</button></header>';
    html += '<main class="sc-page sc-layout-' + layout + '">' + mediaHtml(p) + '<article class="sc-text" tabindex="-1">';
    if (S.showTitles !== false) html += '<h1>' + esc(p.title) + '</h1>';
    if (notes.length) html += '<p class="sc-note">' + notes.map(esc).join(' ') + '</p>';
    notes = [];
    html += format(p.text);
    if (found.length) {
      html += '<div class="sc-found" role="status"><strong>You found:</strong>' + found.map(function (it) {
        return '<span class="sc-found-item">' + itemPic(it, 'sc-ipic') + '<span><b>' + esc(it.name) + '</b>' + (it.desc ? '<small>' + esc(it.desc) + '</small>' : '') + '</span></span>';
      }).join('') + '</div>';
    }
    if (choices.length) {
      html += '<nav class="sc-choices" aria-label="What do you do?">';
      choices.forEach(function (c, i) {
        var locked = c.needs && !has(c.needs);
        var it = c.needs && itemById[c.needs];
        html += '<button type="button" class="sc-choice' + (locked ? ' sc-is-locked' : '') + (c.needs && !locked ? ' sc-is-open' : '') + '" data-c="' + esc(c.id) + '">' +
          '<span class="sc-num">' + (i + 1) + '</span><span class="sc-label">' + esc(c.label || (byId[c.to] ? byId[c.to].title : 'Carry on')) + '</span>' +
          (locked ? '<span class="sc-lock" title="Needs ' + esc(it ? it.name : 'an item') + '">🔒 ' + esc(it ? it.name : '') + '</span>' : '') +
          (c.needs && !locked ? '<span class="sc-key" title="You have ' + esc(it.name) + '">' + itemPic(it, 'sc-kpic') + '</span>' : '') +
          '</button>';
      });
      html += '</nav><p class="sc-locked-msg" role="alert" hidden></p>';
    } else {
      html += '<div class="sc-end"><p>The End</p><button type="button" class="sc-btn sc-big" data-act="restart">Play again</button></div>';
    }
    html += '</article></main>';
    var keys = Object.keys(st.bag).filter(function (k) { return itemById[k] && st.bag[k] > 0; });
    html += '<footer class="sc-bag" aria-label="Backpack"><span class="sc-bag-label">🎒 Backpack</span>';
    if (!keys.length) html += '<span class="sc-empty">Nothing yet</span>';
    keys.forEach(function (k) {
      var it = itemById[k];
      html += '<button type="button" class="sc-item" data-item="' + esc(k) + '" title="' + esc(it.name + (it.desc ? ': ' + it.desc : '')) + '">' + itemPic(it, 'sc-ipic') + '<span>' + esc(it.name) + (st.bag[k] > 1 ? ' ×' + st.bag[k] : '') + '</span></button>';
    });
    html += '</footer>';
    root.innerHTML = html;
    if (layout === 'full') {
      var url = URLS[p.media];
      if (S.media[p.media].kind === 'image') root.querySelector('.sc-page').style.backgroundImage = 'url("' + url.replace(/"/g, '%22') + '")';
    }
    playSound(p);
    var art = root.querySelector('.sc-text');
    if (art && st.steps > 1) art.focus({ preventScroll: true });
    window.scrollTo(0, 0);
    var pg = root.querySelector('.sc-page'); if (pg) pg.scrollTop = 0;
    root.querySelectorAll('.sc-choice').forEach(function (b) {
      b.addEventListener('click', function () {
        var c = (p.choices || []).filter(function (x) { return x.id === b.getAttribute('data-c'); })[0];
        if (c) choose(p, c);
      });
    });
    root.querySelectorAll('[data-act="restart"]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (st.steps > 1 && b.closest('.sc-bar') && !confirm('Start the story again from the beginning?')) return;
        restart();
      });
    });
    root.querySelectorAll('.sc-item').forEach(function (b) {
      b.addEventListener('click', function () {
        var it = itemById[b.getAttribute('data-item')];
        showItem(it);
      });
    });
    if (found.length) {
      root.querySelectorAll('.sc-item').forEach(function (b) {
        if (found.some(function (f) { return f.id === b.getAttribute('data-item'); })) b.classList.add('sc-new');
      });
    }
  }

  function showItem(it) {
    var d = document.createElement('div');
    d.className = 'sc-pop';
    d.innerHTML = '<div class="sc-pop-box" role="dialog" aria-label="' + esc(it.name) + '">' + itemPic(it, 'sc-bigpic') + '<h2>' + esc(it.name) + '</h2>' + (it.desc ? '<p>' + esc(it.desc) + '</p>' : '') + '<button type="button" class="sc-btn">Close</button></div>';
    d.addEventListener('click', function (e) { if (e.target === d || e.target.tagName === 'BUTTON') d.remove(); });
    root.appendChild(d);
    d.querySelector('button').focus();
  }

  function restart() {
    stopSound();
    notes = [];
    st = fresh();
    enter(st.at);
  }

  document.addEventListener('keydown', function (e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') { var pop = root.querySelector('.sc-pop'); if (pop) pop.remove(); return; }
    if (/^[1-9]$/.test(e.key) && !root.querySelector('.sc-pop')) {
      var b = root.querySelectorAll('.sc-choice')[+e.key - 1];
      if (b) { e.preventDefault(); b.click(); }
    }
  });

  try {
    var saved = load();
    st = fresh();
    if (saved && saved.at !== st.at && saved.steps > 1) {
      root.innerHTML = '<div class="sc-resume"><h1>' + esc(S.title) + '</h1>' + (S.author ? '<p class="sc-by">by ' + esc(S.author) + '</p>' : '') +
        '<p>You have played this story before.</p><button type="button" class="sc-btn sc-big" data-r="go">Carry on where I was</button> <button type="button" class="sc-btn" data-r="new">Start again</button></div>';
      root.querySelector('[data-r="go"]').onclick = function () { st = saved; st.steps = Math.max(2, st.steps); render(byId[st.at], []); };
      root.querySelector('[data-r="new"]').onclick = function () { restart(); };
    } else {
      enter(st.at);
    }
  } catch (e) {
    fail('Something went wrong: ' + (e && e.message || e));
  }
  window.addEventListener('error', function () { /* keep the story on screen; one bad picture should not stop it */ });
})();
