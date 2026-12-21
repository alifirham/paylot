/*
 * detect.js: kesan candle daripada piksel dan tukar kepada OHLC.
 *
 * Langkah:
 *   1. Warna latar = warna paling kerap dalam kawasan carta.
 *   2. Warna candle = dua kelompok warna dominan yang bukan latar (piksel garisan
 *      nipis 1px seperti grid tidak dikira). Atau warna manual daripada pengguna.
 *   3. Baris garisan mendatar panjang (garisan harga, garisan pengguna, garisan
 *      putus-putus harga semasa) diabaikan, dan candle yang dilintasinya disambung semula.
 *   4. Imbas lajur demi lajur; lajur bersebelahan dengan warna sama = satu candle.
 *   5. Badan = baris yang hampir penuh lebar; sumbu = garisan nipis di tengah.
 *      High = piksel teratas, Low = piksel terbawah.
 *   6. Kenal pasti warna mana naik/turun: kesinambungan (close candle ≈ open candle
 *      seterusnya) dan rona warna (hijau = naik, merah = turun).
 *
 * Fungsi tulen: input {width, height, data} (seperti ImageData).
 */
(function (root) {
  'use strict';

  /* ---------- Warna ---------- */

  function dist2(r, g, b, c) {
    var dr = r - c[0], dg = g - c[1], db = b - c[2];
    return dr * dr + dg * dg + db * db;
  }

  function maxDiff(r, g, b, c) {
    return Math.max(Math.abs(r - c[0]), Math.abs(g - c[1]), Math.abs(b - c[2]));
  }

  function hueOf(c) {
    var r = c[0] / 255, g = c[1] / 255, b = c[2] / 255;
    var mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    if (d < 1e-6) return -1;                 // kelabu
    var h;
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    return h < 0 ? h + 360 : h;
  }

  function lum(c) { return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]; }

  function hexToRgb(hex) {
    var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || '');
    return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : null;
  }

  function rgbToHex(c) {
    return '#' + c.map(function (v) {
      var s = Math.round(Math.max(0, Math.min(255, v))).toString(16);
      return s.length < 2 ? '0' + s : s;
    }).join('');
  }

  function dominantColor(img, r) {
    var d = img.data, W = img.width;
    var hist = new Uint32Array(4096), sums = new Float64Array(4096 * 3);
    var step = Math.max(1, Math.floor(Math.sqrt(r.w * r.h / 200000)));
    for (var y = r.y; y < r.y + r.h; y += step) {
      for (var x = r.x; x < r.x + r.w; x += step) {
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

  /*
   * Cari dua warna candle. Hanya piksel yang (a) jauh dari latar dan (b) mempunyai
   * jiran bawah yang hampir sama warnanya dikira, supaya garisan grid 1px dan
   * pinggir anti-alias tidak menang.
   * Pulangkan {colors: [c1, c2?], counts: [n1, n2]}.
   */
  function findCandleColors(img, r, bg) {
    var d = img.data, W = img.width;
    var hist = new Uint32Array(4096), sums = new Float64Array(4096 * 3);
    var step = Math.max(1, Math.floor(Math.sqrt(r.w * r.h / 400000)));
    for (var y = r.y; y < r.y + r.h - 1; y += step) {
      for (var x = r.x; x < r.x + r.w; x += step) {
        var i = (y * W + x) * 4, j = i + W * 4;
        var R = d[i], G = d[i + 1], B = d[i + 2];
        if (maxDiff(R, G, B, bg) < 45) continue;
        if (Math.abs(R - d[j]) + Math.abs(G - d[j + 1]) + Math.abs(B - d[j + 2]) > 30) continue;
        var k = ((R >> 4) << 8) | ((G >> 4) << 4) | (B >> 4);
        hist[k]++; sums[k * 3] += R; sums[k * 3 + 1] += G; sums[k * 3 + 2] += B;
      }
    }
    var bins = [];
    for (var b = 0; b < 4096; b++) if (hist[b]) bins.push(b);
    bins.sort(function (p, q) { return hist[q] - hist[p]; });
    if (!bins.length) return { colors: [], counts: [] };

    function meanOf(bin) { var n = hist[bin]; return [sums[bin * 3] / n, sums[bin * 3 + 1] / n, sums[bin * 3 + 2] / n]; }

    // Gabungkan bin berdekatan ke dalam kelompok (warna boleh terbelah antara bin)
    function cluster(seed) {
      var c = meanOf(seed), n = 0, s = [0, 0, 0];
      bins.forEach(function (bin) {
        var m = meanOf(bin);
        if (dist2(m[0], m[1], m[2], c) < 40 * 40) {
          n += hist[bin]; s[0] += m[0] * hist[bin]; s[1] += m[1] * hist[bin]; s[2] += m[2] * hist[bin];
        }
      });
      return { c: [s[0] / n, s[1] / n, s[2] / n], n: n };
    }

    var c1 = cluster(bins[0]);
    var c2 = null;
    for (var t = 1; t < bins.length; t++) {
      var m = meanOf(bins[t]);
      if (dist2(m[0], m[1], m[2], c1.c) > 70 * 70 && maxDiff(m[0], m[1], m[2], bg) >= 45) {
        c2 = cluster(bins[t]);
        break;
      }
    }
    if (c2 && c2.n < Math.max(30, c1.n * 0.02)) c2 = null;
    return {
      colors: c2 ? [c1.c, c2.c] : [c1.c],
      counts: c2 ? [c1.n * step * step, c2.n * step * step] : [c1.n * step * step]
    };
  }

  /* ---------- Pengelasan piksel ---------- */

  /*
   * Pulangkan Uint8Array (w×h kawasan): 0 = tiada, 1 = warna A, 2 = warna B,
   * serta kiraan piksel bukan-latar setiap baris (untuk kesan garisan).
   */
  function classify(img, r, bg, colors) {
    var d = img.data, W = img.width;
    var w = r.w, h = r.h;
    var cls = new Uint8Array(w * h);
    var other = new Uint8Array(w * h);           // bukan latar tetapi bukan candle
    var cA = colors[0], cB = colors[1] || null;
    var sep = cB ? Math.sqrt(dist2(cA[0], cA[1], cA[2], cB)) : 200;
    var tol = Math.min(55, sep * 0.4);
    var tol2 = tol * tol;
    // Warna candle yang berwarna (bukan kelabu): piksel mesti juga berwarna,
    // supaya teks kelabu beranti-alias tidak tersilap dikira.
    function chroma(c) { return Math.max(c[0], c[1], c[2]) - Math.min(c[0], c[1], c[2]); }
    var minChA = chroma(cA) >= 60 ? chroma(cA) * 0.5 : 0;
    var minChB = cB && chroma(cB) >= 60 ? chroma(cB) * 0.5 : 0;
    for (var y = 0; y < h; y++) {
      var row = (r.y + y) * W;
      for (var x = 0; x < w; x++) {
        var i = (row + r.x + x) * 4;
        var R = d[i], G = d[i + 1], B = d[i + 2];
        var dbg = dist2(R, G, B, bg);
        if (dbg < 30 * 30) continue;
        var ch = Math.max(R, G, B) - Math.min(R, G, B);
        var da = ch >= minChA ? dist2(R, G, B, cA) : Infinity;
        var db = cB && ch >= minChB ? dist2(R, G, B, cB) : Infinity;
        var k = y * w + x;
        if (da <= tol2 && da < dbg && da <= db) cls[k] = 1;
        else if (db <= tol2 && db < dbg) cls[k] = 2;
        else if (maxDiff(R, G, B, bg) >= 45) other[k] = 1;
      }
    }
    return { cls: cls, other: other };
  }

  /* ---------- Garisan mendatar / menegak ---------- */

  function median(a) {
    if (!a.length) return 0;
    var s = a.slice().sort(function (p, q) { return p - q; });
    var m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }

  /*
   * Baris garisan: piksel bukan-latar merentasi > 60% lebar, ATAU garisan
   * putus-putus: > 25% lebar, tersebar pada >= 8 daripada 10 bahagian, dan
   * kebanyakan larian pendek.
   */
  function percentile(sorted, p) {
    return sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];
  }

  /* Larian dan jurang yang seragam = corak putus-putus (bukan teks). */
  function regular(list) {
    if (list.length < 15) return false;
    var s = list.slice().sort(function (a, b) { return a - b; });
    return percentile(s, 0.85) - percentile(s, 0.15) <= 3;
  }

  /*
   * Baris garisan: piksel bukan-latar merentasi > 60% lebar, ATAU garisan
   * putus-putus: > 25% lebar, tersebar pada >= 8 daripada 10 bahagian, dan
   * panjang putus serta jurangnya seragam (teks tidak seragam).
   */
  function findLineRows(cls, other, w, h) {
    var lineRow = new Uint8Array(h);
    var bins = 10;
    for (var y = 0; y < h; y++) {
      var count = 0, runs = [], gaps = [], run = 0, gap = 0, started = false;
      var seen = new Uint8Array(bins);
      for (var x = 0; x < w; x++) {
        var k = y * w + x;
        var on = cls[k] || other[k];
        if (on) {
          count++; run++;
          if (gap && started) gaps.push(gap);
          gap = 0; started = true;
          seen[Math.min(bins - 1, Math.floor(x * bins / w))] = 1;
        } else {
          if (run) { runs.push(run); run = 0; }
          gap++;
        }
      }
      if (run) runs.push(run);
      var spread = 0;
      for (var b = 0; b < bins; b++) spread += seen[b];
      if (count > w * 0.6) lineRow[y] = 1;
      else if (count > w * 0.25 && spread >= 8 && regular(runs) && regular(gaps)) lineRow[y] = 1;
    }
    return lineRow;
  }

  function findLineCols(cls, other, w, h) {
    var lineCol = new Uint8Array(w);
    for (var x = 0; x < w; x++) {
      var count = 0;
      for (var y = 0; y < h; y++) if (cls[y * w + x] || other[y * w + x]) count++;
      if (count > h * 0.85) lineCol[x] = 1;
    }
    return lineCol;
  }

  /*
   * Kosongkan baris garisan, kemudian sambung candle yang terputus: jika piksel
   * terus di atas dan di bawah blok baris garisan sama kelas, isi blok itu.
   */
  function removeLines(cls, w, h, lineRow, lineCol) {
    var x, y;
    for (y = 0; y < h; y++) if (lineRow[y]) for (x = 0; x < w; x++) cls[y * w + x] = 0;
    for (x = 0; x < w; x++) if (lineCol[x]) for (y = 0; y < h; y++) cls[y * w + x] = 0;
    y = 0;
    while (y < h) {
      if (!lineRow[y]) { y++; continue; }
      var s = y;
      while (y < h && lineRow[y]) y++;
      var e = y - 1;
      if (s === 0 || e === h - 1 || e - s + 1 > 12) continue;
      // (blok garisan s..e)
      var half = Math.ceil((e - s + 1) / 2);
      for (x = 0; x < w; x++) {
        var above = cls[(s - 1) * w + x], below = cls[(e + 1) * w + x];
        var yy;
        if (above && above === below) {
          for (yy = s; yy <= e; yy++) cls[yy * w + x] = above;
        } else {
          // Hanya satu sisi bersambung: hujung candle tersembunyi di belakang garisan.
          // Anggaran terbaik = separuh tebal garisan.
          if (above) for (yy = s; yy < s + half; yy++) cls[yy * w + x] = above;
          if (below) for (yy = e; yy > e - half; yy--) cls[yy * w + x] = below;
        }
      }
    }
  }

  /* ---------- Segmen candle ---------- */

  function columnStats(cls, w, h) {
    var cols = [];
    for (var x = 0; x < w; x++) {
      var n1 = 0, n2 = 0;
      for (var y = 0; y < h; y++) {
        var c = cls[y * w + x];
        if (c === 1) n1++; else if (c === 2) n2++;
      }
      cols.push({ n: n1 + n2, c: n1 >= n2 ? 1 : 2 });
    }
    return cols;
  }

  function findSegments(cols) {
    var segs = [], cur = null;
    for (var x = 0; x <= cols.length; x++) {
      var col = cols[x];
      if (col && col.n > 0) {
        if (cur && cur.c === col.c) { cur.x1 = x; cur.px += col.n; continue; }
        if (cur) segs.push(cur);
        cur = { x0: x, x1: x, c: col.c, px: col.n };
      } else if (cur) {
        segs.push(cur); cur = null;
      }
    }
    return segs;
  }

  /* Pecahkan segmen yang terlalu lebar (candle warna sama bersentuhan). */
  function splitWide(segs) {
    var widths = segs.filter(function (s) { return s.x1 > s.x0; }).map(function (s) { return s.x1 - s.x0 + 1; });
    var mw = median(widths);
    if (!mw) return segs;
    var out = [];
    segs.forEach(function (s) {
      var w = s.x1 - s.x0 + 1;
      if (w > mw * 1.7) {
        var n = Math.round(w / mw);
        for (var j = 0; j < n; j++) {
          out.push({ x0: Math.round(s.x0 + j * w / n), x1: Math.round(s.x0 + (j + 1) * w / n) - 1, c: s.c, px: s.px / n, split: true });
        }
      } else {
        out.push(s);
      }
    });
    return out;
  }

  /*
   * Ukur badan dan sumbu satu candle (koordinat tempatan kawasan).
   * Badan = larian terpanjang baris yang hampir penuh lebar.
   * High/Low = hujung sumbu yang BERSAMBUNG dengan badan (jurang 1 baris dibenarkan),
   * jadi teks atau objek lain di atas/bawah candle tidak terkira.
   */
  function measure(cls, w, h, seg) {
    var sw = seg.x1 - seg.x0 + 1;
    var need = sw >= 3 ? Math.max(2, Math.ceil(sw * 0.7)) : 1;
    var cov = new Int32Array(h);
    for (var y = 0; y < h; y++) {
      var c = 0;
      for (var x = seg.x0; x <= seg.x1; x++) if (cls[y * w + x] === seg.c) c++;
      cov[y] = c;
    }
    // larian badan terpanjang (jurang 1 baris dibenarkan)
    var best = null, start = -1, last = -1;
    for (y = 0; y <= h; y++) {
      var on = y < h && cov[y] >= need;
      if (on) {
        if (start < 0 || y - last > 2) {
          if (start >= 0 && (!best || last - start > best[1] - best[0])) best = [start, last];
          start = y;
        }
        last = y;
      }
    }
    if (start >= 0 && (!best || last - start > best[1] - best[0])) best = [start, last];
    if (!best) return { top: -1 };
    var bodyTop = best[0], bodyBot = best[1];
    // Lajur sumbu = lajur dengan piksel terbanyak di luar badan
    var wx = seg.x0, wn = -1;
    for (x = seg.x0; x <= seg.x1; x++) {
      var n = 0;
      for (y = 0; y < h; y++) if ((y < bodyTop || y > bodyBot) && cls[y * w + x] === seg.c) n++;
      if (n > wn) { wn = n; wx = x; }
    }
    function wickAt(yy) {
      for (var xx = Math.max(seg.x0, wx - 1); xx <= Math.min(seg.x1, wx + 1); xx++) {
        if (cls[yy * w + xx] === seg.c) return true;
      }
      return false;
    }
    // Jalan dari badan ke hujung sumbu. Jurang hingga 4 baris pada lajur sumbu
    // dibenarkan (contohnya teks yang menindih sumbu).
    function walk(from, dir) {
      var yy = from;
      for (;;) {
        var nxt = yy + dir;
        if (nxt < 0 || nxt >= h) return yy;
        if (cov[nxt] > 0) { yy = nxt; continue; }
        var jumped = false;
        for (var g = 2; g <= 5; g++) {
          var t = yy + dir * g;
          if (t < 0 || t >= h) break;
          if (wickAt(t)) { yy = t; jumped = true; break; }
        }
        if (!jumped) return yy;
      }
    }
    var top = walk(bodyTop, -1), bot = walk(bodyBot, 1);
    return { top: top, bot: bot, bodyTop: bodyTop, bodyBot: bodyBot, thin: sw < 3 };
  }

  /* ---------- Utama ---------- */

  /*
   * detectCandles(img, rect, opts)
   *   rect: {x, y, w, h} kawasan carta (koordinat gambar)
   *   opts: {map: {priceAt(y)}, colorMode: 'auto'|'manual', upColor: '#hex', downColor: '#hex'}
   * Pulangkan {ok, reason, candles, colors, bg, theme, lineRows, width, pitch, warnings}
   *   candle: {x, open, high, low, close, arah, x0, x1, yHigh, yLow, yBodyTop, yBodyBot}
   *   (x dan y dalam koordinat gambar; arah = 'naik' | 'turun')
   */
  function detectCandles(img, rect, opts) {
    opts = opts || {};
    var r = {
      x: Math.max(0, Math.round(rect.x)), y: Math.max(0, Math.round(rect.y)),
      w: Math.round(rect.w), h: Math.round(rect.h)
    };
    r.w = Math.min(r.w, img.width - r.x);
    r.h = Math.min(r.h, img.height - r.y);
    var res = {
      ok: false, reason: '', candles: [], colors: null, bg: null, theme: null,
      lineRows: [], width: 0, pitch: 0, warnings: [], rect: r
    };
    if (r.w < 10 || r.h < 10) { res.reason = 'Kawasan carta terlalu kecil.'; return res; }

    var bg = dominantColor(img, r);
    res.bg = bg;
    res.theme = lum(bg) < 110 ? 'dark' : 'light';

    // Warna candle
    var colors, manual = opts.colorMode === 'manual';
    if (manual) {
      var up = hexToRgb(opts.upColor), dn = hexToRgb(opts.downColor);
      if (!up || !dn) { res.reason = 'Warna manual tidak sah.'; return res; }
      colors = [up, dn];
    } else {
      var fc = findCandleColors(img, r, bg);
      colors = fc.colors;
      if (!colors.length) { res.reason = 'Tiada warna candle dijumpai dalam kawasan ini.'; return res; }
    }

    var k = classify(img, r, bg, colors);
    var cls = k.cls, w = r.w, h = r.h;
    var lineRow = findLineRows(cls, k.other, w, h);
    var lineCol = findLineCols(cls, k.other, w, h);
    removeLines(cls, w, h, lineRow, lineCol);
    for (var y = 0; y < h; y++) if (lineRow[y]) res.lineRows.push(r.y + y);

    var segs = findSegments(columnStats(cls, w, h)).filter(function (s) { return s.px >= 3; });
    segs = splitWide(segs);
    if (!segs.length) { res.reason = 'Tiada candle dikesan. Semak kawasan carta atau warna candle.'; return res; }

    var mw = median(segs.map(function (s) { return s.x1 - s.x0 + 1; }));
    // Buang candle separuh di tepi kawasan
    segs = segs.filter(function (s) {
      var sw = s.x1 - s.x0 + 1;
      var atEdge = s.x0 === 0 || s.x1 === w - 1;
      return !(atEdge && sw < mw * 0.7);
    });

    var raw = segs.map(function (s) {
      var m = measure(cls, w, h, s);
      return { seg: s, m: m };
    }).filter(function (o) { return o.m.top >= 0; });

    // Tentukan kelas mana naik: kesinambungan dahulu, rona sebagai sandaran
    var upClass;
    if (manual) {
      upClass = 1;
    } else {
      upClass = chooseUpClass(raw, colors, res);
    }

    var map = opts.map;
    function price(ly) { return map ? map.priceAt(r.y + ly + 0.5) : null; }

    res.candles = raw.map(function (o) {
      var s = o.seg, m = o.m;
      var isUp = s.c === upClass;
      var oY = isUp ? m.bodyBot : m.bodyTop;
      var cY = isUp ? m.bodyTop : m.bodyBot;
      // Badan 1-2 piksel: open ≈ close
      if (m.bodyBot - m.bodyTop <= 1) { oY = cY = (m.bodyTop + m.bodyBot) / 2; }
      return {
        x: r.x + (s.x0 + s.x1) / 2,
        open: price(oY), high: price(m.top), low: price(m.bot), close: price(cY),
        arah: isUp ? 'naik' : 'turun',
        x0: r.x + s.x0, x1: r.x + s.x1,
        yHigh: r.y + m.top, yLow: r.y + m.bot,
        yBodyTop: r.y + m.bodyTop, yBodyBot: r.y + m.bodyBot,
        thin: m.thin, split: !!s.split
      };
    });

    var centers = res.candles.map(function (c) { return c.x; });
    var gaps = centers.slice(1).map(function (c, i) { return c - centers[i]; });
    res.width = mw;
    res.pitch = median(gaps);
    res.colors = {
      up: rgbToHex(colors[upClass - 1] || colors[0]),
      down: colors.length > 1 ? rgbToHex(colors[upClass === 1 ? 1 : 0]) : null,
      background: rgbToHex(bg)
    };

    if (res.candles.length < 5) res.warnings.push('Hanya ' + res.candles.length + ' candle dikesan. Analisis memerlukan lebih banyak candle.');
    if (mw < 3) res.warnings.push('Candle terlalu kecil (' + mw + ' px). Zum masuk dalam aplikasi sebelum ambil screenshot supaya badan candle kelihatan.');
    if (colors.length < 2 && !manual) res.warnings.push('Hanya satu warna candle dijumpai. Jika salah, pilih warna secara manual.');
    if (opts.theme && opts.theme !== 'auto' && opts.theme !== res.theme) {
      res.warnings.push('Tema carta dikesan sebagai ' + (res.theme === 'dark' ? 'gelap' : 'cerah') + ', berbeza daripada tetapan.');
    }
    res.ok = res.candles.length > 0;
    return res;
  }

  /*
   * Bagi setiap andaian (kelas 1 naik, atau kelas 2 naik), kira beza median antara
   * close candle dan open candle seterusnya (piksel). Andaian yang betul biasanya
   * hampir sifar. Jika tidak jelas, guna rona: hijau/biru-hijau = naik, merah = turun.
   */
  function chooseUpClass(raw, colors, res) {
    function err(upCls) {
      var e = [];
      for (var i = 0; i + 1 < raw.length; i++) {
        var a = raw[i], b = raw[i + 1];
        if (a.m.thin || b.m.thin) continue;
        var closeA = a.seg.c === upCls ? a.m.bodyTop : a.m.bodyBot;
        var openB = b.seg.c === upCls ? b.m.bodyBot : b.m.bodyTop;
        e.push(Math.abs(closeA - openB));
      }
      return e.length >= 6 ? median(e) : null;
    }
    var e1 = colors.length > 1 ? err(1) : null, e2 = colors.length > 1 ? err(2) : null;
    res.continuity = { up1: e1, up2: e2 };
    if (e1 !== null && e2 !== null && Math.abs(e1 - e2) >= 2) {
      if (e1 < e2 * 0.6) return 1;
      if (e2 < e1 * 0.6) return 2;
    }
    var h1 = hueOf(colors[0]);
    var looksUp = function (h) { return h >= 70 && h <= 200; };
    var looksDown = function (h) { return h >= 0 && (h <= 35 || h >= 320); };
    if (looksUp(h1)) return 1;
    if (looksDown(h1)) return colors.length > 1 ? 2 : 1;
    if (colors.length > 1) {
      var h2 = hueOf(colors[1]);
      if (looksUp(h2)) return 2;
      if (looksDown(h2)) return 1;
      // tiada petunjuk: warna lebih terang (berbanding latar) dianggap naik
      return lum(colors[0]) >= lum(colors[1]) ? 1 : 2;
    }
    return 1;
  }

  var Detect = {
    detectCandles: detectCandles,
    findCandleColors: findCandleColors,
    findLineRows: findLineRows,
    hexToRgb: hexToRgb,
    rgbToHex: rgbToHex,
    hueOf: hueOf,
    median: median
  };

  if (typeof module === 'object' && module.exports) module.exports = Detect;
  else (root.AC = root.AC || {}).Detect = Detect;
})(typeof self !== 'undefined' ? self : this);
