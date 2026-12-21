/*
 * Ujian bacaan paksi harga (ocr.js) pada screenshot sebenar dalam samples/.
 * Jalankan: cd analisa/tests && npm install && npm test
 */
const assert = require('assert');
const O = require('../js/ocr.js');
const C = require('../js/calibrate.js');
const DIGITS = require('../js/digits.js');
const { SAMPLES, load } = require('./samples.js');

let pass = 0, fail = 0;
function test(name, fn) {
  try { fn(); pass++; console.log('  lulus  ' + name); }
  catch (e) { fail++; console.log('  GAGAL  ' + name + '\n         ' + e.message); }
}

const tpl = O.decodeTemplates(DIGITS);

for (const [name, truth] of Object.entries(SAMPLES)) {
  console.log(name);
  const img = load(name);
  const t0 = Date.now();
  const r = O.readAxis(img, tpl);
  const ms = Date.now() - t0;

  test('paksi dijumpai', () => assert.ok(r.axis, 'tiada garisan paksi'));
  test('bacaan berjaya', () => assert.ok(r.ok, r.reason));
  test('sekurang-kurangnya 10 label sepadan', () => assert.ok(r.inliers.length >= 10, 'hanya ' + r.inliers.length));
  test('semua label sepadan ialah nilai sebenar', () => {
    r.inliers.forEach(L => {
      const k = (L.value - truth.top) / truth.step;
      assert.ok(Math.abs(k - Math.round(k)) < 1e-6, L.text + ' bukan dalam urutan paksi');
    });
  });
  test('ralat pemetaan < 1.5 piksel', () => assert.ok(r.fit.maxResidPx < 1.5, r.fit.maxResidPx.toFixed(2) + ' px'));
  test('kalibrasi daripada label hujung sah', () => {
    const a = r.inliers[0], b = r.inliers[r.inliers.length - 1];
    const v = C.validateCalibration([{ y: a.y, price: a.text }, { y: b.y, price: b.text }]);
    assert.ok(v.ok, v.error);
  });
  test('masa < 500 ms (' + ms + ' ms)', () => assert.ok(ms < 500));
}

console.log('\nUjian fungsi tulen');
test('fitLinear menolak label salah baca', () => {
  const labels = [0, 1, 2, 3, 4].map(k => ({ y: 100 + k * 50, value: 100 - k * 10 }));
  labels.push({ y: 175, value: 55 });            // label palsu
  const f = O.fitLinear(labels, 20);
  assert.strictEqual(f.inliers.length, 5);
  assert.ok(Math.abs(f.b + 0.2) < 1e-9);
});
test('fitLinear gagal jika kurang 3 label', () => {
  assert.strictEqual(O.fitLinear([{ y: 1, value: 2 }, { y: 5, value: 1 }], 20), null);
});
test('fitLinear menolak skala terbalik', () => {
  const labels = [0, 1, 2].map(k => ({ y: 100 + k * 50, value: 100 + k * 10 }));
  assert.strictEqual(O.fitLinear(labels, 20), null);
});

console.log('\n' + pass + ' lulus, ' + fail + ' gagal');
process.exit(fail ? 1 : 0);
