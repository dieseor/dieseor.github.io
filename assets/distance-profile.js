/* Goodness-of-fit with distance profiles — an interactive figure for the
   Visualisations page.

   Simple null hypothesis on the circle, H0: mu = mu_0, with mu_0 = vMF(e1, 2).
   The sample comes from

     mu_beta = (1 - beta / 2) mu_0 + (beta / 2) mu_1,   mu_1 = vMF(-e1, 2),

   and n takes the values of the simulation study of the paper. For a centre
   omega, the figure compares the empirical distance profile F_{n,omega}(t) with
   the distance profile F_omega^{mu_0}(t). It marks the largest gap and draws the
   gaps at the observed distances t = d(omega, X_j).

   The tests are the KS and CvM tests of the paper and of the R package
   gofmetric. With t_ij = d(X_i, X_j), d the geodesic distance, and
   G_ij = sqrt(n) (F_{n,X_i}(t_ij) - F_{X_i}^{mu_0}(t_ij)):
     - KS is max_{i,j} |G_ij| and CvM is n^(-2) sum_{i,j} G_ij^2.
     - Multiplier bootstrap with Exp(1) multipliers and B = 999 replicates,
       p-value = (1 + #{T_n^* >= T_n}) / (B + 1).
   The multipliers are kept while beta moves, so the p-values change only
   because the data do. A larger n adds observations to the same sample.

   No dependencies. Nothing here touches the visit counter. */
(function () {
  var fig = document.querySelector('.demo-profile');
  if (!fig) return;
  var mount = fig.querySelector('.demo-canvas');
  var readout = fig.querySelector('.demo-readout');
  var pKS = fig.querySelector('[data-p="ks"]'), pCvM = fig.querySelector('[data-p="cvm"]');
  var slider = fig.querySelector('input[type="range"]');
  var sliderValue = fig.querySelector('output');
  if (!mount || !readout || !pKS || !pCvM || !slider || !sliderValue) return;

  var PI = Math.PI, TAU = 2 * PI;
  var NS = 'http://www.w3.org/2000/svg';
  var SIZES = [50, 100, 200, 400, 800], KAPPA = 2, B = 999, ALPHA = 0.05;
  var SEED = 1045, OMEGA0 = 135 * PI / 180;

  /* ---------------------------------------------------------- randomness */

  function generator(seed) { /* mulberry32 */
    return function () {
      seed = seed + 0x6D2B79F5 | 0;
      var t = Math.imul(seed ^ seed >>> 15, 1 | seed);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  /* vMF(e1, KAPPA) on the circle, as an angle (Best and Fisher, 1979) */
  function rvmf(unif) {
    var a = 1 + Math.sqrt(1 + 4 * KAPPA * KAPPA);
    var b = (a - Math.sqrt(2 * a)) / (2 * KAPPA);
    var r = (1 + b * b) / (2 * b);
    for (;;) {
      var z = Math.cos(PI * unif()), f = (1 + r * z) / (r + z), c = KAPPA * (r - f), u = unif();
      if (c * (2 - c) - u > 0 || Math.log(c / u) + 1 - c >= 0) {
        return (unif() < 0.5 ? -1 : 1) * Math.acos(Math.max(-1, Math.min(1, f)));
      }
    }
  }

  /* ---------------------------------------------------------------- maths */

  function wrap(a) { a %= TAU; return a < 0 ? a + TAU : a; }
  function dist(a, b) { var d = Math.abs(wrap(a) - wrap(b)); return d > PI ? TAU - d : d; }

  /* I_j(KAPPA) / I_0(KAPPA), the Fourier coefficients of the vMF density */
  var COEF = (function () {
    function besselI(j) {
      var term = 1, s;
      for (var k = 1; k <= j; k++) term *= KAPPA / 2 / k;
      s = term;
      for (k = 1; k < 40; k++) { term *= KAPPA * KAPPA / 4 / (k * (k + j)); s += term; }
      return s;
    }
    var out = [], i0 = besselI(0);
    for (var j = 1; j <= 20; j++) out.push(besselI(j) / i0);
    return out;
  })();

  /* vMF(e1, KAPPA) distribution function from 0, tabulated on a grid with its
     density and interpolated by cubic Hermite polynomials (error below 1e-12) */
  var GRID = 4096, H = TAU / GRID, CDF = new Float64Array(GRID + 1), PDF = new Float64Array(GRID + 1);
  for (var g = 0; g <= GRID; g++) {
    CDF[g] = g / GRID; PDF[g] = 1 / TAU;
    for (var c = 1; c <= COEF.length; c++) {
      CDF[g] += COEF[c - 1] / (c * PI) * Math.sin(c * g * H);
      PDF[g] += COEF[c - 1] / PI * Math.cos(c * g * H);
    }
  }
  function cdf(a) { /* on the whole line: one more unit per turn */
    var turn = Math.floor(a / TAU), u = (a - turn * TAU) / H, k = Math.min(GRID - 1, Math.floor(u));
    u -= k;
    var v = 1 - u;
    return turn + v * v * ((1 + 2 * u) * CDF[k] + u * H * PDF[k]) +
      u * u * ((1 + 2 * v) * CDF[k + 1] - v * H * PDF[k + 1]);
  }

  /* Distance profile under H0: the probability of the ball of centre w and radius t */
  function nullProfile(w, t) { return cdf(w + t) - cdf(w - t); }

  /* Largest gap between both profiles at the centre w, over t = d(w, X_j) */
  function largestGap(x, w) {
    var d = x.map(function (a) { return dist(w, a); }).sort(function (a, b) { return a - b; });
    var best = { gap: -1 };
    for (var j = 0; j < d.length; j++) {
      if (j + 1 < d.length && d[j + 1] === d[j]) continue;
      var fn = (j + 1) / d.length, f0 = nullProfile(w, d[j]), g = Math.abs(fn - f0);
      if (g > best.gap) best = { gap: g, t: d[j], fn: fn, f0: f0 };
    }
    best.d = d;
    return best;
  }

  /* On the circle, a ball centred at an observation is a run of consecutive
     observations. With the sample sorted and P the partial sums of the centred
     multipliers, the bootstrap process at a ball is P_r - P_l, up to sqrt(n).
     So all that matters is balls[l * n + r], l < r: how many of the n^2 balls
     start after l and end at r, or the other way round (same value, as the
     multipliers add up to zero). */
  function prepare(x) {
    var n = x.length, ks = 0, cvm = 0, i, k;
    var perm = x.map(function (_, l) { return l; }).sort(function (a, b) { return x[a] - x[b]; });
    var y = new Float64Array(3 * n); /* the sorted sample, three turns */
    for (i = 0; i < 3 * n; i++) y[i] = x[perm[i % n]] + TAU * Math.floor(i / n);
    var balls = new Float64Array(n * n);
    for (i = 0; i < n; i++) {
      var left = n + i, right = n + i, t = 0, ties = 0;
      for (k = 0; k < n; k++) {
        var tl = y[n + i] - y[left - 1], tr = y[right + 1] - y[n + i], next = tl < tr ? tl : tr;
        ties++;
        if (k + 1 === n || next > t) { /* not tied with the next observation */
          var gap = Math.abs((k + 1) / n - nullProfile(y[i], t)), l = left % n, r = (l + k + 1) % n;
          if (gap > ks) ks = gap;
          cvm += ties * gap * gap;
          balls[l < r ? l * n + r : r * n + l] += ties;
          ties = 0;
        }
        if (tl < tr) left--; else right++;
        t = next;
      }
    }
    return { n: n, perm: perm, balls: balls, ks: Math.sqrt(n) * ks, cvm: cvm / n };
  }

  /* Partial sums of replicate b. zeta: B rows of multipliers over their row mean */
  function partialSums(s, zeta, b, P) {
    for (var j = 1; j < s.n; j++) P[j] = P[j - 1] + zeta[b * s.n + s.perm[j - 1]] - 1;
  }

  /* KS p-value. Only the replicates with T_n^* >= T_n are needed. For those, P_l
     and P_r are close to the extremes of P, which leaves very few balls to check. */
  function ksPValue(s, zeta) {
    var n = s.n, bound = Math.sqrt(n) * s.ks, count = 0, i, j;
    var P = new Float64Array(n), low = new Int32Array(n), high = new Int32Array(n);
    for (var b = 0; b < B; b++) {
      var min = 0, max = 0, nl = 0, nh = 0, found = false;
      partialSums(s, zeta, b, P);
      for (j = 1; j < n; j++) { if (P[j] < min) min = P[j]; else if (P[j] > max) max = P[j]; }
      if (max - min < bound) continue;
      for (j = 0; j < n; j++) {
        if (P[j] <= max - bound) low[nl++] = j;
        if (P[j] >= min + bound) high[nh++] = j;
      }
      for (i = 0; i < nl && !found; i++) {
        for (j = 0; j < nh && !found; j++) {
          var l = low[i], h = high[j];
          found = P[h] - P[l] >= bound && s.balls[l < h ? l * n + h : h * n + l] > 0;
        }
      }
      if (found) count++;
    }
    return (1 + count) / (B + 1);
  }

  /* CvM p-value, handed to done(). It takes O(n^2) operations per replicate, so
     for large n it runs in slices of 12 ms. Returns a function that cancels it. */
  function cvmPValue(s, zeta, done) {
    var n = s.n, bound = s.cvm * n * n * n, P = new Float64Array(n), b = 0, count = 0, timer = 0;
    function slice() {
      var end = Date.now() + 12;
      for (; b < B; b++) {
        if (n > 200 && b % 8 === 0 && Date.now() > end) { timer = setTimeout(slice, 0); return; }
        partialSums(s, zeta, b, P);
        var sum = 0;
        for (var l = 0; l < n; l++) {
          for (var r = l + 1, row = l * n, p = P[l]; r < n; r++) {
            var g = P[r] - p;
            sum += s.balls[row + r] * g * g;
          }
        }
        if (sum >= bound) count++;
      }
      done((1 + count) / (B + 1));
    }
    slice();
    return function () { clearTimeout(timer); };
  }

  /* --------------------------------------------------------------- sample */

  var pressed = fig.querySelector('[data-n][aria-pressed="true"]');
  var n = pressed ? +pressed.getAttribute('data-n') : SIZES[0];
  var base, label, zeta, data;
  var omega = OMEGA0, beta = 0;

  function newSample(seed) {
    var unif = generator(seed);
    base = []; label = []; zeta = {};
    for (var i = 0; i < SIZES[SIZES.length - 1]; i++) { base.push(rvmf(unif)); label.push(unif()); }
    SIZES.forEach(function (size) { /* the multipliers for each n, drawn when needed */
      var rows, start = Math.floor(unif() * 4294967296);
      zeta[size] = function () {
        if (rows) return rows;
        var u = generator(start);
        rows = new Float64Array(B * size);
        for (var b = 0; b < B; b++) {
          var s = 0, j;
          for (j = 0; j < size; j++) s += rows[b * size + j] = -Math.log(1 - u());
          for (j = 0; j < size; j++) rows[b * size + j] /= s / size;
        }
        return rows;
      };
    });
  }

  /* As beta grows, observations move one by one from mu_0 to mu_1 */
  var cancel = null;
  function update() {
    data = base.slice(0, n).map(function (a, i) { return wrap(label[i] < beta / 2 ? a + PI : a); });
    sliderValue.textContent = beta.toFixed(2);
    if (cancel) cancel();
    var s = prepare(data), ks = ksPValue(s, zeta[n]());
    pKS.textContent = ks.toFixed(3);
    pCvM.textContent = readout.textContent = '…';
    cancel = cvmPValue(s, zeta[n](), function (cvm) {
      pCvM.textContent = cvm.toFixed(3);
      var one = ks <= ALPHA, two = cvm <= ALPHA;
      readout.textContent = (one && two ? 'Both tests reject' : one ? 'Only KS rejects' : two ? 'Only CvM rejects' :
        'Neither test rejects') + ' the model at the 5% level.';
    });
    glide();
  }

  /* ------------------------------------------------------------- drawing */

  /* the second, fourth... pieces of text are symbols, in italics */
  function el(name, attrs, parent) {
    var e = document.createElementNS(NS, name);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    for (var j = 3; j < arguments.length; j++) {
      var piece = j % 2 ? e : e.appendChild(document.createElementNS(NS, 'tspan'));
      if (piece !== e) piece.setAttribute('font-style', 'italic');
      piece.appendChild(document.createTextNode(arguments[j]));
    }
    if (parent) parent.appendChild(e);
    return e;
  }

  /* left panel: the circle */
  var CX = 140, CY = 140, R = 96, RING = 12, SEGMENTS = 180, STEP = TAU / SEGMENTS;
  function px(a, r) { return (CX + r * Math.cos(a)).toFixed(2); }
  function py(a, r) { return (CY - r * Math.sin(a)).toFixed(2); }
  function arc(a0, a1, r) {
    return 'M' + px(a0, r) + ' ' + py(a0, r) + ' A' + r + ' ' + r + ' 0 ' +
      (a1 - a0 > PI ? 1 : 0) + ' 0 ' + px(a1, r) + ' ' + py(a1, r);
  }

  var circle = el('svg', { viewBox: '0 0 280 280', role: 'group', class: 'dp-circle',
    'aria-label': 'A sample on the circle, the model and the centre of the distance profile' }, mount);
  var gRing = el('g', { class: 'dp-ring', 'aria-hidden': 'true' }, circle);
  for (var s = 0; s < SEGMENTS; s++) {
    var density = Math.exp(KAPPA * (Math.cos((s + 0.5) * STEP) - 1)); /* under H0, relative to its maximum */
    el('path', { d: arc(s * STEP - 0.004, (s + 1) * STEP + 0.004, R), 'stroke-width': RING }, gRing)
      .style.stroke = 'color-mix(in srgb, var(--green) ' + (100 * density).toFixed(1) + '%, var(--rule))';
  }
  var ball = el('path', { class: 'dp-ball', 'aria-hidden': 'true' }, circle);
  var gData = el('g', { 'aria-hidden': 'true' }, circle), dots = [];

  /* e1 and -e1, the mean directions of mu_0 and mu_1, inside the circle */
  [[0, '', 22], [PI, '−', 26]].forEach(function (e) {
    var t = el('text', { x: px(e[0], R - e[2]), y: CY + 5, class: 'dp-pole', 'aria-hidden': 'true' }, circle, e[1] + '\uD835\uDC86');
    el('tspan', { dy: 3, class: 'dp-sub' }, t, '1');
  });

  var handle = el('g', { class: 'dp-centre', tabindex: '0', role: 'slider',
    'aria-label': 'Centre of the distance profile', 'aria-valuemin': '0', 'aria-valuemax': '359' }, circle);
  el('circle', { r: 20, class: 'fm-hit' }, handle);
  el('circle', { r: 8, class: 'dp-centre-dot' }, handle);
  var omegaLabel = el('text', { class: 'dp-symbol', 'aria-hidden': 'true' }, circle, 'ω');
  var radiusLabel = el('text', { class: 'dp-symbol', 'aria-hidden': 'true' }, circle, 't');

  /* right panel: the distance profiles at omega */
  var X0 = 34, X1 = 284, Y0 = 230, Y1 = 40;
  function sx(t) { return X0 + (X1 - X0) * t / PI; }
  function sy(f) { return Y0 - (Y0 - Y1) * f; }

  var chart = el('svg', { viewBox: '0 0 300 280', class: 'dp-chart', 'aria-hidden': 'true' }, mount);
  [[0, '0'], [0.5, '0.5'], [1, '1']].forEach(function (y) {
    el('line', { x1: X0, x2: X1, y1: sy(y[0]), y2: sy(y[0]), class: y[0] ? 'dp-grid' : 'dp-axis' }, chart);
    el('text', { x: X0 - 7, y: sy(y[0]) + 4, class: 'dp-tick', 'text-anchor': 'end' }, chart, y[1]);
  });
  [[0, '0'], [PI / 2, 'π/2'], [PI, 'π']].forEach(function (x) {
    el('text', { x: sx(x[0]), y: Y0 + 17, class: 'dp-tick', 'text-anchor': 'middle' }, chart, x[1]);
  });
  el('text', { x: X0, y: 21, class: 'dp-title' }, chart, 'Distance profiles at ', 'ω');
  el('text', { x: (X0 + X1) / 2, y: Y0 + 36, class: 'dp-title', 'text-anchor': 'middle' }, chart, 'Distance ', 't', ' from ', 'ω');
  var drop = el('line', { y1: sy(0), class: 'dp-drop' }, chart);
  var gaps = el('path', { class: 'dp-gaps' }, chart);
  var gap = el('line', { class: 'dp-gap' }, chart);
  var modelCurve = el('path', { class: 'dp-model' }, chart);
  var dataCurve = el('path', { class: 'dp-data' }, chart);

  function draw(x, w) {
    var g = largestGap(x, w), k, path;

    while (dots.length < x.length) dots.push(el('circle', {}, gData));
    while (dots.length > x.length) gData.removeChild(dots.pop());
    var scale = Math.pow(50 / x.length, 0.3); /* smaller dots for larger samples */
    gData.setAttribute('stroke-width', (1.5 * scale).toFixed(2));
    x.forEach(function (a, i) {
      dots[i].setAttribute('r', (3.9 * scale).toFixed(2));
      dots[i].setAttribute('cx', px(a, R)); dots[i].setAttribute('cy', py(a, R));
      dots[i].setAttribute('class', dist(a, w) <= g.t + 1e-12 ? 'dp-dot is-in' : 'dp-dot');
    });
    var half = Math.min(g.t, PI - 0.001), r = R + 14;
    ball.setAttribute('d', 'M' + px(w - half, r - 5) + ' ' + py(w - half, r - 5) + ' L' + px(w - half, r) + ' ' + py(w - half, r) +
      ' ' + arc(w - half, w + half, r) + ' L' + px(w + half, r - 5) + ' ' + py(w + half, r - 5));
    handle.setAttribute('transform', 'translate(' + px(w, R) + ' ' + py(w, R) + ')');
    var deg = Math.round(wrap(w) * 180 / PI) % 360;
    handle.setAttribute('aria-valuenow', String(deg));
    handle.setAttribute('aria-valuetext', deg + ' degrees');
    omegaLabel.setAttribute('x', px(w, R + 28)); omegaLabel.setAttribute('y', (+py(w, R + 28) + 5).toFixed(2));
    var end = w - half + 0.05;
    radiusLabel.setAttribute('x', px(end, R + 28)); radiusLabel.setAttribute('y', (+py(end, R + 28) + 6).toFixed(2));
    radiusLabel.setAttribute('visibility', half < 0.25 ? 'hidden' : 'visible');

    path = '';
    for (k = 0; k <= 80; k++) {
      path += (k ? 'L' : 'M') + sx(PI * k / 80).toFixed(2) + ' ' + sy(nullProfile(w, PI * k / 80)).toFixed(2);
    }
    modelCurve.setAttribute('d', path);

    path = ''; /* the gaps at t = d(omega, X_j), whose squares CvM averages */
    g.d.forEach(function (t, j) {
      path += 'M' + sx(t).toFixed(2) + ' ' + sy((j + 1) / x.length).toFixed(2) + 'V' + sy(nullProfile(w, t)).toFixed(2);
    });
    gaps.setAttribute('d', path);

    path = 'M' + sx(0) + ' ' + sy(0);
    g.d.forEach(function (t, j) { path += 'H' + sx(t).toFixed(2) + 'V' + sy((j + 1) / x.length).toFixed(2); });
    dataCurve.setAttribute('d', path + 'H' + X1);

    gap.setAttribute('x1', sx(g.t)); gap.setAttribute('x2', sx(g.t));
    gap.setAttribute('y1', sy(g.fn)); gap.setAttribute('y2', sy(g.f0));
    drop.setAttribute('x1', sx(g.t)); drop.setAttribute('x2', sx(g.t));
    drop.setAttribute('y2', sy(Math.min(g.fn, g.f0)));
  }

  /* What is on screen glides to the current sample and centre */
  var shown = null, shownOmega = omega, frame = 0;
  var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  function towards(a, b) {
    var d = wrap(b - a); if (d > PI) d -= TAU;
    return Math.abs(d) < 0.004 ? b : a + 0.22 * d;
  }
  function glide() {
    if (!shown || still || shown.length !== data.length) { shown = data.slice(); shownOmega = omega; draw(shown, shownOmega); return; }
    if (!frame) frame = requestAnimationFrame(tick);
  }
  function tick() {
    frame = 0;
    shown = shown.map(function (a, i) { return towards(a, data[i]); });
    shownOmega = towards(shownOmega, omega);
    draw(shown, shownOmega);
    if (shownOmega !== omega || shown.some(function (a, i) { return a !== data[i]; })) frame = requestAnimationFrame(tick);
  }

  /* ------------------------------------------------------------ controls */

  var dragging = false;
  handle.addEventListener('pointerdown', function (e) {
    dragging = true; handle.setPointerCapture(e.pointerId); handle.classList.add('is-dragging');
    e.preventDefault();
  });
  ['pointerup', 'pointercancel'].forEach(function (type) {
    handle.addEventListener(type, function () { dragging = false; handle.classList.remove('is-dragging'); });
  });
  handle.addEventListener('pointermove', function (e) {
    if (!dragging) return;
    var pt = circle.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    var p = pt.matrixTransform(circle.getScreenCTM().inverse());
    if (Math.abs(p.x - CX) + Math.abs(p.y - CY) < 1) return;
    omega = shownOmega = wrap(Math.atan2(CY - p.y, p.x - CX));
    draw(shown, shownOmega);
  });
  handle.addEventListener('keydown', function (e) {
    var d = (e.shiftKey ? 15 : 3) * PI / 180;
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') omega = wrap(omega + d);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') omega = wrap(omega - d);
    else return;
    e.preventDefault();
    glide();
  });

  slider.addEventListener('input', function () { beta = +slider.value; update(); });
  var sizes = [].slice.call(fig.querySelectorAll('[data-n]'));
  sizes.forEach(function (b) {
    b.addEventListener('click', function () {
      n = +b.getAttribute('data-n');
      sizes.forEach(function (o) { o.setAttribute('aria-pressed', String(o === b)); });
      update();
    });
  });
  var again = fig.querySelector('[data-action="sample"]');
  if (again) again.addEventListener('click', function () {
    newSample(Math.floor(Math.random() * 4294967296)); update();
  });

  beta = +slider.value; /* browsers may restore the slider on reload */
  newSample(SEED);
  update();
  fig.hidden = false;
})();
