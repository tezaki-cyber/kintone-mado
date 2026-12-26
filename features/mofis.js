/*
 * もふぃすの入口(2026-12-26)
 * キントーンの上の黒い帯(☆の右)と、進捗表の表の画面の左上に、家のアイコンを出す。押すと、新しいタブで もふぃすの入口を開く。
 *  - だれをどこへ送るか(制作 / 企画のボード・登録のない人)は、開いた先が名簿を見て決める。ここでは人を見分けない
 *  - キントーンの API は呼ばない。レコードも変えない
 *  - 帯や表の作りが変わって、付ける場所が見つからないときは、何も出さない
 */
(function (root) {
  'use strict';
  var URL = 'https://bushiroad-int-seisaku-prod.web.app/mofis.html', ID = 'bcr-mofis-open';
  var MARK = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="170 236 954 730" aria-hidden="true"><path fill="#FC9512" fill-rule="evenodd" d="M836.5 957L308.4 957L297.5 955.1C260.8 947.9 227.3 913.5 227.3 874.6L227.3 670.5C217.2 665.8 207.5 660.9 199.7 652.8C171.4 623.5 173.9 575.5 202.3 547.2L465.3 284.1C473.4 276.1 480.5 267.5 490.1 261C518 242.2 555.1 244.2 581.7 264.3C593.6 273.3 603.4 285.2 613.8 295.8L655.2 337.8L849.3 534C852.6 537.3 855.4 542.3 857.9 546.3C878.4 578.9 875.6 623.5 848.7 651.7C840.9 659.8 831.3 665.2 821.4 670.3L821.4 843.8C904.4 838.2 952.9 758 938.9 679.6C935.5 660.5 928 643.6 918.5 626.9C926.2 631.2 933.6 636.4 941.6 640.3C975.1 656.8 1016.1 654.7 1045.9 631.4C1029.9 639.7 1013.2 646.4 995.1 648C988.5 648.5 981.9 648 975.5 647.1C958.7 644.7 942.7 640.2 928.3 630.6L918 621.6C883.1 590.6 871.8 538.6 892.8 496.4C927 427.9 1018.7 418.3 1068.1 475.6C1083.2 493.2 1086.6 511.8 1093.1 532.8C1093.9 532.7 1093.9 530.9 1094.6 531C1095.6 531.2 1099.8 543.8 1100.3 545.6C1117.9 598.8 1119.2 657.9 1106.9 712.5C1083.1 818.5 1005.2 912.4 900.3 945.3C880.3 951.6 857.6 957 836.5 957ZM494.4 624.8L494.4 556.8C494.4 542.6 480.7 530.4 466.9 530.4L410.9 530.4C398.3 530.4 384.4 543.2 384.4 556.1L384.4 624.1C384.4 640.8 400.4 651.1 415.6 651.1L467.6 651.1C480.8 651.1 494.4 638.1 494.4 624.8ZM673.2 624.6L673.2 556.5C673.2 542.1 658.7 530.4 645.1 530.4L589 530.4C573.3 530.4 562.6 545.8 562.6 560.2L562.6 624.3C562.6 638 577.2 651.1 590.4 651.1L646.5 651.1C659.8 651.1 673.2 637.8 673.2 624.6ZM469.6 828.1C483 828.1 494.5 813.2 494.5 801L494.5 732.9C494.5 719.8 479.2 708.1 467.1 708.1L411 708.1C396.6 708.1 384.3 721 384.3 735.2L384.3 803.2C384.3 817.7 400.8 828.1 413.6 828.1L469.6 828.1ZM673.2 801.2L673.2 733.2C673.2 718.5 657.8 708 644.5 708L588.5 708C572.7 708 562.6 724.4 562.6 738.4L562.6 802.3C562.6 816.5 578.1 828.2 591.1 828.2L647.1 828.2C660.7 828.2 673.2 814.2 673.2 801.2Z"/><circle cx="987.2" cy="542.8" r="107.7" fill="#0897EF"/></svg>';

  function link(D, w, css) {
    var a = D.createElement('a');
    a.id = ID; a.href = URL; a.target = '_blank'; a.rel = 'noopener noreferrer';
    a.title = 'もふぃすを開く'; a.setAttribute('aria-label', 'もふぃすを開く');
    a.style.cssText = css; a.innerHTML = MARK;
    a.firstChild.style.cssText = 'display:block;width:' + w + 'px;height:auto';
    return a;
  }
  // キントーンの帯: ☆(ブックマーク)のボタンの入っている li の次に、li を1つ足す
  function onBar(D) {
    if (D.getElementById(ID)) return true;
    var b = D.querySelector('[data-testid="header-global-navigation-bookmark-button"]'), li = b && b.closest('li');
    if (!li) return false;
    var n = D.createElement('li');
    n.appendChild(link(D, 30, 'display:flex;align-items:center;justify-content:center;width:48px;height:48px'));
    li.parentNode.insertBefore(n, li.nextSibling);
    return true;
  }
  // 進捗表の表の画面(全面に出る枠の中): いちばん上の帯の左端
  function onSheet(D) {
    var f = D.getElementById('progress-sheet'), S;
    try { S = f && f.contentDocument; } catch (e) { return false; }
    var bar = S && S.getElementById('bar');
    if (!bar) return false;
    if (!S.getElementById(ID)) bar.insertBefore(link(S, 26, 'display:flex;align-items:center;flex:none;margin-right:2px'), bar.firstChild);
    return true;
  }
  // 帯も表も、あとから描かれるので、20秒まで待って付ける
  var timer = 0;
  function show() {
    var left = 40;
    clearInterval(timer);
    var step = function () {
      var bar = onBar(document), sheet = onSheet(document);
      left -= 1;
      if ((bar && sheet) || left <= 0) clearInterval(timer);
    };
    timer = setInterval(step, 500); step();
  }
  if (root.BCR_MADO) root.BCR_MADO.feature('mofis', { 'app.record.index.show': show, 'app.record.detail.show': show, 'app.record.create.show': show, 'app.record.edit.show': show });
  if (typeof module === 'object' && module.exports) module.exports = { onBar: onBar, onSheet: onSheet, URL: URL };
})(typeof window === 'object' ? window : globalThis);
