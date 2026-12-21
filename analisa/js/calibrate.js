/*
 * calibrate.js: kalibrasi harga dan cadangan kawasan carta.
 *
 * Fungsi tulen (tanpa DOM), jadi boleh diuji dengan node:
 *   const C = require('./calibrate.js');
 */
(function (root) {
  'use strict';

  var MIN_GAP_PX = 20;

  /* Tukar teks harga kepada nombor. Terima "3650.5", "3,650.50", "3650,5", "3 650.5". */
  function parsePrice(str) {
    if (str === null || str === undefined) return NaN;
    var s = String(str).trim().replace(/[\s\u00a0']/g, '');
    if (!s) return NaN;
    var hasComma = s.indexOf(',') >= 0;
    var hasDot = s.indexOf('.') >= 0;
    if (hasComma && hasDot) {
      // pemisah yang paling akhir ialah perpuluhan
      if (s.lastIndexOf(',') > s.lastIndexOf('.')) s = s.replace(/\./g, '').replace(',', '.');
      else s = s.replace(/,/g, '');
    } else if (hasComma) {
      if (/^-?\d{1,3}(,\d{3})+$/.test(s)) s = s.replace(/,/g, '');   // 3,650 = ribuan
      else s = s.replace(',', '.');                                   // 3650,5 = perpuluhan
    }
    if (!/^-?\d*\.?\d+$/.test(s) && !/^-?\d+\.$/.test(s)) return NaN;
    var n = parseFloat(s);
    return isFinite(n) ? n : NaN;
  }

  /*
   * Pemetaan linear y -> harga:
   *   harga(y) = p1 + (y - y1) * (p2 - p1) / (y2 - y1)
   */
  function makePriceMap(y1, p1, y2, p2) {
    if (![y1, p1, y2, p2].every(isFinite) || y1 === y2 || p1 === p2) return null;
    var k = (p2 - p1) / (y2 - y1);          // harga per piksel (negatif bagi carta biasa)
    return {
      y1: y1, p1: p1, y2: y2, p2: p2,
      perPixel: k,
      priceAt: function (y) { return p1 + (y - y1) * k; },
      yAt: function (price) { return y1 + (price - p1) / k; }
    };
  }

  /*
   * Semak dua titik kalibrasi.
   * pts = [{y, price}, {y, price}], price boleh jadi teks.
   * Pulangkan {ok, error, field, map}.
   */
  function validateCalibration(pts) {
    var a = pts[0], b = pts[1];
    if (!a || a.y === null || a.y === undefined) return fail('Ketik pada gambar untuk letak titik P1.', 0);
    if (!b || b.y === null || b.y === undefined) return fail('Ketik pada gambar untuk letak titik P2.', 1);
    var pa = typeof a.price === 'number' ? a.price : parsePrice(a.price);
    var pb = typeof b.price === 'number' ? b.price : parsePrice(b.price);
    if (!isFinite(pa)) return fail('Masukkan harga yang sah untuk P1.', 0);
    if (!isFinite(pb)) return fail('Masukkan harga yang sah untuk P2.', 1);
    if (Math.abs(a.y - b.y) < MIN_GAP_PX) {
      return fail('P1 dan P2 terlalu rapat. Pilih dua paras yang lebih berjauhan.', 1);
    }
    if (pa === pb) return fail('Harga P1 dan P2 tidak boleh sama.', 1);
    // Paras yang lebih tinggi di skrin (y lebih kecil) mesti harga lebih tinggi
    if ((a.y < b.y) !== (pa > pb)) {
      return fail('Titik yang lebih tinggi di skrin sepatutnya mempunyai harga lebih tinggi. Semak semula nilai yang ditaip.', 1);
    }
    return { ok: true, error: '', field: -1, map: makePriceMap(a.y, pa, b.y, pb) };

    function fail(msg, field) { return { ok: false, error: msg, field: field, map: null }; }
  }

  /* Langkah "cantik" (1, 2, 5 × 10^n) untuk tanda paksi semakan. */
  function niceStep(raw) {
    if (!(raw > 0) || !isFinite(raw)) return 1;
    var p = Math.pow(10, Math.floor(Math.log10(raw)));
    var f = raw / p;
    var n = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
    return n * p;
  }

  /* Bilangan tempat perpuluhan yang munasabah bagi julat harga. */
  function decimalsFor(step) {
    if (!(step > 0)) return 2;
    var d = Math.ceil(-Math.log10(step) - 1e-9);
    return Math.max(0, Math.min(5, d));
  }

  function formatPrice(p, decimals) {
    if (!isFinite(p)) return '-';
    return p.toFixed(decimals === undefined ? 2 : decimals);
  }

  /* ---------- Cadangan kawasan carta ---------- */

  function defaultArea(W, H) {
    return {
      x: Math.round(W * 0.02), y: Math.round(H * 0.12),
      w: Math.round(W * 0.80), h: Math.round(H * 0.70),
      source: 'lalai'
    };
  }

  /*
   * Teka kawasan candle daripada piksel.
   * Idea: candle biasanya berwarna (hijau/merah/biru), manakala menu, teks dan paksi
   * biasanya kelabu. Cari jalur baris, kemudian jalur lajur, yang paling padat dengan
   * piksel berwarna. Garisan mendatar panjang (garisan harga semasa) diabaikan.
   * imageData: {width, height, data}
   */
  function suggestChartArea(imageData) {
    var W = imageData.width, H = imageData.height, d = imageData.data;
    if (!W || !H) return defaultArea(W || 1, H || 1);

    var step = Math.max(1, Math.floor(Math.max(W, H) / 700));
    var w = Math.floor(W / step), h = Math.floor(H / step);

    // 1. Warna latar = warna paling kerap (kuantum 4 bit sesaluran)
    var hist = new Uint32Array(4096);
    var sums = new Float64Array(4096 * 3);
    var x, y, i, key;
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        i = ((y * step) * W + x * step) * 4;
        key = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
        hist[key]++;
        sums[key * 3] += d[i]; sums[key * 3 + 1] += d[i + 1]; sums[key * 3 + 2] += d[i + 2];
      }
    }
    var best = 0;
    for (key = 1; key < 4096; key++) if (hist[key] > hist[best]) best = key;
    var n = hist[best] || 1;
    var br = sums[best * 3] / n, bgc = sums[best * 3 + 1] / n, bb = sums[best * 3 + 2] / n;

    // 2. Topeng piksel "candle": jauh dari latar dan berwarna
    function buildMask(strict) {
      var m = new Uint8Array(w * h), count = 0;
      for (var yy = 0; yy < h; yy++) {
        for (var xx = 0; xx < w; xx++) {
          var j = ((yy * step) * W + xx * step) * 4;
          var r = d[j], g = d[j + 1], b = d[j + 2];
          var dist = Math.max(Math.abs(r - br), Math.abs(g - bgc), Math.abs(b - bb));
          var chroma = Math.max(r, g, b) - Math.min(r, g, b);
          var on = strict ? (dist > 40 && chroma > 50) : dist > 90;
          if (on) { m[yy * w + xx] = 1; count++; }
        }
      }
      return { m: m, count: count };
    }
    var res = buildMask(true);
    if (res.count < w * h * 0.002) res = buildMask(false); // carta hitam-putih
    var mask = res.m;

    // 3. Buang baris yang hampir penuh (garisan mendatar panjang)
    var rc = new Float64Array(h);
    for (y = 0; y < h; y++) {
      var c = 0;
      for (x = 0; x < w; x++) c += mask[y * w + x];
      if (c > w * 0.6) { for (x = 0; x < w; x++) mask[y * w + x] = 0; c = 0; }
      rc[y] = c;
    }

    var band = bestBand(rc, 2, Math.max(2, Math.round(h * 0.03)));
    if (!band || band[1] - band[0] < h * 0.08) return defaultArea(W, H);

    var cc = new Float64Array(w);
    for (y = band[0]; y <= band[1]; y++) {
      for (x = 0; x < w; x++) cc[x] += mask[y * w + x];
    }
    var cols = bestBand(cc, 2, Math.max(2, Math.round(w * 0.03)));
    if (!cols || cols[1] - cols[0] < w * 0.15) return defaultArea(W, H);
    cols = trimAxisLabel(cc, cols, w);

    // sumbu nipis boleh terlepas semasa pensampelan: beri ruang lebih
    var padY = Math.round((band[1] - band[0]) * 0.1);
    var padX = Math.round(w * 0.01);
    var x0 = Math.max(0, (cols[0] - padX) * step);
    var y0 = Math.max(0, (band[0] - padY) * step);
    var x1 = Math.min(W, (cols[1] + 1 + padX) * step);
    var y1 = Math.min(H, (band[1] + 1 + padY) * step);
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, source: 'auto' };
  }

  /*
   * Cari segmen berterusan (dengan jurang <= maxGap) yang jumlahnya paling besar.
   * Pulangkan [mula, akhir] atau null.
   */
  function bestBand(profile, minVal, maxGap) {
    var bestSeg = null, bestMass = 0;
    var start = -1, last = -1, mass = 0;
    for (var i = 0; i <= profile.length; i++) {
      var on = i < profile.length && profile[i] >= minVal;
      if (on) {
        if (start < 0) { start = i; mass = 0; }
        else if (i - last - 1 > maxGap) {
          if (mass > bestMass) { bestMass = mass; bestSeg = [start, last]; }
          start = i; mass = 0;
        }
        mass += profile[i];
        last = i;
      }
    }
    if (start >= 0 && mass > bestMass) { bestMass = mass; bestSeg = [start, last]; }
    return bestSeg;
  }

  /*
   * Kotak label harga semasa pada paksi kanan biasanya menyentuh tepi gambar dan
   * dipisahkan daripada candle terakhir oleh jurang kecil. Jika segmen sampai ke
   * tepi kanan, potong pada jurang terakhir dalam 30% bahagian kanan.
   */
  function trimAxisLabel(cc, cols, w) {
    if (cols[1] < w * 0.97) return cols;
    var minGap = Math.max(3, Math.round(w * 0.01));
    var limit = cols[1] - Math.round((cols[1] - cols[0]) * 0.3);
    var run = 0;
    for (var x = cols[1]; x >= limit; x--) {
      if (cc[x] < 2) {
        run++;
      } else {
        if (run >= minGap) return [cols[0], x];
        run = 0;
      }
    }
    return cols;
  }

  /* Hadkan segi empat dalam gambar dan pastikan saiz minimum. */
  function clampRect(r, W, H, minSize) {
    var m = minSize || 20;
    var x = Math.max(0, Math.min(r.x, W - m));
    var y = Math.max(0, Math.min(r.y, H - m));
    var w = Math.max(m, Math.min(r.w, W - x));
    var h = Math.max(m, Math.min(r.h, H - y));
    return { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h) };
  }

  var Calibrate = {
    MIN_GAP_PX: MIN_GAP_PX,
    parsePrice: parsePrice,
    makePriceMap: makePriceMap,
    validateCalibration: validateCalibration,
    niceStep: niceStep,
    decimalsFor: decimalsFor,
    formatPrice: formatPrice,
    defaultArea: defaultArea,
    suggestChartArea: suggestChartArea,
    bestBand: bestBand,
    trimAxisLabel: trimAxisLabel,
    clampRect: clampRect
  };

  if (typeof module === 'object' && module.exports) module.exports = Calibrate;
  else (root.AC = root.AC || {}).Calibrate = Calibrate;
})(typeof self !== 'undefined' ? self : this);
