/*
 * viewer.js: canvas yang boleh di-zoom dan di-pan (jari, tetikus, roda).
 *
 * Koordinat:
 *   skrin (CSS px, relatif kepada canvas)  =  imej * scale + (tx, ty)
 *
 * Pengendali (handler) ditetapkan oleh main.js mengikut langkah semasa:
 *   hitTest(screenPt, imgPt) -> sasaran seret atau null (null = pan)
 *   dragStart(target, imgPt) / dragMove(target, imgPt, startImgPt) / dragEnd(target)
 *   tap(imgPt, screenPt)
 *   overlay(ctx, viewer)     -> lukis di atas gambar (koordinat skrin)
 *   cursor(screenPt, imgPt)  -> gaya kursor tetikus (pilihan)
 */
(function (root) {
  'use strict';

  var TAP_SLOP = 8;        // px: pergerakan maksimum untuk dikira ketikan
  var TAP_TIME = 600;      // ms

  function Viewer(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.handler = {};
    this.img = null;
    this.imgW = 0;
    this.imgH = 0;
    this.scale = 1;
    this.tx = 0;
    this.ty = 0;
    this.minScale = 0.05;
    this.maxScale = 40;
    this.cssW = 0;
    this.cssH = 0;
    this.dpr = 1;
    this.pointers = new Map();
    this.gesture = null;
    this.userMoved = false;
    this._raf = 0;
    this._bind();
    this.resize();
  }

  Viewer.prototype.setImage = function (img, w, h) {
    this.img = img;
    this.imgW = w;
    this.imgH = h;
    this.userMoved = false;
    this.fit();
  };

  Viewer.prototype.setHandler = function (h) {
    this.handler = h || {};
    this.canvas.style.cursor = 'grab';
    this.render();
  };

  /* ---------- Penukaran koordinat ---------- */
  Viewer.prototype.toImage = function (p) {
    return { x: (p.x - this.tx) / this.scale, y: (p.y - this.ty) / this.scale };
  };
  Viewer.prototype.toScreen = function (p) {
    return { x: p.x * this.scale + this.tx, y: p.y * this.scale + this.ty };
  };

  /* ---------- Zum ---------- */
  Viewer.prototype._clampScale = function (s) {
    return Math.min(this.maxScale, Math.max(this.minScale, s));
  };

  Viewer.prototype.zoomAt = function (p, factor) {
    var s = this._clampScale(this.scale * factor);
    var ix = (p.x - this.tx) / this.scale;
    var iy = (p.y - this.ty) / this.scale;
    this.scale = s;
    this.tx = p.x - ix * s;
    this.ty = p.y - iy * s;
    this.userMoved = true;
    this.render();
  };

  Viewer.prototype.zoomCenter = function (factor) {
    this.zoomAt({ x: this.cssW / 2, y: this.cssH / 2 }, factor);
  };

  /* Muatkan seluruh gambar, atau segi empat r (koordinat imej). */
  Viewer.prototype.fit = function (r) {
    if (!this.img || !this.cssW || !this.cssH) return;
    var box = r || { x: 0, y: 0, w: this.imgW, h: this.imgH };
    var pad = 0.94;
    var s = Math.min(this.cssW / box.w, this.cssH / box.h) * pad;
    var full = Math.min(this.cssW / this.imgW, this.cssH / this.imgH);
    this.minScale = full * 0.5;
    this.maxScale = Math.max(full * 40, 8);
    this.scale = this._clampScale(s);
    this.tx = (this.cssW - box.w * this.scale) / 2 - box.x * this.scale;
    this.ty = (this.cssH - box.h * this.scale) / 2 - box.y * this.scale;
    this.userMoved = !!r;
    this.render();
  };

  /* ---------- Saiz ---------- */
  Viewer.prototype.resize = function () {
    var rect = this.canvas.getBoundingClientRect();
    var w = Math.max(1, Math.round(rect.width));
    var h = Math.max(1, Math.round(rect.height));
    var dpr = Math.min(root.devicePixelRatio || 1, 3);
    if (w === this.cssW && h === this.cssH && dpr === this.dpr) return;
    var oldW = this.cssW, oldH = this.cssH;
    this.cssW = w;
    this.cssH = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    if (this.img) {
      if (!this.userMoved || !oldW) {
        this.fit();
      } else {
        // kekalkan titik tengah
        this.tx += (w - oldW) / 2;
        this.ty += (h - oldH) / 2;
      }
    }
    this.render();
  };

  /* ---------- Lukis ---------- */
  Viewer.prototype.render = function () {
    if (this._raf) return;
    var self = this;
    this._raf = root.requestAnimationFrame(function () {
      self._raf = 0;
      self._draw();
    });
  };

  Viewer.prototype._draw = function () {
    var ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.cssW, this.cssH);
    if (!this.img) return;
    ctx.save();
    ctx.translate(this.tx, this.ty);
    ctx.scale(this.scale, this.scale);
    // Bila zum besar, tunjuk piksel tajam (membantu kalibrasi)
    ctx.imageSmoothingEnabled = this.scale < 2.5;
    ctx.drawImage(this.img, 0, 0);
    ctx.restore();
    if (this.handler.overlay) {
      ctx.save();
      this.handler.overlay(ctx, this);
      ctx.restore();
    }
  };

  /* ---------- Input ---------- */
  Viewer.prototype._pt = function (e) {
    var r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  Viewer.prototype._bind = function () {
    var self = this;
    var c = this.canvas;
    c.addEventListener('pointerdown', function (e) { self._down(e); });
    c.addEventListener('pointermove', function (e) { self._move(e); });
    c.addEventListener('pointerup', function (e) { self._up(e, false); });
    c.addEventListener('pointercancel', function (e) { self._up(e, true); });
    c.addEventListener('wheel', function (e) {
      e.preventDefault();
      var f = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0015));
      self.zoomAt(self._pt(e), f);
    }, { passive: false });
    // Safari lama: halang gerak isyarat zum halaman di atas canvas
    c.addEventListener('gesturestart', function (e) { e.preventDefault(); });
    c.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    if (root.ResizeObserver) {
      new root.ResizeObserver(function () { self.resize(); }).observe(c);
    }
    root.addEventListener('resize', function () { self.resize(); });
    root.addEventListener('orientationchange', function () {
      setTimeout(function () { self.resize(); }, 250);
    });
  };

  Viewer.prototype._down = function (e) {
    if (!this.img) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try { this.canvas.setPointerCapture(e.pointerId); } catch (err) { /* abaikan */ }
    var p = this._pt(e);
    this.pointers.set(e.pointerId, p);

    if (this.pointers.size === 1) {
      var ip = this.toImage(p);
      var target = this.handler.hitTest ? this.handler.hitTest(p, ip) : null;
      this.gesture = {
        type: target ? 'drag' : 'pan',
        target: target,
        start: p, last: p, startImg: ip,
        t0: Date.now(), moved: false
      };
      if (target && this.handler.dragStart) this.handler.dragStart(target, ip);
      this.canvas.style.cursor = target ? 'grabbing' : 'grabbing';
    } else if (this.pointers.size === 2) {
      if (this.gesture && this.gesture.type === 'drag' && this.handler.dragEnd) {
        this.handler.dragEnd(this.gesture.target);
      }
      var pts = Array.from(this.pointers.values());
      this.gesture = {
        type: 'pinch',
        d0: dist(pts[0], pts[1]) || 1,
        m0: mid(pts[0], pts[1]),
        s0: this.scale, tx0: this.tx, ty0: this.ty,
        moved: true
      };
    }
  };

  Viewer.prototype._move = function (e) {
    var p = this._pt(e);
    if (!this.pointers.has(e.pointerId)) {
      // tetikus melayang: tukar kursor
      if (e.pointerType === 'mouse' && this.img && this.handler.cursor) {
        this.canvas.style.cursor = this.handler.cursor(p, this.toImage(p)) || 'grab';
      }
      return;
    }
    e.preventDefault();
    this.pointers.set(e.pointerId, p);
    var g = this.gesture;
    if (!g) return;

    if (g.type === 'pinch') {
      if (this.pointers.size < 2) return;
      var pts = Array.from(this.pointers.values());
      var d = dist(pts[0], pts[1]);
      var m = mid(pts[0], pts[1]);
      var s = this._clampScale(g.s0 * d / g.d0);
      var ix = (g.m0.x - g.tx0) / g.s0;
      var iy = (g.m0.y - g.ty0) / g.s0;
      this.scale = s;
      this.tx = m.x - ix * s;
      this.ty = m.y - iy * s;
      this.userMoved = true;
      this.render();
      return;
    }

    if (!g.moved && dist(p, g.start) > TAP_SLOP) g.moved = true;

    if (g.type === 'pan') {
      this.tx += p.x - g.last.x;
      this.ty += p.y - g.last.y;
      g.last = p;
      if (g.moved) this.userMoved = true;
      this.render();
    } else if (g.type === 'drag') {
      if (g.moved && this.handler.dragMove) {
        this.handler.dragMove(g.target, this.toImage(p), g.startImg);
        this.render();
      }
    }
  };

  Viewer.prototype._up = function (e, cancelled) {
    if (!this.pointers.has(e.pointerId)) return;
    var p = this._pt(e);
    this.pointers.delete(e.pointerId);
    var g = this.gesture;
    if (!g) return;

    if (g.type === 'pinch') {
      if (this.pointers.size === 1) {
        var rest = Array.from(this.pointers.values())[0];
        this.gesture = { type: 'pan', start: rest, last: rest, moved: true, t0: Date.now() };
      } else if (this.pointers.size === 0) {
        this.gesture = null;
      }
      return;
    }

    if (g.type === 'drag' && this.handler.dragEnd) this.handler.dragEnd(g.target);
    if (!cancelled && !g.moved && Date.now() - g.t0 < TAP_TIME && this.handler.tap) {
      this.handler.tap(this.toImage(p), p);
    }
    this.gesture = null;
    this.canvas.style.cursor = 'grab';
    this.render();
  };

  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }
  function mid(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }

  (root.AC = root.AC || {}).Viewer = Viewer;
})(typeof self !== 'undefined' ? self : this);
