/*
 * Penjana carta candlestick rekaan (RGBA) dengan OHLC yang diketahui, untuk ujian.
 */
function makeChart(opt) {
  const W = opt.width || 800, H = opt.height || 600;
  const data = new Uint8ClampedArray(W * H * 4);
  const put = (x, y, c) => {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const i = (y * W + x) * 4; data[i] = c[0]; data[i + 1] = c[1]; data[i + 2] = c[2]; data[i + 3] = 255;
  };
  const rect = (x0, y0, x1, y1, c) => { for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) put(x, y, c); };
  rect(0, 0, W - 1, H - 1, opt.bg);
  // grid putus-putus
  if (opt.grid) for (let y = 30; y < H; y += 60) for (let x = 0; x < W; x += 6) rect(x, y, x + 2, y, opt.grid);

  let seed = opt.seed || 1;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const hi = opt.hi, lo = opt.lo;
  const yAt = p => (hi - p) / (hi - lo) * (H - 1);
  const candles = [];
  let price = (hi + lo) / 2;
  const n = opt.count || 40, pitch = opt.pitch || 14, bw = opt.bodyWidth || 9;
  for (let i = 0; i < n; i++) {
    const o = price;
    const c = o + (rnd() - 0.5) * (hi - lo) * 0.08;
    const h = Math.max(o, c) + rnd() * (hi - lo) * 0.03;
    const l = Math.min(o, c) - rnd() * (hi - lo) * 0.03;
    price = c;
    const x0 = 10 + i * pitch, xc = x0 + (bw >> 1);
    const up = c >= o;
    const col = up ? opt.up : opt.down;
    rect(xc, Math.round(yAt(h)), xc, Math.round(yAt(l)), col);
    rect(x0, Math.round(yAt(Math.max(o, c))), x0 + bw - 1, Math.round(yAt(Math.min(o, c))), col);
    candles.push({ open: o, high: h, low: l, close: c, arah: up ? 'naik' : 'turun' });
  }
  // garisan harga pepejal dan garisan putus-putus
  if (opt.line) rect(0, Math.round(yAt(opt.line.price)), W - 1, Math.round(yAt(opt.line.price)) + 1, opt.line.color);
  if (opt.dotted) { const y = Math.round(yAt(opt.dotted.price)); for (let x = 0; x < W; x += 8) rect(x, y, x + 3, y + 1, opt.dotted.color); }
  const perPx = (hi - lo) / (H - 1);
  return { img: { width: W, height: H, data }, candles, map: { priceAt: y => hi - (y - 0.5) * perPx }, perPx };
}

module.exports = { makeChart };
