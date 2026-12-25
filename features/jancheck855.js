/*
 * JANマスター(855)の保存のときの確かめ(2026-12-25 江崎さん「チェックを作る」)
 *
 * 先方からもらった JAN(OEM など)を企画の担当者が手で登録するので、まちがいをその場で止める。
 *  - JAN が13桁の数字か / 最後の数字(チェックデジット)が合うか
 *  - BCR が発番に使う企業コード(使用中・予備)の番号でないか(手で入れると、次の発番がその後ろへ飛ぶ)
 *  - 商品名・税込価格が空でないか
 * 直すとき(編集)は、変えた欄だけを確かめる(昔の登録や欠番の行を、ほかの欄の直しのときに止めない)。
 * 進捗表の「JANを発番」や承認(API)からの書き込みには掛からない。表の形の一覧(プラグイン)への直接入力とスマホの画面も止められない。
 * 企業コードの一覧はサーバー(fuku_api の jan_bands_level。保存ずみの数だけで答え、キントーンは読まない)から取る。
 * 取れないときは保存を止めず、本人に確かめてもらう。
 */
(function (root) {
  'use strict';
  var JAN = 'パックJAN', NAME = '商品名', TAX = '税込価格', PZ = 'プライズコード', HJ = 'ハウスJAN';

  function val(rec, f) { var v = rec && rec[f] && rec[f].value; return v == null ? '' : String(v).trim(); }
  function pick(rec) { var o = {}; [JAN, NAME, TAX, PZ, HJ].forEach(function (f) { o[f] = val(rec, f); }); return o; }
  function digitOk(j) {
    var s = 0;
    for (var i = 0; i < 12; i++) s += Number(j[i]) * (i % 2 ? 3 : 1);
    return (10 - s % 10) % 10 === Number(j[12]);
  }

  // now: 保存しようとしている値 / old: 直す前の値(新しい登録は null) / own: 発番に使う企業コードの並び(取れなければ null)
  // 戻り値 { errors: {欄: 文}, ask: true=自社の番号か確かめられなかった }
  function check(now, old, own) {
    var errors = {}, ask = false, j = now[JAN];
    var changed = function (f) { return !old || now[f] !== old[f]; };
    if (changed(JAN)) {
      if (!j) {
        // プライズコード・ハウスJAN だけの登録は、JAN が空でよい
        if (old ? old[JAN] : !now[PZ] && !now[HJ]) errors[JAN] = 'JAN が空です。先方からもらった13桁の番号を入れてください';
      } else if (!/^[0-9]{13}$/.test(j)) {
        errors[JAN] = 'JAN は13桁の数字です' + (/^[0-9]+$/.test(j) ? '(今は' + j.length + '桁)' : '') + '。先方の資料からコピーして貼ってください';
      } else if (!digitOk(j)) {
        errors[JAN] = 'JAN の最後の数字が合いません。どこかの数字を打ち間違えています。先方の資料と見くらべてください';
      } else if (!own) {
        ask = true;
      } else if (own.some(function (p) { return p && j.indexOf(p) === 0; })) {
        errors[JAN] = 'BCR の番号です。手では登録しません。進捗表の「作る → JANを発番」を使ってください';
      }
    }
    if (changed(NAME) && !now[NAME]) errors[NAME] = '商品名が空です。進捗表からコピーして貼ってください';
    // 税込は JAN のある商品だけ必須(プライズコードだけの登録は空のことがある)
    if (j && changed(TAX) && !(Number(now[TAX]) > 0)) errors[TAX] = '税込価格が空か0円です。進捗表と同じ金額を入れてください';
    return { errors: errors, ask: ask };
  }

  if (typeof module !== 'undefined' && module.exports) { module.exports = { check: check, pick: pick, digitOk: digitOk }; return; }
  if (!root.BCR_MADO) return;

  var API = 'https://us-central1-event-goods-database.cloudfunctions.net/fuku_api';
  var own = null, asking = null, before = {};

  function bands() {
    if (own) return Promise.resolve(own);
    if (asking) return asking;
    var key = (root.BCR_MADO.config || {}).key || '';
    if (!key) return Promise.resolve(null);
    var ctl = new AbortController(), t = setTimeout(function () { ctl.abort(); }, 8000);
    asking = fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Fuku-Key': key }, body: JSON.stringify({ action: 'jan_bands_level' }), signal: ctl.signal })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
      .then(function (d) {
        var ps = (d.bands || []).map(function (b) { return String(b.prefix || ''); }).filter(Boolean);
        own = ps.length ? ps : null;            // 1つも無いのはおかしいので、取れなかったのと同じに扱う
        return own;
      })
      .catch(function () { return null; })
      .then(function (r) { clearTimeout(t); asking = null; return r; });
    return asking;
  }

  function submit(ev) {
    var isNew = ev.type === 'app.record.create.submit';
    var old = isNew ? null : before[String(ev.recordId)];
    if (!isNew && !old) return ev;               // 直す前の値が分からないときは止めない
    var now = pick(ev.record);
    var done = function (ps) {
      var r = check(now, old, ps), fs = Object.keys(r.errors);
      if (fs.length) {
        fs.forEach(function (f) { if (ev.record[f]) ev.record[f].error = r.errors[f]; });
        ev.error = '保存できません。' + fs.map(function (f) { return r.errors[f]; }).join(' / ');
      } else if (r.ask && !root.confirm('BCR の番号かどうかを確かめられませんでした。\n先方からもらった JAN なら「OK」で保存します。BCR の番号なら「キャンセル」を押し、進捗表の「JANを発番」を使ってください。')) {
        ev.error = '保存をやめました';
      }
      return ev;
    };
    if (old && now[JAN] === old[JAN]) return done(null);   // JAN を変えていなければ、企業コードは要らない
    return bands().then(done);
  }

  var on = false;
  function listen() {
    if (on) return; on = true;
    root.kintone.events.on(['app.record.create.submit', 'app.record.edit.submit', 'app.record.index.edit.submit'], submit);
  }
  function editing(ev) { before[String(ev.recordId)] = pick(ev.record); listen(); bands(); }
  root.BCR_MADO.feature('jancheck855', {
    'app.record.create.show': function () { listen(); bands(); },
    'app.record.edit.show': editing,
    'app.record.index.edit.show': editing
  });
})(typeof window !== 'undefined' ? window : this);
