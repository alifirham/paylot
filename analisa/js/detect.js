/*
 * detect.js: Fasa 2: kesan candle daripada piksel.
 * Belum dilaksanakan. Akan diisi dalam fasa berkenaan.
 */
(function (root) {
  'use strict';

  var Detect = {
    ready: false
  };

  if (typeof module === 'object' && module.exports) module.exports = Detect;
  else (root.AC = root.AC || {}).Detect = Detect;
})(typeof self !== 'undefined' ? self : this);
