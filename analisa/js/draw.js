/*
 * draw.js: Fasa 4: lukis tandaan di atas gambar.
 * Belum dilaksanakan. Akan diisi dalam fasa berkenaan.
 */
(function (root) {
  'use strict';

  var Draw = {
    ready: false
  };

  if (typeof module === 'object' && module.exports) module.exports = Draw;
  else (root.AC = root.AC || {}).Draw = Draw;
})(typeof self !== 'undefined' ? self : this);
