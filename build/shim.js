// Stand-in for the claude.ai dashboard runtime, so the same page code runs as a plain website.
// The data is built into the page; calcs run once, drawings run once and again when the window is resized.
(function () {
  var el = document.getElementById('tracker-data');
  var DATA = JSON.parse(el.textContent);
  var calcs = {}, draws = {}, cache = {}, onData = [], started = false;
  function data(id) {
    if (Object.prototype.hasOwnProperty.call(cache, id)) return cache[id];
    if (Object.prototype.hasOwnProperty.call(DATA, id)) return (cache[id] = { status: 'ok', data: DATA[id] });
    var c = calcs[id];
    if (!c) return { status: 'loading', data: null };
    cache[id] = { status: 'loading', data: null };
    try {
      var ins = (c.inputs || []).map(function (i) { return data(i).data; });
      cache[id] = { status: 'ok', data: c.fn.apply(null, ins) };
    } catch (e) {
      console.error('calc ' + id, e);
      cache[id] = { status: 'error', data: null, error: String(e) };
    }
    return cache[id];
  }
  function render(name) {
    var fn = draws[name]; if (!fn) return;
    document.querySelectorAll('[data-draw="' + name + '"]').forEach(function (box) {
      try { fn(box); } catch (e) { console.error('drawing ' + name, e); }
    });
  }
  function renderAll() {
    var seen = {};
    document.querySelectorAll('[data-draw]').forEach(function (box) {
      var n = box.getAttribute('data-draw'); if (seen[n]) return; seen[n] = 1; render(n);
    });
    onData.forEach(function (cb) { try { cb(); } catch (e) { console.error(e); } });
  }
  window.dash = {
    calc: function (id, opts) { calcs[id] = opts; },
    draw: function (name, fn) { if (typeof fn === 'function') { draws[name] = fn; if (started) render(name); } else if (started) render(name); },
    data: data,
    onData: function (cb) { onData.push(cb); },
  };
  function start() { started = true; renderAll(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', function () { setTimeout(start, 0); });
  else setTimeout(start, 0);
  var t = null;
  window.addEventListener('resize', function () { clearTimeout(t); t = setTimeout(renderAll, 200); });
})();
