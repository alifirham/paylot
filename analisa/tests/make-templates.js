/*
 * Jana js/digits.js daripada label paksi dalam samples/.
 * Jalankan: cd analisa/tests && npm install && npm run templates
 */
const fs = require('fs');
const path = require('path');
const O = require('../js/ocr.js');
const { SAMPLES, load } = require('./samples.js');

const glyphs = [];
for (const [name, truth] of Object.entries(SAMPLES)) {
  const img = load(name);
  const fb = O.findLabelBands(img, O.findAxisLine(img));
  const ys = fb.bands.map(b => (b.t + b.b + 1) / 2);
  // jarak label = median beza berturut-turut (abaikan label yang hilang)
  const diffs = ys.slice(1).map((y, i) => y - ys[i]).sort((a, b) => a - b);
  const spacing = diffs[0];
  fb.bands.forEach((b, i) => {
    const k = Math.round((ys[i] - ys[0]) / spacing);
    const text = (truth.top + truth.step * k).toFixed(2).replace('.', '');
    const digits = O.segmentLabel(img, fb.region, b, fb.bgL).filter(g => g.kind === 'digit');
    if (digits.length !== text.length) {
      console.log(name, 'langkau label', k, '(bilangan glyph tidak sepadan)');
      return;
    }
    digits.forEach((g, j) => glyphs.push({ digit: text[j], vec: g.vec }));
  });
}

const by = {};
glyphs.forEach(g => (by[g.digit] = by[g.digit] || []).push(g.vec));
const out = Object.keys(by).sort().map(d => {
  const vs = by[d];
  const v = new Float32Array(O.NW * O.NH);
  let aspect = 0;
  vs.forEach(q => { q.v.forEach((x, i) => { v[i] += x / vs.length; }); aspect += q.aspect / vs.length; });
  console.log('digit', d, 'sampel', vs.length);
  return O.encodeTemplate(d, { v, aspect }, 'mt5');
});

const body = out.map(t => `    { d: '${t.d}', a: ${t.a}, s: '${t.s}', h: '${t.h}' }`).join(',\n');
const src = `/*
 * digits.js: templat digit 0-9 untuk ocr.js.
 * Dijana daripada label paksi screenshot dalam samples/, ${O.NW}x${O.NH} piksel,
 * 4 bit sepiksel dalam heks. Jangan sunting dengan tangan: jana semula dengan
 * "npm run templates" dalam folder tests/.
 */
(function (root) {
  'use strict';

  var TEMPLATES = [
${body}
  ];

  if (typeof module === 'object' && module.exports) module.exports = TEMPLATES;
  else (root.AC = root.AC || {}).DigitTemplates = TEMPLATES;
})(typeof self !== 'undefined' ? self : this);
`;
fs.writeFileSync(path.join(__dirname, '..', 'js', 'digits.js'), src);
console.log('ditulis: js/digits.js');
