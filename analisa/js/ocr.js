/*
 * ocr.js: baca label harga pada paksi kanan tanpa AI.
 *
 * Langkah:
 *   1. Cari garisan pemisah paksi (garisan menegak panjang di sebelah kanan).
 *   2. Dalam jalur paksi, cari baris teks (label) yang tingginya seragam.
 *   3. Pecahkan setiap label kepada glyph, kenal setiap digit dengan padanan templat
 *      (korelasi piksel), dan cam titik perpuluhan daripada saiz/kedudukannya.
 *   4. Label paksi sentiasa linear: harga = a + b·y. Cari garis yang dipersetujui
 *      oleh paling banyak label (RANSAC ringkas). Label yang tersilap baca terkeluar.
 *
 * Fungsi tulen: input ialah {width, height, data} (seperti ImageData).
 * Templat fon dari pelayar (buildFontTemplates) hanya tersedia di pelayar.
 */
(function (root) {
  'use strict';

  var NW = 12, NH = 18;                 // saiz glyph ternormal
  var DIGITS = '0123456789';

  /* ---------- Utiliti piksel ---------- */

  function lumAt(d, i) { return 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; }
  function chromaAt(d, i) {
    var r = d[i], g = d[i + 1], b = d[i + 2];
    return Math.max(r, g, b) - Math.min(r, g, b);
  }

  /* Warna paling kerap dalam segi empat (kuantum 4 bit). */
  function dominantColor(img, x0, y0, x1, y1, step) {
    var d = img.data, W = img.width, s = step || 2;
    var hist = new Uint32Array(4096), sums = new Float64Array(4096 * 3);
    for (var y = y0; y < y1; y += s) {
      for (var x = x0; x < x1; x += s) {
        var i = (y * W + x) * 4;
        var k = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
        hist[k]++; sums[k * 3] += d[i]; sums[k * 3 + 1] += d[i + 1]; sums[k * 3 + 2] += d[i + 2];
      }
    }
    var best = 0;
    for (var j = 1; j < 4096; j++) if (hist[j] > hist[best]) best = j;
    var n = hist[best] || 1;
    return [sums[best * 3] / n, sums[best * 3 + 1] / n, sums[best * 3 + 2] / n];
  }

  /* ---------- 1. Garisan pemisah paksi ---------- */

  /*
   * Cari lajur (dalam 45% kanan) yang mempunyai larian menegak terpanjang piksel
   * bukan-latar berwarna kelabu. Jurang kecil (garisan lain yang melintas) dibenarkan.
   * Pulangkan {x, top, bottom} atau null.
   */
  function findAxisLine(img) {
    var W = img.width, H = img.height, d = img.data;
    var bg = dominantColor(img, Math.floor(W * 0.3), Math.floor(H * 0.2), Math.floor(W * 0.7), Math.floor(H * 0.8), 4);
    var bgL = 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2];
    var x0 = Math.floor(W * 0.55), x1 = W - 2;
    var MAXGAP = 6;
    var runs = [];
    for (var x = x0; x < x1; x++) {
      var best = 0, bestStart = 0, bestEnd = 0, start = -1, lastOn = -1;
      for (var y = 0; y < H; y++) {
        var i = (y * W + x) * 4;
        var on = Math.abs(lumAt(d, i) - bgL) > 18;
        if (on) {
          if (start < 0 || y - lastOn - 1 > MAXGAP) start = y;
          lastOn = y;
          if (lastOn - start + 1 > best) { best = lastOn - start + 1; bestStart = start; bestEnd = lastOn; }
        }
      }
      runs.push({ x: x, len: best, top: bestStart, bottom: bestEnd });
    }
    var top = null;
    runs.forEach(function (r) { if (!top || r.len > top.len || (r.len === top.len && r.x > top.x)) top = r; });
    if (!top || top.len < H * 0.45) return null;
    // Garisan mungkin beberapa piksel tebal: ambil lajur paling kanan dalam kelompok
    var xr = top.x;
    while (xr + 1 < x1 && runs[xr + 1 - x0].len >= top.len * 0.9) xr++;
    // Lajur di kanannya juga tidak boleh menjadi garisan panjang (elak pinggir gambar)
    return { x: xr, top: top.top, bottom: top.bottom };
  }

  /* ---------- 2. Label dalam jalur paksi ---------- */

  function median(arr) {
    if (!arr.length) return 0;
    var a = arr.slice().sort(function (p, q) { return p - q; });
    var m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  /*
   * Pulangkan {region, bgL, bands:[{t,b}]} bagi jalur paksi.
   * region = {x0, x1, y0, y1}
   */
  function findLabelBands(img, axis) {
    var W = img.width, H = img.height, d = img.data;
    var region = axis
      ? { x0: axis.x + 3, x1: W, y0: axis.top, y1: axis.bottom + 1 }
      : { x0: Math.floor(W * 0.78), x1: W, y0: 0, y1: H };
    if (region.x1 - region.x0 < 10) return null;
    var bg = dominantColor(img, region.x0, region.y0, region.x1, region.y1, 2);
    var bgL = 0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2];

    var rows = [];
    for (var y = region.y0; y < region.y1; y++) {
      var c = 0;
      for (var x = region.x0; x < region.x1; x++) {
        var i = (y * W + x) * 4;
        if (isInk(d, i, bgL)) c++;
      }
      rows.push(c);
    }
    var bands = [], s = -1;
    for (var k = 0; k <= rows.length; k++) {
      var on = k < rows.length && rows[k] > 0;
      if (on && s < 0) s = k;
      if (!on && s >= 0) { bands.push({ t: s + region.y0, b: k - 1 + region.y0 }); s = -1; }
    }
    var hs = bands.map(function (b) { return b.b - b.t + 1; }).filter(function (h) { return h >= 7; });
    var med = median(hs);
    bands = bands.filter(function (b) {
      var h = b.b - b.t + 1;
      return h >= 7 && Math.abs(h - med) <= med * 0.12 + 1;
    });
    return { region: region, bgL: bgL, bands: bands, height: med };
  }

  /* Piksel teks: kontras cukup dengan latar dan tidak berwarna terang (bukan kotak harga). */
  function isInk(d, i, bgL) {
    return Math.abs(lumAt(d, i) - bgL) > 70 && chromaAt(d, i) < 60;
  }

  function inkStrength(d, i, bgL) {
    if (chromaAt(d, i) >= 90) return 0;
    var v = Math.abs(lumAt(d, i) - bgL) / 255;
    return v;
  }

  /* ---------- 3. Glyph ---------- */

  /*
   * Pecahkan satu label kepada glyph. Pulangkan senarai
   *   {x0, x1, t, b, kind: 'digit'|'dot'|'dash', vec}
   */
  function segmentLabel(img, region, band, bgL) {
    var W = img.width, d = img.data;
    var cols = [];
    for (var x = region.x0; x < region.x1; x++) {
      var c = 0;
      for (var y = band.t; y <= band.b; y++) if (isInk(d, (y * W + x) * 4, bgL)) c++;
      cols.push(c);
    }
    var segs = [], s = -1;
    for (var k = 0; k <= cols.length; k++) {
      var on = k < cols.length && cols[k] > 0;
      if (on && s < 0) s = k;
      if (!on && s >= 0) { segs.push([s + region.x0, k - 1 + region.x0]); s = -1; }
    }
    var bh = band.b - band.t + 1;
    var glyphs = [];
    segs.forEach(function (sg) {
      // sempadan menegak sebenar glyph
      var t = band.b, b = band.t;
      for (var y = band.t; y <= band.b; y++) {
        for (var x = sg[0]; x <= sg[1]; x++) {
          if (isInk(d, (y * W + x) * 4, bgL)) { if (y < t) t = y; if (y > b) b = y; break; }
        }
      }
      var gh = b - t + 1, gw = sg[1] - sg[0] + 1;
      var g = { x0: sg[0], x1: sg[1], t: t, b: b, kind: 'digit' };
      if (gh <= bh * 0.4) {
        if (b >= band.b - bh * 0.25 && gw <= bh * 0.5) g.kind = 'dot';
        else g.kind = 'dash';
      } else if (gh < bh * 0.75) {
        g.kind = 'other';
      }
      glyphs.push(g);
    });

    // Digit yang bercantum: pecahkan ikut lebar digit median
    var dw = median(glyphs.filter(function (g) { return g.kind === 'digit'; }).map(function (g) { return g.x1 - g.x0 + 1; }));
    var out = [];
    glyphs.forEach(function (g) {
      var w = g.x1 - g.x0 + 1;
      if (g.kind === 'digit' && dw > 0 && w > dw * 1.6) {
        var n = Math.round(w / dw);
        for (var j = 0; j < n; j++) {
          out.push({ x0: Math.round(g.x0 + j * w / n), x1: Math.round(g.x0 + (j + 1) * w / n) - 1, t: g.t, b: g.b, kind: 'digit' });
        }
      } else {
        out.push(g);
      }
    });
    out.forEach(function (g) {
      if (g.kind === 'digit') g.vec = normalizeGlyph(img, g, bgL);
    });
    return out;
  }

  /*
   * Normalkan glyph kepada grid NW×NH: tinggi diregang ke NH, lebar ikut nisbah
   * (dihadkan NW) dan diletak di tengah. Nilai = kekuatan dakwat (0..1).
   */
  function normalizeGlyph(img, g, bgL) {
    var W = img.width, d = img.data;
    var gw = g.x1 - g.x0 + 1, gh = g.b - g.t + 1;
    var scale = NH / gh;
    var tw = Math.min(NW, Math.max(1, gw * scale));
    var ox = (NW - tw) / 2;
    var v = new Float32Array(NW * NH);
    var SS = 3;
    for (var ty = 0; ty < NH; ty++) {
      for (var tx = 0; tx < NW; tx++) {
        var acc = 0, n = 0;
        for (var sy = 0; sy < SS; sy++) {
          for (var sx = 0; sx < SS; sx++) {
            var fx = (tx + (sx + 0.5) / SS - ox) / tw;     // 0..1 dalam glyph
            var fy = (ty + (sy + 0.5) / SS) / NH;
            n++;
            if (fx < 0 || fx >= 1) continue;
            var px = g.x0 + Math.floor(fx * gw);
            var py = g.t + Math.floor(fy * gh);
            acc += inkStrength(d, (py * W + px) * 4, bgL);
          }
        }
        v[ty * NW + tx] = acc / n;
      }
    }
    var mx = 0;
    for (var k = 0; k < v.length; k++) if (v[k] > mx) mx = v[k];
    if (mx > 0) for (k = 0; k < v.length; k++) v[k] /= mx;
    return { v: v, aspect: gw / gh };
  }

  /* Korelasi Pearson antara dua vektor. */
  function correlate(a, b) {
    var n = a.length, ma = 0, mb = 0, i;
    for (i = 0; i < n; i++) { ma += a[i]; mb += b[i]; }
    ma /= n; mb /= n;
    var num = 0, da = 0, db = 0;
    for (i = 0; i < n; i++) {
      var x = a[i] - ma, y = b[i] - mb;
      num += x * y; da += x * x; db += y * y;
    }
    return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
  }

  /* Padankan glyph dengan semua templat. Pulangkan {digit, score, margin}. */
  function classify(vec, templates) {
    var best = { digit: null, score: -1 }, second = -1;
    var perDigit = {};
    templates.forEach(function (t) {
      var s = correlate(vec.v, t.v) - 0.35 * Math.abs(Math.log(vec.aspect / t.aspect));
      if (perDigit[t.digit] === undefined || s > perDigit[t.digit]) perDigit[t.digit] = s;
    });
    Object.keys(perDigit).forEach(function (k) {
      var s = perDigit[k];
      if (s > best.score) { second = best.score; best = { digit: k, score: s }; }
      else if (s > second) second = s;
    });
    best.margin = best.score - second;
    return best;
  }

  /* ---------- 4. Baca semua label dan padankan garis lurus ---------- */

  /*
   * readAxis(img, templates, opts) -> {
   *   ok, reason, axis, labels:[{y, text, value, score}], inliers:[...], map:{a, b}
   * }
   */
  function readAxis(img, templates, opts) {
    opts = opts || {};
    var axis = findAxisLine(img);
    var found = findLabelBands(img, axis);
    var res = { ok: false, reason: '', axis: axis, labels: [], inliers: [], fit: null };
    if (!found || found.bands.length < 3) {
      res.reason = 'Label harga pada paksi tidak dijumpai.';
      return res;
    }
    var minScore = opts.minScore || 0.55;
    found.bands.forEach(function (band) {
      var glyphs = segmentLabel(img, found.region, band, found.bgL);
      var text = '', score = 1, bad = false, nDigits = 0;
      glyphs.forEach(function (g) {
        if (g.kind === 'digit') {
          var c = classify(g.vec, templates);
          if (c.score < minScore) bad = true;
          score = Math.min(score, c.score);
          text += c.digit;
          nDigits++;
        } else if (g.kind === 'dot') {
          text += '.';
        } else if (g.kind === 'other') {
          bad = true;
        }
        // 'dash' (tanda tick) diabaikan
      });
      text = text.replace(/^\.+|\.+$/g, '');
      if (bad || nDigits < 3 || (text.match(/\./g) || []).length > 1) return;
      var value = parseFloat(text);
      if (!isFinite(value)) return;
      var gs = glyphs.filter(function (g) { return g.kind === 'digit' || g.kind === 'dot'; });
      res.labels.push({
        y: (band.t + band.b + 1) / 2, text: text, value: value, score: score,
        box: { x0: gs[0].x0, x1: gs[gs.length - 1].x1, t: band.t, b: band.b }
      });
    });

    var fit = fitLinear(res.labels, found.height);
    if (!fit) {
      res.reason = 'Label paksi tidak dapat dibaca dengan yakin.';
      return res;
    }
    res.fit = fit;
    res.inliers = fit.inliers;
    res.ok = true;
    return res;
  }

  /*
   * RANSAC ringkas: setiap pasangan label menentukan garis harga = a + b·y.
   * Inlier = label yang y-nya hampir dengan y ramalan bagi nilainya.
   * Syarat: b < 0 (harga naik ke atas), >= 3 inlier, >= separuh label.
   */
  function fitLinear(labels, labelH) {
    var n = labels.length;
    if (n < 3) return null;
    var tolPx = Math.max(2, (labelH || 20) * 0.25);
    var best = null;
    for (var i = 0; i < n; i++) {
      for (var j = i + 1; j < n; j++) {
        var A = labels[i], B = labels[j];
        if (Math.abs(A.y - B.y) < 1 || A.value === B.value) continue;
        var b = (B.value - A.value) / (B.y - A.y);
        if (!(b < 0)) continue;
        var a = A.value - b * A.y;
        var inl = labels.filter(function (L) { return Math.abs((L.value - a) / b - L.y) <= tolPx; });
        if (!best || inl.length > best.length) best = inl;
      }
    }
    if (!best || best.length < 3 || best.length < Math.ceil(n / 2)) return null;
    // Kuasa dua terkecil atas inlier
    var sy = 0, sv = 0, syy = 0, syv = 0, m = best.length;
    best.forEach(function (L) { sy += L.y; sv += L.value; syy += L.y * L.y; syv += L.y * L.value; });
    var bb = (m * syv - sy * sv) / (m * syy - sy * sy);
    var aa = (sv - bb * sy) / m;
    var resid = 0;
    best.forEach(function (L) { resid = Math.max(resid, Math.abs((L.value - aa) / bb - L.y)); });
    var sorted = best.slice().sort(function (p, q) { return p.y - q.y; });
    return { a: aa, b: bb, inliers: sorted, total: n, maxResidPx: resid };
  }

  /* ---------- Templat ---------- */

  /* Nyahkod templat terbenam (heks 4-bit per piksel). */
  function decodeTemplates(list) {
    return list.map(function (t) {
      var v = new Float32Array(NW * NH);
      for (var i = 0; i < v.length; i++) v[i] = parseInt(t.h.charAt(i), 16) / 15;
      return { digit: t.d, aspect: t.a, v: v, src: t.s || '' };
    });
  }

  function encodeTemplate(digit, vec, src) {
    var h = '';
    for (var i = 0; i < vec.v.length; i++) h += Math.round(Math.max(0, Math.min(1, vec.v[i])) * 15).toString(16);
    return { d: digit, a: Math.round(vec.aspect * 1000) / 1000, h: h, s: src };
  }

  /*
   * Templat daripada fon peranti (pelayar sahaja). Lukis 0-9 pada canvas,
   * kemudian normalkan dengan cara yang sama seperti glyph screenshot.
   */
  function buildFontTemplates(doc) {
    var fonts = ['Roboto', 'Helvetica Neue', 'Arial', 'sans-serif', 'Menlo', 'Courier New', 'monospace'];
    var out = [];
    var cv = doc.createElement('canvas');
    var size = 48;
    cv.width = size * 12; cv.height = size * 2;
    var cx = cv.getContext('2d', { willReadFrequently: true });
    fonts.forEach(function (f) {
      cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height);
      cx.fillStyle = '#000';
      cx.font = size + 'px ' + (/\s/.test(f) ? '"' + f + '"' : f);
      cx.textBaseline = 'middle';
      cx.fillText(DIGITS.split('').join('  '), 8, size);
      var img = cx.getImageData(0, 0, cv.width, cv.height);
      var region = { x0: 0, x1: cv.width, y0: 0, y1: cv.height };
      var bands = findLabelBands(img, { x: -3, top: 0, bottom: cv.height - 1 });
      if (!bands || !bands.bands.length) return;
      var band = bands.bands.reduce(function (p, q) { return (q.b - q.t) > (p.b - p.t) ? q : p; });
      var glyphs = segmentLabel(img, region, band, 255).filter(function (g) { return g.kind === 'digit'; });
      if (glyphs.length !== 10) return;
      glyphs.forEach(function (g, i) {
        out.push({ digit: DIGITS.charAt(i), aspect: g.vec.aspect, v: g.vec.v, src: 'font:' + f });
      });
    });
    return out;
  }

  var OCR = {
    NW: NW, NH: NH,
    findAxisLine: findAxisLine,
    findLabelBands: findLabelBands,
    segmentLabel: segmentLabel,
    classify: classify,
    correlate: correlate,
    readAxis: readAxis,
    fitLinear: fitLinear,
    decodeTemplates: decodeTemplates,
    encodeTemplate: encodeTemplate,
    buildFontTemplates: buildFontTemplates
  };

  if (typeof module === 'object' && module.exports) module.exports = OCR;
  else (root.AC = root.AC || {}).OCR = OCR;
})(typeof self !== 'undefined' ? self : this);
