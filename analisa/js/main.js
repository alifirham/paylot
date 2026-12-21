/*
 * main.js: aliran antara muka.
 *   Langkah 1  Muat naik / tampal gambar
 *   Langkah 2  Pilih kawasan carta
 *   Langkah 3  Kalibrasi harga (dua titik)
 *   Langkah 4  Tetapan dan butang Analisa
 *   Langkah 5  Hasil
 */
(function () {
  'use strict';

  var AC = window.AC;
  var C = AC.Calibrate;

  /* ---------- Tetapan dalam localStorage (dibalut try/catch) ---------- */
  var STORE_KEY = 'analisaChart.v1';
  var DEFAULTS = {
    uiTheme: 'auto',        // auto | light | dark
    chartTheme: 'auto',     // auto | light | dark  (tema screenshot)
    colorMode: 'auto',      // auto | manual
    upColor: '#26a69a',
    downColor: '#ef5350',
    pair: 'XAUUSD',
    tf: 'H1',
    lastCrop: null,         // {W, H, fx, fy, fw, fh}
    debug: false            // mod debug: kotak di sekeliling candle
  };

  function loadSettings() {
    var s = {};
    try {
      var raw = window.localStorage.getItem(STORE_KEY);
      if (raw) s = JSON.parse(raw) || {};
    } catch (e) { s = {}; }
    var out = {};
    Object.keys(DEFAULTS).forEach(function (k) {
      out[k] = s[k] !== undefined ? s[k] : DEFAULTS[k];
    });
    return out;
  }

  function saveSettings() {
    try { window.localStorage.setItem(STORE_KEY, JSON.stringify(settings)); } catch (e) { /* mod peribadi / storan penuh */ }
  }

  var settings = loadSettings();

  /* ---------- Keadaan ---------- */
  var MAX_PIXELS = 12e6;   // had selamat canvas di iOS

  var state = {
    step: 1,
    src: null,             // canvas berisi gambar asal
    W: 0, H: 0,
    imageData: null,
    crop: null,            // {x, y, w, h, source}
    drawMode: false,
    dragOrig: null,
    calib: newCalib(),
    ocr: null             // hasil OCR.readAxis
  };

  function newCalib() {
    return { pts: [{ y: null, price: '' }, { y: null, price: '' }], active: 0, auto: false };
  }

  /* ---------- Elemen ---------- */
  function $(id) { return document.getElementById(id); }
  var el = {
    stepper: $('stepper'),
    stepUpload: $('stepUpload'), stepWork: $('stepWork'), stepResult: $('stepResult'),
    fileInput: $('fileInput'), dropzone: $('dropzone'), pasteBtn: $('pasteBtn'), pasteZone: $('pasteZone'),
    uploadMsg: $('uploadMsg'),
    canvas: $('viewCanvas'), hint: $('viewerHint'),
    ctlCrop: $('ctlCrop'), ctlCalib: $('ctlCalib'), ctlSettings: $('ctlSettings'),
    cropInfo: $('cropInfo'), cropDraw: $('cropDraw'),
    calibMsg: $('calibMsg'), calibCheck: $('calibCheck'), calibAuto: $('calibAuto'),
    ptY: [$('pt0y'), $('pt1y')], ptPrice: [$('pt0price'), $('pt1price')],
    pairIn: $('pairIn'), tfIn: $('tfIn'), chartThemeIn: $('chartThemeIn'), colorModeIn: $('colorModeIn'),
    colorRow: $('colorRow'), upColorIn: $('upColorIn'), downColorIn: $('downColorIn'),
    settingsMsg: $('settingsMsg'),
    resultCanvas: $('resultCanvas'), resultText: $('resultText'),
    themeBtn: $('themeBtn'), themeLabel: $('themeLabel'),
    debugIn: $('debugIn')
  };

  var viewer = new AC.Viewer(el.canvas);

  /* ---------- Tema antara muka ---------- */
  var THEMES = ['auto', 'light', 'dark'];
  var THEME_LABEL = { auto: 'Auto', light: 'Cerah', dark: 'Gelap' };

  function applyTheme() {
    var t = settings.uiTheme;
    if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
    else document.documentElement.removeAttribute('data-theme');
    el.themeLabel.textContent = 'Tema: ' + THEME_LABEL[t] ;
    var dark = t === 'dark' || (t === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#131c25' : '#ffffff');
  }

  el.themeBtn.addEventListener('click', function () {
    var i = THEMES.indexOf(settings.uiTheme);
    settings.uiTheme = THEMES[(i + 1) % THEMES.length];
    saveSettings();
    applyTheme();
  });

  /* ---------- Navigasi langkah ---------- */
  function setStep(n) {
    state.step = n;
    var items = el.stepper.querySelectorAll('li');
    for (var i = 0; i < items.length; i++) {
      var s = +items[i].getAttribute('data-step');
      items[i].classList.toggle('active', s === Math.min(n, 4) && n !== 5);
      items[i].classList.toggle('done', s < n || n === 5);
    }
    el.stepUpload.hidden = n !== 1;
    el.stepWork.hidden = !(n >= 2 && n <= 4);
    el.stepResult.hidden = n !== 5;
    el.ctlCrop.hidden = n !== 2;
    el.ctlCalib.hidden = n !== 3;
    el.ctlSettings.hidden = n !== 4;

    if (n === 2) viewer.setHandler(cropHandler);
    else if (n === 3) viewer.setHandler(calibHandler);
    else if (n === 4) viewer.setHandler(reviewHandler);

    if (n === 2) updateCropInfo();
    if (n === 3) updateCalibUI(false);
    updateHint();

    // Canvas baru kelihatan: kira semula saiz selepas susun atur
    requestAnimationFrame(function () { viewer.resize(); viewer.render(); });
    window.scrollTo(0, 0);
  }

  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target.closest('[data-go]') : null;
    if (!t) return;
    var n = +t.getAttribute('data-go');
    if (n >= 2 && !state.src) n = 1;
    setStep(n);
  });

  function updateHint() {
    var h = '';
    if (state.step === 2) {
      h = state.drawMode ? 'Seret untuk lukis kotak baru' : 'Seret penjuru atau tepi kotak';
    } else if (state.step === 3) {
      var a = state.calib.active;
      h = state.calib.auto ? 'Harga dibaca automatik. Semak, atau seret garisan.' : 'Ketik untuk letak P' + (a + 1);
    }
    el.hint.textContent = h;
  }

  /* ---------- Muat gambar ---------- */
  function showUploadMsg(text, cls) {
    el.uploadMsg.textContent = text || '';
    el.uploadMsg.className = 'msg' + (cls ? ' ' + cls : '');
  }

  function loadBlob(blob) {
    if (!blob) return;
    if (blob.type && !/^image\//.test(blob.type)) {
      showUploadMsg('Fail ini bukan gambar. Pilih screenshot PNG atau JPG.', 'err');
      return;
    }
    showUploadMsg('Membuka gambar…');
    var url = URL.createObjectURL(blob);
    var img = new Image();
    img.onload = function () {
      try {
        useImage(img);
        showUploadMsg('');
      } catch (err) {
        showUploadMsg('Gambar tidak dapat diproses: ' + err.message, 'err');
      }
      URL.revokeObjectURL(url);
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      showUploadMsg('Gambar tidak dapat dibaca. Cuba simpan sebagai PNG atau JPG.', 'err');
    };
    img.src = url;
  }

  function useImage(img) {
    var w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) throw new Error('saiz gambar kosong');
    var k = Math.min(1, Math.sqrt(MAX_PIXELS / (w * h)));
    var W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
    var cv = document.createElement('canvas');
    cv.width = W; cv.height = H;
    var cx = cv.getContext('2d', { willReadFrequently: true });
    cx.drawImage(img, 0, 0, W, H);

    state.src = cv;
    state.W = W; state.H = H;
    state.imageData = cx.getImageData(0, 0, W, H);
    state.calib = newCalib();
    el.ptPrice[0].value = '';
    el.ptPrice[1].value = '';
    state.ocr = runOCR();
    applyAutoCalib();

    var lc = settings.lastCrop;
    var paneFound = state.ocr && state.ocr.axis;
    if (!paneFound && lc && lc.W === W && lc.H === H) {
      state.crop = C.clampRect({ x: lc.fx * W, y: lc.fy * H, w: lc.fw * W, h: lc.fh * H }, W, H);
      state.crop.source = 'terakhir';
    } else {
      state.crop = suggestCrop();
    }
    state.drawMode = false;
    el.cropDraw.classList.remove('on');

    viewer.setImage(cv, W, H);
    setStep(2);
  }

  function suggestCrop() {
    // Garisan paksi dijumpai: guna seluruh panel carta di sebelah kirinya
    // (atas dan bawah ikut panjang garisan paksi, elak garisan sempadan).
    var ax = state.ocr && state.ocr.axis;
    if (ax && ax.x > state.W * 0.4 && ax.bottom - ax.top > state.H * 0.3) {
      var inset = 4;
      var pane = C.clampRect({ x: 2, y: ax.top + inset, w: ax.x - 3 - 2 - 2, h: ax.bottom - ax.top - 2 * inset }, state.W, state.H);
      pane.source = 'panel';
      return pane;
    }
    var r = C.suggestChartArea(state.imageData);
    var out = C.clampRect(r, state.W, state.H);
    out.source = r.source;
    return out;
  }

  /* ---------- Bacaan harga automatik (OCR paksi) ---------- */
  var templates = null;

  function getTemplates() {
    if (templates) return templates;
    templates = AC.OCR.decodeTemplates(AC.DigitTemplates || []);
    try {
      templates = templates.concat(AC.OCR.buildFontTemplates(document));
    } catch (e) { /* fon peranti tidak tersedia: guna templat terbenam sahaja */ }
    return templates;
  }

  function runOCR() {
    try {
      var t0 = performance.now();
      var r = AC.OCR.readAxis(state.imageData, getTemplates());
      r.ms = Math.round(performance.now() - t0);
      return r;
    } catch (e) {
      return { ok: false, reason: 'Ralat semasa membaca paksi.', labels: [], inliers: [] };
    }
  }

  function applyAutoCalib() {
    var o = state.ocr;
    if (!o || !o.ok) return false;
    var a = o.inliers[0], b = o.inliers[o.inliers.length - 1];
    state.calib.pts = [{ y: a.y, price: a.text }, { y: b.y, price: b.text }];
    state.calib.active = 0;
    state.calib.auto = true;
    el.ptPrice[0].value = a.text;
    el.ptPrice[1].value = b.text;
    return true;
  }

  function updateAutoNote() {
    var o = state.ocr, n = el.calibAuto;
    n.hidden = !o;
    if (!o) return;
    if (o.ok && state.calib.auto) {
      n.className = 'auto-note';
      n.textContent = 'Harga dibaca automatik daripada paksi: ' + o.inliers.length + ' daripada ' +
        o.fit.total + ' label sepadan. Titik hijau pada paksi menunjukkan label yang dibaca. Semak dahulu, kemudian tekan Seterusnya.';
    } else if (o.ok) {
      n.className = 'auto-note';
      n.textContent = 'Kalibrasi telah diubah secara manual. Tekan "Baca paksi semula" untuk kembali kepada bacaan automatik.';
    } else {
      n.className = 'auto-note fail';
      n.textContent = (o.reason || 'Paksi tidak dapat dibaca.') + ' Sila tanda P1 dan P2 secara manual.';
    }
  }

  el.fileInput.addEventListener('change', function () {
    var f = el.fileInput.files && el.fileInput.files[0];
    if (f) loadBlob(f);
    el.fileInput.value = '';
  });

  // Seret dan lepas (komputer)
  ['dragenter', 'dragover'].forEach(function (ev) {
    el.dropzone.addEventListener(ev, function (e) { e.preventDefault(); el.dropzone.classList.add('over'); });
  });
  ['dragleave', 'drop'].forEach(function (ev) {
    el.dropzone.addEventListener(ev, function () { el.dropzone.classList.remove('over'); });
  });
  el.dropzone.addEventListener('drop', function (e) {
    e.preventDefault();
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) loadBlob(f);
  });

  // Tampal: Ctrl+V di mana-mana, atau kawasan tampal (iPhone)
  function imageFromClipboardEvent(e) {
    var items = e.clipboardData && e.clipboardData.items;
    if (!items) return null;
    for (var i = 0; i < items.length; i++) {
      if (items[i].kind === 'file' && /^image\//.test(items[i].type)) return items[i].getAsFile();
    }
    return null;
  }

  document.addEventListener('paste', function (e) {
    var blob = imageFromClipboardEvent(e);
    if (blob) {
      e.preventDefault();
      el.pasteZone.hidden = true;
      loadBlob(blob);
    } else if (e.target === el.pasteZone) {
      e.preventDefault();
      showUploadMsg('Clipboard tidak mengandungi gambar. Salin screenshot dahulu.', 'warn');
    }
  });

  el.pasteZone.addEventListener('input', function () {
    // Sesetengah pelayar memasukkan <img> terus: ambil sumbernya
    var im = el.pasteZone.querySelector('img');
    if (im && im.src) {
      fetchImageSrc(im.src);
    }
    el.pasteZone.innerHTML = 'Tekan lama di sini, kemudian pilih <b>Tampal</b>.';
  });

  function fetchImageSrc(src) {
    // Hanya data: atau blob: (setempat). Tiada permintaan rangkaian.
    if (!/^(data|blob):/.test(src)) {
      showUploadMsg('Gambar tidak dapat ditampal. Simpan screenshot dan pilih fail.', 'warn');
      return;
    }
    var img = new Image();
    img.onload = function () { try { useImage(img); } catch (e) { showUploadMsg(e.message, 'err'); } };
    img.src = src;
  }

  el.pasteBtn.addEventListener('click', function () {
    if (navigator.clipboard && navigator.clipboard.read) {
      navigator.clipboard.read().then(function (items) {
        for (var i = 0; i < items.length; i++) {
          var types = items[i].types || [];
          for (var j = 0; j < types.length; j++) {
            if (/^image\//.test(types[j])) {
              return items[i].getType(types[j]).then(loadBlob);
            }
          }
        }
        showUploadMsg('Clipboard tidak mengandungi gambar. Salin screenshot dahulu.', 'warn');
      }).catch(function () {
        showPasteZone();
      });
    } else {
      showPasteZone();
    }
  });

  function showPasteZone() {
    el.pasteZone.hidden = false;
    el.pasteZone.focus();
    showUploadMsg('Tekan lama pada kotak hijau, kemudian pilih Tampal.', '');
  }

  /* ---------- Lukisan bantu ---------- */
  function screenRect(r) {
    var p = viewer.toScreen({ x: r.x, y: r.y });
    return { x: p.x, y: p.y, w: r.w * viewer.scale, h: r.h * viewer.scale };
  }

  function pill(ctx, text, x, y, bg, fg, align) {
    ctx.font = '600 12px system-ui, -apple-system, Segoe UI, Roboto, sans-serif';
    var tw = ctx.measureText(text).width;
    var w = tw + 12, h = 20;
    var bx = align === 'right' ? x - w : x;
    var by = y - h / 2;
    ctx.fillStyle = bg;
    roundRect(ctx, bx, by, w, h, 6);
    ctx.fill();
    ctx.fillStyle = fg;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(text, bx + 6, y + 0.5);
    return { x: bx, y: by, w: w, h: h };
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function drawCropFrame(ctx, v, dimAlpha, handles) {
    if (!state.crop) return;
    var r = screenRect(state.crop);
    if (dimAlpha > 0) {
      ctx.fillStyle = 'rgba(0,0,0,' + dimAlpha + ')';
      ctx.beginPath();
      ctx.rect(0, 0, v.cssW, v.cssH);
      ctx.rect(r.x, r.y, r.w, r.h);
      ctx.fill('evenodd');
    }
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#22c55e';
    ctx.setLineDash(handles ? [] : [6, 4]);
    ctx.strokeRect(r.x, r.y, r.w, r.h);
    ctx.setLineDash([]);
    if (!handles) return;
    var hs = handlePoints(r);
    Object.keys(hs).forEach(function (k) {
      var p = hs[k];
      var corner = k.length === 2;
      ctx.beginPath();
      ctx.arc(p[0], p[1], corner ? 8 : 6, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#16a34a';
      ctx.stroke();
    });
    pill(ctx, state.crop.w + ' × ' + state.crop.h, r.x + 6, r.y + 16, 'rgba(22,163,74,.92)', '#fff');
  }

  function handlePoints(r) {
    var cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    return {
      nw: [r.x, r.y], ne: [r.x + r.w, r.y], sw: [r.x, r.y + r.h], se: [r.x + r.w, r.y + r.h],
      n: [cx, r.y], s: [cx, r.y + r.h], w: [r.x, cy], e: [r.x + r.w, cy]
    };
  }

  /* ---------- Langkah 2: kawasan carta ---------- */
  var CURSORS = {
    nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize',
    n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize',
    move: 'move', 'new': 'crosshair'
  };

  var cropHandler = {
    hitTest: function (sp) {
      if (state.drawMode) return { kind: 'new' };
      var r = screenRect(state.crop);
      var hs = handlePoints(r);
      var best = null, bestD = 26;
      Object.keys(hs).forEach(function (k) {
        var d = Math.hypot(sp.x - hs[k][0], sp.y - hs[k][1]);
        // utamakan penjuru
        if (k.length === 2) d -= 4;
        if (d < bestD) { bestD = d; best = k; }
      });
      if (best) return { kind: best };
      var E = 14;
      var inX = sp.x > r.x && sp.x < r.x + r.w, inY = sp.y > r.y && sp.y < r.y + r.h;
      if (inX && Math.abs(sp.y - r.y) < E) return { kind: 'n' };
      if (inX && Math.abs(sp.y - r.y - r.h) < E) return { kind: 's' };
      if (inY && Math.abs(sp.x - r.x) < E) return { kind: 'w' };
      if (inY && Math.abs(sp.x - r.x - r.w) < E) return { kind: 'e' };
      if (inX && inY) return { kind: 'move' };
      return null;
    },
    cursor: function (sp, ip) {
      var t = cropHandler.hitTest(sp, ip);
      return t ? CURSORS[t.kind] : 'grab';
    },
    dragStart: function () {
      state.dragOrig = { x: state.crop.x, y: state.crop.y, w: state.crop.w, h: state.crop.h };
    },
    dragMove: function (t, ip, start) {
      var o = state.dragOrig, W = state.W, H = state.H;
      var dx = ip.x - start.x, dy = ip.y - start.y;
      var x0 = o.x, y0 = o.y, x1 = o.x + o.w, y1 = o.y + o.h;
      if (t.kind === 'move') {
        var nx = clamp(o.x + dx, 0, W - o.w), ny = clamp(o.y + dy, 0, H - o.h);
        state.crop = { x: Math.round(nx), y: Math.round(ny), w: o.w, h: o.h, source: 'manual' };
        return;
      }
      if (t.kind === 'new') {
        x0 = start.x; y0 = start.y; x1 = ip.x; y1 = ip.y;
      } else {
        if (t.kind.indexOf('n') >= 0) y0 += dy;
        if (t.kind.indexOf('s') >= 0) y1 += dy;
        if (t.kind.indexOf('w') >= 0) x0 += dx;
        if (t.kind.indexOf('e') >= 0) x1 += dx;
      }
      var ax = clamp(Math.min(x0, x1), 0, W), bx = clamp(Math.max(x0, x1), 0, W);
      var ay = clamp(Math.min(y0, y1), 0, H), by = clamp(Math.max(y0, y1), 0, H);
      state.crop = {
        x: Math.round(ax), y: Math.round(ay),
        w: Math.max(1, Math.round(bx - ax)), h: Math.max(1, Math.round(by - ay)),
        source: 'manual'
      };
    },
    dragEnd: function (t) {
      if (state.crop.w < 20 || state.crop.h < 20) {
        var o = state.dragOrig;
        state.crop = { x: o.x, y: o.y, w: o.w, h: o.h, source: state.crop.source };
      }
      if (t && t.kind === 'new') {
        state.drawMode = false;
        el.cropDraw.classList.remove('on');
        updateHint();
      }
      saveCrop();
      updateCropInfo();
    },
    overlay: function (ctx, v) { drawCropFrame(ctx, v, 0.45, true); }
  };

  function saveCrop() {
    var r = state.crop;
    settings.lastCrop = { W: state.W, H: state.H, fx: r.x / state.W, fy: r.y / state.H, fw: r.w / state.W, fh: r.h / state.H };
    saveSettings();
  }

  var SOURCE_LABEL = { panel: 'panel carta dikesan daripada garisan paksi', auto: 'cadangan auto', lalai: 'kedudukan lalai', terakhir: 'sama seperti kali lepas', manual: 'dilaras', penuh: 'seluruh gambar' };

  function updateCropInfo() {
    if (!state.crop) return;
    var r = state.crop;
    var s = 'Kawasan: ' + r.w + ' × ' + r.h + ' px, bermula (' + r.x + ', ' + r.y + ')';
    if (SOURCE_LABEL[r.source]) s += ' · ' + SOURCE_LABEL[r.source];
    if (r.source === 'lalai') s += '. Pengesanan automatik tidak pasti, sila laraskan.';
    el.cropInfo.textContent = s;
  }

  $('cropAuto').addEventListener('click', function () {
    state.crop = suggestCrop();
    saveCrop();
    updateCropInfo();
    viewer.render();
  });

  $('cropFull').addEventListener('click', function () {
    state.crop = { x: 0, y: 0, w: state.W, h: state.H, source: 'penuh' };
    saveCrop();
    updateCropInfo();
    viewer.render();
  });

  el.cropDraw.addEventListener('click', function () {
    state.drawMode = !state.drawMode;
    el.cropDraw.classList.toggle('on', state.drawMode);
    updateHint();
  });

  $('cropNext').addEventListener('click', function () {
    if (!state.crop || state.crop.w < 20 || state.crop.h < 20) {
      el.cropInfo.textContent = 'Kawasan terlalu kecil.';
      return;
    }
    state.drawMode = false;
    el.cropDraw.classList.remove('on');
    saveCrop();
    setStep(3);
  });

  /* ---------- Langkah 3: kalibrasi ---------- */
  var PT_COLOR = ['#2563eb', '#c026d3'];

  function currentCalib() {
    return C.validateCalibration(state.calib.pts.map(function (p) { return { y: p.y, price: p.price }; }));
  }

  var calibHandler = {
    hitTest: function (sp) {
      var best = null, bestD = 22;
      state.calib.pts.forEach(function (p, i) {
        if (p.y === null) return;
        var d = Math.abs(viewer.toScreen({ x: 0, y: p.y }).y - sp.y);
        if (d < bestD) { bestD = d; best = { i: i }; }
      });
      return best;
    },
    cursor: function (sp, ip) { return calibHandler.hitTest(sp, ip) ? 'ns-resize' : 'crosshair'; },
    dragStart: function (t) {
      state.calib.active = t.i;
      updateCalibUI(false);
    },
    dragMove: function (t, ip) {
      state.calib.auto = false;
      state.calib.pts[t.i].y = round1(clamp(ip.y, 0, state.H - 1));
      updateCalibUI(false);
    },
    dragEnd: function () { updateCalibUI(false); },
    tap: function (ip) {
      if (ip.x < 0 || ip.y < 0 || ip.x > state.W || ip.y > state.H) return;
      var a = state.calib.active;
      state.calib.auto = false;
      state.calib.pts[a].y = round1(clamp(ip.y, 0, state.H - 1));
      var other = 1 - a;
      if (state.calib.pts[other].y === null) state.calib.active = other;
      updateCalibUI(false);
    },
    overlay: function (ctx, v) {
      drawCropFrame(ctx, v, 0, false);
      drawOcrDots(ctx);
      var res = currentCalib();
      if (res.ok) drawCheckTicks(ctx, v, res.map);
      drawCalibLines(ctx, v, true);
    }
  };

  /* Titik hijau di sebelah kiri setiap label paksi yang dibaca dan dipersetujui. */
  function drawOcrDots(ctx) {
    var o = state.ocr;
    if (!o || !o.ok) return;
    o.inliers.forEach(function (L) {
      var p = viewer.toScreen({ x: L.box.x0, y: L.y });
      ctx.beginPath();
      ctx.arc(p.x - 6, p.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#16a34a';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#fff';
      ctx.stroke();
    });
  }

  function drawCalibLines(ctx, v, interactive) {
    var left = Math.max(0, viewer.toScreen({ x: 0, y: 0 }).x);
    var right = Math.min(v.cssW, viewer.toScreen({ x: state.W, y: 0 }).x);
    state.calib.pts.forEach(function (p, i) {
      if (p.y === null) return;
      var sy = viewer.toScreen({ x: 0, y: p.y }).y;
      var active = interactive && state.calib.active === i;
      ctx.lineWidth = active ? 5 : 4;
      ctx.strokeStyle = 'rgba(255,255,255,.85)';
      ctx.beginPath(); ctx.moveTo(left, sy); ctx.lineTo(right, sy); ctx.stroke();
      ctx.lineWidth = active ? 2 : 1.5;
      ctx.strokeStyle = PT_COLOR[i];
      ctx.beginPath(); ctx.moveTo(left, sy); ctx.lineTo(right, sy); ctx.stroke();

      var num = C.parsePrice(p.price);
      var label = 'P' + (i + 1) + ' · ' + (isFinite(num) ? String(num) : '?');
      pill(ctx, label, left + 8, sy - 14, PT_COLOR[i], '#fff');
      if (interactive) {
        var gx = right - 22;
        ctx.beginPath();
        ctx.arc(gx, sy, active ? 10 : 8, 0, Math.PI * 2);
        ctx.fillStyle = PT_COLOR[i];
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#fff';
        ctx.stroke();
        // anak panah atas/bawah pada pemegang
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.moveTo(gx, sy - 6); ctx.lineTo(gx - 3.5, sy - 2); ctx.lineTo(gx + 3.5, sy - 2); ctx.closePath();
        ctx.moveTo(gx, sy + 6); ctx.lineTo(gx - 3.5, sy + 2); ctx.lineTo(gx + 3.5, sy + 2); ctx.closePath();
        ctx.fill();
      }
    });
  }

  /* Tanda harga semakan di tepi kanan kawasan: bandingkan dengan paksi sebenar. */
  function drawCheckTicks(ctx, v, map) {
    var r = screenRect(state.crop);
    var top = map.priceAt(state.crop.y), bot = map.priceAt(state.crop.y + state.crop.h);
    var hi = Math.max(top, bot), lo = Math.min(top, bot);
    var count = Math.max(3, Math.floor(r.h / 48));
    var step = C.niceStep((hi - lo) / count);
    var dec = C.decimalsFor(step);
    var first = Math.ceil(lo / step) * step;
    var xr = r.x + r.w;
    // panjangkan hingga tepi gambar supaya melintasi label paksi sebenar
    var axisEnd = Math.min(v.cssW, viewer.toScreen({ x: state.W, y: 0 }).x);
    for (var p = first, guard = 0; p <= hi + 1e-9 && guard < 60; p += step, guard++) {
      var sy = viewer.toScreen({ x: 0, y: map.yAt(p) }).y;
      if (sy < -20 || sy > v.cssH + 20) continue;
      ctx.strokeStyle = 'rgba(245,158,11,.9)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(xr - 40, sy); ctx.lineTo(axisEnd, sy); ctx.stroke();
      ctx.setLineDash([]);
      pill(ctx, p.toFixed(dec), xr - 44, sy, 'rgba(120,72,0,.88)', '#fff', 'right');
    }
  }

  function updateCalibUI(showErrors) {
    var pts = state.calib.pts;
    var res = currentCalib();
    var map = res.ok ? res.map : null;
    var dec = map ? C.decimalsFor(Math.abs(map.perPixel)) : 2;

    var chips = el.ctlCalib.querySelectorAll('.chip');
    for (var i = 0; i < chips.length; i++) chips[i].classList.toggle('active', i === state.calib.active);

    pts.forEach(function (p, i) {
      el.ptY[i].textContent = p.y === null ? 'Belum ditanda' : 'y = ' + Math.round(p.y) + ' px';
      var bad = showErrors && !res.ok && res.field === i;
      el.ptPrice[i].classList.toggle('bad', bad && p.y !== null);
    });

    if (res.ok) {
      el.calibMsg.textContent = 'Kalibrasi sah.';
      el.calibMsg.className = 'msg ok';
      var top = map.priceAt(state.crop.y), bot = map.priceAt(state.crop.y + state.crop.h);
      el.calibCheck.textContent =
        'Semak: atas kawasan ≈ ' + C.formatPrice(top, dec) +
        ', bawah ≈ ' + C.formatPrice(bot, dec) +
        ', 1 piksel ≈ ' + Math.abs(map.perPixel).toPrecision(3) +
        '. Tanda oren di tepi kanan kotak sepatutnya sepadan dengan paksi harga.';
    } else {
      el.calibMsg.textContent = res.error;
      el.calibMsg.className = 'msg' + (showErrors ? ' err' : '');
      el.calibCheck.textContent = '';
    }
    updateAutoNote();
    updateHint();
    viewer.render();
  }

  $('calibAutoBtn').addEventListener('click', function () {
    if (!state.ocr) state.ocr = runOCR();
    if (!applyAutoCalib()) {
      state.ocr = runOCR();
      applyAutoCalib();
    }
    updateCalibUI(false);
  });

  $('calibClear').addEventListener('click', function () {
    state.calib = newCalib();
    el.ptPrice[0].value = '';
    el.ptPrice[1].value = '';
    updateCalibUI(false);
  });

  el.ctlCalib.addEventListener('click', function (e) {
    var b = e.target.closest ? e.target.closest('[data-select]') : null;
    if (!b) return;
    state.calib.active = +b.getAttribute('data-select');
    updateCalibUI(false);
  });

  el.ptPrice.forEach(function (inp, i) {
    inp.addEventListener('input', function () {
      state.calib.pts[i].price = inp.value;
      state.calib.auto = false;
      updateCalibUI(false);
    });
    inp.addEventListener('focus', function () {
      state.calib.active = i;
      updateCalibUI(false);
    });
  });

  $('calibNext').addEventListener('click', function () {
    var res = currentCalib();
    if (!res.ok) { updateCalibUI(true); return; }
    setStep(4);
  });

  /* ---------- Langkah 4: tetapan ---------- */
  var reviewHandler = {
    overlay: function (ctx, v) {
      drawCropFrame(ctx, v, 0.35, false);
      drawCalibLines(ctx, v, false);
    }
  };

  function initSettingsForm() {
    el.pairIn.value = settings.pair || '';
    el.tfIn.value = settings.tf;
    el.chartThemeIn.value = settings.chartTheme;
    el.colorModeIn.value = settings.colorMode;
    el.upColorIn.value = settings.upColor;
    el.downColorIn.value = settings.downColor;
    el.colorRow.hidden = settings.colorMode !== 'manual';
  }

  function readSettingsForm() {
    settings.pair = el.pairIn.value.trim().toUpperCase().slice(0, 20);
    settings.tf = el.tfIn.value;
    settings.chartTheme = el.chartThemeIn.value;
    settings.colorMode = el.colorModeIn.value;
    settings.upColor = el.upColorIn.value;
    settings.downColor = el.downColorIn.value;
    el.colorRow.hidden = settings.colorMode !== 'manual';
    saveSettings();
  }

  [el.pairIn, el.tfIn, el.chartThemeIn, el.colorModeIn, el.upColorIn, el.downColorIn].forEach(function (inp) {
    inp.addEventListener('change', readSettingsForm);
  });

  $('analyzeBtn').addEventListener('click', function () {
    readSettingsForm();
    var res = currentCalib();
    if (!res.ok) {
      el.settingsMsg.textContent = 'Kalibrasi belum lengkap: ' + res.error;
      el.settingsMsg.className = 'msg err';
      return;
    }
    if (settings.colorMode === 'manual' && settings.upColor.toLowerCase() === settings.downColor.toLowerCase()) {
      el.settingsMsg.textContent = 'Warna candle naik dan turun tidak boleh sama.';
      el.settingsMsg.className = 'msg err';
      return;
    }
    el.settingsMsg.textContent = '';
    runAnalysis(res.map);
  });

  /* ---------- Hasil (Fasa 1: ringkasan input sahaja) ---------- */

  function runAnalysis(map) {
    var r = state.crop;
    var t0 = performance.now();
    var det = AC.Detect.detectCandles(state.imageData, r, {
      map: map,
      colorMode: settings.colorMode,
      upColor: settings.upColor,
      downColor: settings.downColor,
      theme: settings.chartTheme
    });
    det.ms = Math.round(performance.now() - t0);
    state.det = det;
    state.map = map;
    renderResult();
    setStep(5);
  }

  function renderResult() {
    var det = state.det, map = state.map, r = state.crop;
    var rc = el.resultCanvas;
    rc.width = r.w; rc.height = r.h;
    var cx = rc.getContext('2d');
    cx.drawImage(state.src, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
    el.debugIn.checked = !!settings.debug;
    if (settings.debug && det.ok) AC.Draw.drawDebug(cx, det, { x: r.x, y: r.y });

    var dec = C.decimalsFor(Math.abs(map.perPixel));
    var box = el.resultText;
    box.innerHTML = '';

    if (!det.ok) {
      box.appendChild(para('msg err', det.reason || 'Candle tidak dapat dikesan.'));
      box.appendChild(para('info', 'Cuba laraskan kawasan carta, atau pilih warna candle secara manual dalam Tetapan.'));
      return;
    }

    var nUp = det.candles.filter(function (c) { return c.arah === 'naik'; }).length;
    var rows = [
      ['Pasangan', (settings.pair || '-') + ' · ' + settings.tf],
      ['Candle dikesan', det.candles.length + ' (naik ' + nUp + ', turun ' + (det.candles.length - nUp) + ')'],
      ['Warna candle', null],
      ['Tema dikesan', det.theme === 'dark' ? 'Gelap' : 'Cerah'],
      ['Saiz candle', 'lebar ' + det.width + ' px, jarak ' + det.pitch + ' px'],
      ['Kalibrasi', state.calib.auto
        ? 'Automatik (' + state.ocr.inliers.length + ' label paksi)'
        : 'Manual'],
      ['Masa', det.ms + ' ms']
    ];
    var dl = document.createElement('dl');
    rows.forEach(function (row) {
      var dt = document.createElement('dt'); dt.textContent = row[0];
      var dd = document.createElement('dd');
      if (row[1] === null) {
        dd.appendChild(swatch(det.colors.up, 'naik'));
        if (det.colors.down) dd.appendChild(swatch(det.colors.down, 'turun'));
        dd.appendChild(document.createTextNode(settings.colorMode === 'manual' ? ' (manual)' : ' (automatik)'));
      } else {
        dd.textContent = row[1];
      }
      dl.appendChild(dt); dl.appendChild(dd);
    });
    box.appendChild(dl);

    det.warnings.forEach(function (w) { box.appendChild(para('msg warn', w)); });

    // Jadual candle terkini
    var h3 = document.createElement('h3');
    h3.textContent = 'Candle terkini';
    box.appendChild(h3);
    box.appendChild(para('info', 'Bandingkan candle terakhir dengan nilai OHLC di penjuru atas carta MT5 / TradingView.'));
    var tbl = document.createElement('table');
    tbl.className = 'ohlc';
    var head = document.createElement('tr');
    ['#', 'Open', 'High', 'Low', 'Close', ''].forEach(function (t) {
      var th = document.createElement('th'); th.textContent = t; head.appendChild(th);
    });
    tbl.appendChild(head);
    var n = det.candles.length;
    for (var i = n - 1; i >= Math.max(0, n - 12); i--) {
      var c = det.candles[i];
      var tr = document.createElement('tr');
      [String(i + 1), c.open, c.high, c.low, c.close].forEach(function (v, j) {
        var td = document.createElement('td');
        td.textContent = j === 0 ? v : C.formatPrice(v, dec);
        tr.appendChild(td);
      });
      var td = document.createElement('td');
      td.className = c.arah === 'naik' ? 'up' : 'down';
      td.textContent = c.arah === 'naik' ? '▲' : '▼';
      tr.appendChild(td);
      tbl.appendChild(tr);
    }
    var wrap = document.createElement('div');
    wrap.className = 'table-wrap';
    wrap.appendChild(tbl);
    box.appendChild(wrap);

    box.appendChild(para('info', 'Fasa 2: candle dikesan. Analisis struktur pasaran akan ditambah dalam Fasa 3.'));
  }

  function para(cls, text) {
    var p = document.createElement('p');
    p.className = cls;
    p.textContent = text;
    return p;
  }

  function swatch(hex, label) {
    var s = document.createElement('span');
    s.className = 'sw';
    var i = document.createElement('i');
    i.style.background = hex;
    s.appendChild(i);
    s.appendChild(document.createTextNode(label + ' ' + hex));
    return s;
  }

  el.debugIn.addEventListener('change', function () {
    settings.debug = el.debugIn.checked;
    saveSettings();
    if (state.det) renderResult();
  });

  $('newImageBtn').addEventListener('click', function () { setStep(1); });

  /* ---------- Butang zum ---------- */
  $('zoomIn').addEventListener('click', function () { viewer.zoomCenter(1.4); });
  $('zoomOut').addEventListener('click', function () { viewer.zoomCenter(1 / 1.4); });
  $('zoomFit').addEventListener('click', function () { viewer.fit(); });

  /* ---------- Utiliti ---------- */
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function round1(v) { return Math.round(v * 10) / 10; }

  /* ---------- Mula ---------- */
  applyTheme();
  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    if (mq.addEventListener) mq.addEventListener('change', applyTheme);
  }
  initSettingsForm();
  setStep(1);

  // Untuk ujian automatik / konsol
  AC._state = state;
  AC._viewer = viewer;
  AC._settings = settings;
})();
