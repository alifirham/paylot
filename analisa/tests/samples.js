/*
 * Sampel dan nilai sebenar label paksi: [nilai label teratas, langkah antara label].
 * Label ke-k dari atas = teratas + langkah × k.
 */
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');

const DIR = path.join(__dirname, '..', 'samples');

const SAMPLES = {
  'mt5-xauusd-h1-cerah.png': { top: 3744.25, step: -8.85 },
  'mt5-xauusd-d1-cerah.png': { top: 4135.30, step: -42.30 }
};

function load(name) {
  const p = PNG.sync.read(fs.readFileSync(path.join(DIR, name)));
  return { width: p.width, height: p.height, data: p.data };
}

module.exports = { SAMPLES, load };
