// Runs first, in old-style JavaScript, so it works even where the game itself cannot.
// It fills two small gaps in older browsers and, if the game still fails to start,
// says so on the screen instead of leaving it blank.
(function () {
  if (!Element.prototype.replaceChildren) {
    Element.prototype.replaceChildren = function () {
      while (this.firstChild) this.removeChild(this.firstChild);
      for (var i = 0; i < arguments.length; i++) {
        var n = arguments[i];
        if (n == null) continue;
        this.appendChild(typeof n === 'string' ? document.createTextNode(n) : n);
      }
    };
  }
  if (!window.structuredClone) {
    window.structuredClone = function (v) { return JSON.parse(JSON.stringify(v)); };
  }

  var shown = false;
  function show(why) {
    if (shown || !document.body) return;
    shown = true;
    var box = document.createElement('div');
    var s = box.style;
    s.position = 'fixed'; s.left = '0'; s.top = '0'; s.right = '0'; s.bottom = '0'; s.zIndex = '99999';
    s.background = '#0d0b2e'; s.color = '#fff6dd'; s.padding = '8%'; s.overflow = 'auto';
    s.fontFamily = 'Arial, sans-serif'; s.fontSize = '28px'; s.lineHeight = '1.4';
    function line(text, size, color) {
      var p = document.createElement('p');
      p.appendChild(document.createTextNode(text));
      p.style.margin = '0 0 24px';
      if (size) p.style.fontSize = size;
      if (color) p.style.color = color;
      box.appendChild(p);
    }
    line('This browser cannot run the game.', '44px', '#f6c453');
    line('Open the link in Chrome or Edge on a laptop or phone, and connect that to the projector with an HDMI cable or screen sharing.');
    line(why, '18px', '#b8b3e6');
    line(navigator.userAgent, '18px', '#b8b3e6');
    document.body.appendChild(box);
  }
  window.addEventListener('error', function (e) {
    var from = e && e.filename ? String(e.filename).split('/').pop() : '';
    if (from === 'app.js' || from === 'config.js' || from === 'questions.js') {
      show('Problem: ' + (e.message || 'script error') + ' (' + from + ':' + (e.lineno || 0) + ')');
    }
  });
  window.addEventListener('load', function () {
    setTimeout(function () {
      var stage = document.getElementById('stage');
      if (stage && !stage.firstChild) show('Problem: the game did not start.');
    }, 4000);
  });
})();
