/*
 * draw.js: lukis di atas gambar.
 * Fasa 2: mod debug (kotak di sekeliling setiap candle yang dikesan).
 * Fasa 4 akan menambah tandaan analisis.
 */
(function (root) {
  'use strict';

  /*
   * drawDebug(ctx, det, origin)
   *   ctx    : konteks canvas yang memaparkan kawasan carta pada skala 1
   *   det    : hasil Detect.detectCandles
   *   origin : {x, y} koordinat gambar bagi piksel (0,0) canvas
   */
  function drawDebug(ctx, det, origin) {
    var ox = origin.x, oy = origin.y;
    var W = ctx.canvas.width;
    var lw = Math.max(1, Math.round(W / 700));
    var font = Math.max(10, Math.round(W / 55));

    // Baris garisan yang diabaikan
    ctx.fillStyle = 'rgba(217,70,239,.35)';
    det.lineRows.forEach(function (y) { ctx.fillRect(0, y - oy, W, 1); });

    det.candles.forEach(function (c, i) {
      var col = c.arah === 'naik' ? '#2563eb' : '#f59e0b';
      var x0 = c.x0 - ox - lw - 1, x1 = c.x1 - ox + lw + 2;
      // Kotak penuh (high hingga low)
      ctx.lineWidth = lw;
      ctx.strokeStyle = col;
      ctx.setLineDash([]);
      ctx.strokeRect(x0, c.yHigh - oy - lw, x1 - x0, c.yLow - c.yHigh + 1 + 2 * lw);
      // Badan
      ctx.setLineDash([lw * 3, lw * 2]);
      ctx.strokeStyle = '#111827';
      ctx.strokeRect(x0 + lw, c.yBodyTop - oy, x1 - x0 - 2 * lw, Math.max(1, c.yBodyBot - c.yBodyTop + 1));
      ctx.setLineDash([]);
      // Nombor setiap 5 candle dan candle terakhir
      if (i % 5 === 0 || i === det.candles.length - 1) {
        ctx.font = '600 ' + font + 'px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        var tx = (c.x0 + c.x1) / 2 - ox, ty = c.yHigh - oy - lw * 3;
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(255,255,255,.9)';
        ctx.strokeText(String(i + 1), tx, ty);
        ctx.fillStyle = col;
        ctx.fillText(String(i + 1), tx, ty);
      }
    });
  }

  var Draw = {
    drawDebug: drawDebug
  };

  if (typeof module === 'object' && module.exports) module.exports = Draw;
  else (root.AC = root.AC || {}).Draw = Draw;
})(typeof self !== 'undefined' ? self : this);
