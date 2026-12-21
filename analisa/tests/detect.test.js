/*
 * Ujian pengesanan candle (detect.js).
 * Jalankan: cd analisa/tests && npm install && node detect.test.js
 */
const assert = require('assert');
const O = require('../js/ocr.js');
const C = require('../js/calibrate.js');
const D = require('../js/detect.js');
const DIGITS = require('../js/digits.js');
const { load } = require('./samples.js');
const { makeChart } = require('./synth.js');

let pass = 0, fail = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('  lulus  ' + name); }
  catch (e) { fail++; console.log('  GAGAL  ' + name + '\n         ' + e.message); }
}

const tpl = O.decodeTemplates(DIGITS);

/* Sampel sebenar: OHLC candle terakhir tertera pada pengepala MT5. */
const REAL = {
  'mt5-xauusd-h1-cerah.png': { last: [3624.81, 3625.39, 3616.18, 3619.04], min: 40 },
  'mt5-xauusd-d1-cerah.png': { last: [3659.96, 3690.19, 3610.99, 3618.42], min: 35 }
};

for (const [name, truth] of Object.entries(REAL)) {
  console.log(name);
  const img = load(name);
  const o = O.readAxis(img, tpl);
  const a = o.inliers[0], b = o.inliers[o.inliers.length - 1];
  const map = C.makePriceMap(a.y, a.value, b.y, b.value);
  const ax = o.axis;
  const rect = { x: 2, y: ax.top + 4, w: ax.x - 7, h: ax.bottom - ax.top - 8 };
  const t0 = Date.now();
  const r = D.detectCandles(img, rect, { map });
  const ms = Date.now() - t0;
  const tol = Math.abs(map.perPixel) * 2.5;   // ±2.5 piksel

  test('candle dikesan (' + r.candles.length + ')', () => assert.ok(r.ok && r.candles.length >= truth.min));
  test('warna naik hijau, turun merah', () => {
    assert.strictEqual(r.colors.up, '#51a399');
    assert.strictEqual(r.colors.down, '#dd5e56');
  });
  test('tema cerah dikesan', () => assert.strictEqual(r.theme, 'light'));
  test('candle terakhir sepadan dengan pengepala (±2.5 px)', () => {
    const L = r.candles[r.candles.length - 1];
    const got = [L.open, L.high, L.low, L.close];
    got.forEach((v, i) => assert.ok(Math.abs(v - truth.last[i]) <= tol,
      ['open', 'high', 'low', 'close'][i] + ' ' + v.toFixed(2) + ' vs ' + truth.last[i]));
    assert.strictEqual(L.arah, 'turun');
  });
  test('close candle ≈ open candle seterusnya (median ≤ 5 px; D1 ada jurang harian)', () => {
    const e = [];
    for (let i = 0; i + 1 < r.candles.length; i++) e.push(Math.abs(r.candles[i].close - r.candles[i + 1].open));
    assert.ok(D.median(e) <= Math.abs(map.perPixel) * 5, 'median ' + D.median(e).toFixed(2));
  });
  test('high ≥ max(open, close) dan low ≤ min(open, close)', () => {
    r.candles.forEach((c, i) => {
      assert.ok(c.high >= Math.max(c.open, c.close) - 1e-9, 'candle ' + (i + 1));
      assert.ok(c.low <= Math.min(c.open, c.close) + 1e-9, 'candle ' + (i + 1));
    });
  });
  test('tersusun kiri ke kanan', () => r.candles.forEach((c, i) => i && assert.ok(c.x > r.candles[i - 1].x)));
  test('masa < 500 ms (' + ms + ' ms)', () => assert.ok(ms < 500));
}

/* Carta rekaan: setiap OHLC diketahui. */
function checkSynthetic(title, opt) {
  console.log(title);
  const s = makeChart(opt);
  const r = D.detectCandles(s.img, { x: 0, y: 0, w: s.img.width, h: s.img.height }, { map: s.map });
  const tol = s.perPx * 2;   // pembundaran piksel + doji (badan 1px)
  test('bilangan candle tepat (' + r.candles.length + '/' + s.candles.length + ')', () => assert.strictEqual(r.candles.length, s.candles.length));
  test('arah semua candle betul', () => r.candles.forEach((c, i) => assert.strictEqual(c.arah, s.candles[i].arah, 'candle ' + (i + 1))));
  test('OHLC semua candle dalam ±2 px', () => r.candles.forEach((c, i) => {
    ['open', 'high', 'low', 'close'].forEach(k => assert.ok(Math.abs(c[k] - s.candles[i][k]) <= tol,
      'candle ' + (i + 1) + ' ' + k + ' ' + c[k].toFixed(2) + ' vs ' + s.candles[i][k].toFixed(2)));
  }));
  return r;
}

const dark = checkSynthetic('rekaan: tema gelap, warna TradingView, garisan harga', {
  bg: [19, 23, 34], up: [38, 166, 154], down: [239, 83, 80], grid: [42, 46, 57],
  hi: 1.1050, lo: 1.0850, seed: 7, count: 45,
  line: { price: 1.0950, color: [41, 98, 255] }, dotted: { price: 1.0930, color: [239, 83, 80] }
});
test('tema gelap dikesan', () => assert.strictEqual(dark.theme, 'dark'));

checkSynthetic('rekaan: tema cerah, warna tidak biasa (biru naik, hitam turun)', {
  bg: [255, 255, 255], up: [30, 90, 220], down: [20, 20, 20], grid: [230, 230, 230],
  hi: 3700, lo: 3600, seed: 3, count: 40
});

console.log('\nUjian fungsi tulen');
test('hexToRgb / rgbToHex', () => {
  assert.deepStrictEqual(D.hexToRgb('#26a69a'), [38, 166, 154]);
  assert.strictEqual(D.rgbToHex([38, 166, 154]), '#26a69a');
});
test('hueOf: hijau ~ 120, merah ~ 0', () => {
  assert.ok(Math.abs(D.hueOf([0, 200, 0]) - 120) < 1);
  assert.ok(D.hueOf([200, 0, 0]) < 1);
});
test('warna manual digunakan', () => {
  const s = makeChart({ bg: [255, 255, 255], up: [0, 160, 0], down: [200, 0, 0], hi: 100, lo: 0, seed: 5, count: 20 });
  const r = D.detectCandles(s.img, { x: 0, y: 0, w: s.img.width, h: s.img.height },
    { map: s.map, colorMode: 'manual', upColor: '#00a000', downColor: '#c80000' });
  assert.strictEqual(r.candles.length, 20);
  r.candles.forEach((c, i) => assert.strictEqual(c.arah, s.candles[i].arah));
});

console.log('\n' + pass + ' lulus, ' + fail + ' gagal');
process.exit(fail ? 1 : 0);
