/*
 * JANマスター(855)の「修正履歴」を、人の手で書き換えられないようにする
 *
 * 修正履歴(サブテーブル)は、進捗表の「マ」の印から承認したときに、承認した人のログインのまま書く記録。
 * キントーンはテーブルに項目ごとの権限を付けられないので、追加・編集の画面ではテーブルごと隠す。
 * 詳細の画面では見える(読むだけ)。読めない・壊れているときは黙る。
 * スマホの画面とAPIからの書き込みは止められない(ふだんの使い方では起きない)。
 */
(function () {
  'use strict';
  if (!window.BCR_MADO) return;
  function hide() {
    try { kintone.app.record.setFieldShown('修正履歴', false); } catch (e) { /* 何もしない */ }
  }
  window.BCR_MADO.feature('rireki855', {
    'app.record.create.show': hide,
    'app.record.edit.show': hide
  });
})();
