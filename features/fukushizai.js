/*
 * 副資材・カートンの自動生成(キントーン BCR_進捗表・BCR_商品管理表 用)
 *
 * 一覧「副資材・カートン」を開いたときだけ、上に「副資材・カートンを作る」ボタンを1つ出す。ほかの一覧・画面では何もしない。
 * 作る種類・履歴・製造先と原産国の対応表は、すべてこのボタンのポップアップの中に置く(キントーンのメニューを増やさない)。
 * 進捗表(商品管理表)・JANマスター・製造先マスタは「読むだけ」。キントーンには何も書き込まない。
 *
 * 流れ: 0 商品を選ぶ → 1 中身を確かめる → 2 できあがりを見る(下書き) → 3 確定
 * 生成はサーバー(CONFIG.api)がする。JAN のずれ検知とバーコードの読み直し確認もサーバー側。
 */
(function () {
  'use strict';
  var MADO = window.BCR_MADO || null;          // 窓口(mado.js)。合言葉は窓口の設定(mado-config.js)から受け取る
  var CONFIG = Object.assign({
    api: 'https://us-central1-event-goods-database.cloudfunctions.net/fuku_api',   // 生成サーバーの入口
    key: MADO && MADO.config.key || '',         // サーバーの合言葉(このファイルには書かない)
    view: '副資材・カートン',    // このボタンを出す一覧の名前
    appMaster: 855,             // BCR_JAN/プライズコード(JANマスター)
    appSeizo: 854               // BCR_製造先マスタ
  }, MADO && MADO.config.fukushizai || {}, window.FUKU_CONFIG || {});
  // 読む項目はアプリごとに違う。進捗表(867)は税込価格・入数の項目がないので、価格は JANマスターから、入数は計算か部決表から入る。
  // 進捗表のスプレッドシート由来の行は「シート_」の項目に入っているので、空のときはそちらを見る(alt)。
  var APP = 0; try { APP = kintone.app.getId(); } catch (e) { /* 単体の試験 */ }
  var SOURCES = {
    852: { label: '商品管理表', f: { name: '商品名', jan: 'JANコード', price: '税込価格', cat: '商品カテゴリ', seizo: '製造先', box: 'BOX入数', carton: 'カートン入数', hanro: '販路' }, alt: {}, base: '' },
    867: { label: '進捗表', f: { name: '商品名', jan: 'JANコード', price: '', cat: '商品カテゴリ', seizo: '製造工場', box: '', carton: '', hanro: '販路' },
           alt: { name: 'シート_商品名', jan: 'シート_JAN', price: 'シート_税込', seizo: 'シート_製造先', box: 'シート_BOX入数', carton: 'シート_入り数', hanro: 'シート_販路', holder: 'シート_権利元', tab: 'シート_進捗タブ', prize: 'シート_プライズコード', kinds: 'シート_種類', assort: 'シート_アソート相談' }, base: '商品名 != ""' }
  };
  var SRC = SOURCES[APP] || SOURCES[852];
  var F = SRC.f;
  var KIND = { carton: 'カートンマーク', sticker: '副資材(裏貼りシール)' };
  var NUM = { perBag: 1, bags: 1, kinds: 1, qty: 1 };

  var root, products = [], items = [], master = {}, countries = [], kinds = {}, step = 0, draft = null, pickFilter = '', picked = {}, seizoNames = null, skipped = 0, titles = [], titlesAt = '', stat = {}, gotAi = {}, fileBase = '', onChange = null, stMats = {}, stGeneric = {}, cautions = [], cautionPicks = {}, sheetOn = true;

  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var $ = function (s) { return root.querySelector(s); };
  var $$ = function (s) { return Array.prototype.slice.call(root.querySelectorAll(s)); };
  var val = function (rec, code) { return code && rec[code] && rec[code].value != null ? String(rec[code].value) : ''; };
  var READ = ['$id'].concat(Object.keys(SRC.f).map(function (k) { return SRC.f[k]; }), Object.keys(SRC.alt).map(function (k) { return SRC.alt[k]; })).filter(Boolean);
  var digits = function (v) { return String(v).normalize('NFKC').replace(/[^0-9.]/g, ''); };   // 「¥1,650」→ 1650
  // プライズ・ちゃむりぃのタブは JAN の列が無く「プライズコード」に JAN(4570…)が入っている(2026-11-25)。13桁で最後の数字が合うときだけ JAN として使う
  function prizeJan(v) {
    var c = String(v || '').normalize('NFKC').replace(/[^0-9]/g, '');
    if (!/^[0-9]{13}$/.test(c)) return '';
    var t = 0; for (var i = 0; i < 12; i++) t += +c[i] * (i % 2 ? 3 : 1);
    return (10 - t % 10) % 10 === +c[12] ? c : '';
  }
  function toProduct(r) {
    var pick = function (k) { return val(r, SRC.f[k]).trim() || val(r, SRC.alt[k]).trim(); };
    var sheet = !val(r, SRC.f.name).trim() && !!val(r, SRC.alt.name).trim();   // スプレッドシート由来の行
    return { id: +r.$id.value, name: pick('name'), jan: pick('jan').normalize('NFKC').replace(/[^0-9]/g, '') || prizeJan(pick('prize')), priceIn: digits(pick('price')), category: val(r, F.cat),
             seizo: pick('seizo').normalize('NFKC'), box: digits(pick('box')), carton: /^[0-9,]+$/.test(pick('carton').normalize('NFKC')) ? digits(pick('carton')) : '',
             hanro: pick('hanro') || (sheet ? (pick('tab') === 'カプセル' ? 'カプセル' : '一般') : ''), holder: pick('holder'),
             // プライズコード(BCR000123PZ)の商品は、プライズのカートン(Code39・アミューズメント専用景品)で作る(2026-12-03)。種類・アソートの内訳もカートンに入る
             prize: /^BCR\d{6}PZ$/.test(pick('prize').normalize('NFKC').trim().toUpperCase()) ? pick('prize').normalize('NFKC').trim().toUpperCase() : '', kinds: pick('kinds'), assort: pick('assort') };   // シート由来で販路が空の行は、進捗表のタブ(シート_進捗タブ)が「カプセル」ならカプセル
  }
  var canMake = function (p) { return !!(p.jan || p.prize); };   // JAN かプライズコードがあれば作れる
  var isInt = function (v) { v = String(v).trim().normalize('NFKC'); return /^[0-9]+$/.test(v) && +v > 0; };
  var chunk = function (a, n) { var o = []; for (var i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; };

  function call(action, body) {
    var user = ''; try { user = kintone.getLoginUser().name; } catch (e) { /* 名前が取れなくても作れる */ }
    return fetch(CONFIG.api, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Fuku-Key': CONFIG.key },
      body: JSON.stringify(Object.assign({ action: action, user: user }, body))
    }).then(function (r) {
      return r.json().catch(function () { throw new Error('サーバーから返事がありません(' + r.status + ')'); })
        .then(function (j) { if (!r.ok || j.error) throw new Error(j.error || ('エラー ' + r.status)); return j; });
    });
  }
  function kget(app, query, fields) {   // キントーンを読む(ログイン中の人の権限)。500件ずつ
    var out = [];
    function page(offset) {
      return kintone.api(kintone.api.url('/k/v1/records', true), 'GET', { app: app, query: (query ? query + ' ' : '') + 'limit 500 offset ' + offset, fields: fields })
        .then(function (r) { out = out.concat(r.records); return r.records.length === 500 && offset < 9500 ? page(offset + 500) : out; });
    }
    return page(0);
  }

  // ---------- 見た目(このポップアップの中だけに効く) ----------
  var CSS = [
    '#fk-root{position:fixed;inset:0;background:rgba(0,0,0,.45);display:none;align-items:flex-start;justify-content:center;overflow:auto;padding:24px 12px;z-index:100001;font-family:"Meiryo","Hiragino Kaku Gothic ProN",sans-serif;color:#333;font-size:14px;line-height:1.5}',
    '#fk-root.on{display:flex}',
    '#fk-root *{box-sizing:border-box}',
    '#fk-root .pop{background:#fff;width:min(980px,100%);border-radius:8px;box-shadow:0 10px 40px rgba(0,0,0,.3)}',
    '#fk-root h2{margin:0;padding:14px 20px;border-bottom:1px solid #e3e7e8;font-size:17px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}',
    '#fk-root .steps{display:flex;gap:6px;font-size:12px;font-weight:normal;color:#999}',
    '#fk-root .steps span{padding:2px 10px;border-radius:10px;background:#eef0f1}',
    '#fk-root .steps span.on{background:#2a8fd6;color:#fff;font-weight:bold}',
    '#fk-root button{font:inherit;border-radius:4px;padding:8px 16px;cursor:pointer;border:1px solid #c8cdd0;background:#fff;color:#333}',
    '#fk-root button.primary{background:#2a8fd6;color:#fff;border-color:#2a8fd6;font-weight:bold}',
    '#fk-root button.small{padding:3px 10px;font-size:12px}',
    '#fk-root button:disabled{opacity:.45;cursor:not-allowed}',
    '#fk-root .x{margin-left:auto;border:none;font-size:20px;padding:0 6px}',
    '#fk-root .body{padding:14px 20px;max-height:66vh;overflow:auto}',
    '#fk-root .foot{padding:12px 20px;border-top:1px solid #e3e7e8;display:flex;gap:10px;align-items:center}',
    '#fk-root .msg{margin-right:auto;font-size:13px}',
    '#fk-root .msg.bad{color:#e74c3c}#fk-root .msg.good{color:#1e7e45}',
    '#fk-root table{width:100%;border-collapse:collapse}',
    '#fk-root td.num,#fk-root td:last-child{white-space:nowrap}','#fk-root th,#fk-root td{border-bottom:1px solid #e3e7e8;padding:7px 8px;text-align:left;vertical-align:middle;font-size:13px}',
    '#fk-root th{background:#f7f9fa;font-weight:normal;color:#666;font-size:12px;position:sticky;top:0}',
    '#fk-root tr.row{cursor:pointer}#fk-root tr.row:hover td{background:#f7fbff}',
    '#fk-root .num{font-family:Consolas,monospace}',
    '#fk-root .find{width:100%;font:inherit;padding:7px 10px;border:1px solid #cfd5d8;border-radius:4px;margin-bottom:10px}',
    '#fk-root .kinds{display:flex;gap:8px;align-items:center;margin-bottom:12px;flex-wrap:wrap}',
    '#fk-root .kinds .lab{color:#555;font-size:13px}',
    '#fk-root .kchip{border:2px solid #cfd5d8;border-radius:18px;padding:5px 14px;cursor:pointer;user-select:none;background:#fff}',
    '#fk-root .kchip.on{border-color:#2a8fd6;background:#eaf5fd;color:#1b6fa8;font-weight:bold}',
    '#fk-root .kchip.off{opacity:.45;cursor:not-allowed}',
    '#fk-root .kchip small{font-weight:normal;color:#888}',
    '#fk-root .bulk{display:flex;gap:8px;align-items:center;background:#f7f9fa;border:1px solid #e3e7e8;border-radius:6px;padding:8px 12px;margin-bottom:12px;font-size:13px;flex-wrap:wrap}',
    '#fk-root .bulk input{width:70px;font:inherit;padding:4px 6px;border:1px solid #cfd5d8;border-radius:3px}',
    '#fk-root .card{border:1px solid #e3e7e8;border-left:5px solid #cfd5d8;border-radius:6px;margin-bottom:10px}',
    '#fk-root .card.ready{border-left-color:#27ae60}#fk-root .card.todo{border-left-color:#f0b400}#fk-root .card.stopped{border-left-color:#e74c3c}',
    '#fk-root .ttl{padding:9px 12px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
    '#fk-root .ttl b{flex:1 1 300px}',
    '#fk-root .chip{font-weight:normal;font-size:11px;color:#555;background:#e9ecee;padding:2px 8px;border-radius:10px;white-space:nowrap}',
    '#fk-root .state{font-size:12px;padding:2px 10px;border-radius:10px;white-space:nowrap}',
    '#fk-root .ready .state{color:#1e7e45;background:#e6f6ec}#fk-root .todo .state{color:#8a5f00;background:#fff3cf}#fk-root .stopped .state{color:#fff;background:#e74c3c}',
    '#fk-root .rm{border:none;background:none;color:#999;font-size:12px;padding:2px 4px;text-decoration:underline}',
    '#fk-root .line{padding:0 12px 8px;font-size:12px;line-height:1.7}',
    '#fk-root .line.okline{color:#1e7e45}#fk-root .line.hist{color:#8a5f00}#fk-root .line.na{color:#888}',
    '#fk-root .guard{margin:0 12px 8px;padding:8px 10px;border-radius:6px;font-size:13px;line-height:1.7}',
    '#fk-root .guard.warn{border:2px solid #f0b400;background:#fffbea}#fk-root .guard.warn.done{border-color:#27ae60;background:#f2fbf5}',
    '#fk-root .guard.stop{border:2px solid #e74c3c;background:#fff1ef;color:#a5281b}',
    '#fk-root .guard .m{color:#666;font-size:12px}',
    '#fk-root .need{display:flex;gap:16px;align-items:flex-end;padding:2px 12px 10px;flex-wrap:wrap}',
    '#fk-root .need .f{display:flex;flex-direction:column;gap:3px}',
    '#fk-root .need .f>span{font-size:12px;color:#555}',
    '#fk-root .need input{width:90px;font:inherit;padding:6px 8px;border:1px solid #cfd5d8;border-radius:3px}',
    '#fk-root .need .f.wide input{width:280px}',
    '#fk-root .need .f.cr input{width:440px}','#fk-root .need .f.cr select{max-width:340px}','#fk-root .need input[readonly]{background:#f2f4f5;color:#333}',
    '#fk-root .line.crl{color:#1e7e45}#fk-root .line.crl.warn{color:#8a5f00}',
    '#fk-root .pic{display:flex;align-items:center;gap:8px}',
    '#fk-root .pic img{height:44px;max-width:120px;border:1px solid #cfd5d8;border-radius:3px;background:#fff;object-fit:contain}',
    '#fk-root .picbtn{display:inline-block;cursor:pointer;padding:6px 10px;border:1px solid #cfd5d8;border-radius:3px;background:#fff;font-size:13px}',
    '#fk-root .need select{font:inherit;padding:6px 8px;border:1px solid #cfd5d8;border-radius:3px}',
    '#fk-root .total{font-size:13px;padding-bottom:7px;color:#1b6fa8;font-weight:bold;min-width:110px}',
    '#fk-root .bad{border-color:#e74c3c !important;background:#fff6f5}',
    '#fk-root .mi{display:flex;gap:8px;align-items:center;flex-wrap:wrap}',
    '#fk-root .why,#fk-root .src{font-size:11px;color:#2c6e9b;background:#eef6fc;padding:3px 8px;border-radius:10px}',
    '#fk-root .mi.predicted .why{color:#8a5f00;background:#fff3cf}',
    '#fk-root .mi.predicted select{border-color:#f0b400;background:#fffbea}',
    '#fk-root details{margin:0 12px 10px}',
    '#fk-root summary{cursor:pointer;color:#2c6e9b;font-size:12px;padding:4px 0}',
    '#fk-root .grid{display:grid;grid-template-columns:140px 1fr 210px;gap:6px 10px;padding:8px 0 2px;align-items:start}',
    '#fk-root .grid label{color:#555;padding-top:6px;font-size:13px}',
    '#fk-root .grid label.req::after{content:" *";color:#e74c3c}',
    '#fk-root .grid input,#fk-root .grid select{width:100%;font:inherit;padding:5px 7px;border:1px solid #cfd5d8;border-radius:3px}',
    '#fk-root .grid input[readonly]{background:#f2f4f5;color:#555;font-family:Consolas,monospace}',
    '#fk-root .grid .src{margin-top:4px;justify-self:start}',
    '#fk-root .tbl{margin:4px 0 0;font-size:12px}#fk-root .tbl table{width:auto}#fk-root .tbl td{padding:4px 10px 4px 0;border:none}#fk-root .tbl select{font:inherit;font-size:12px;padding:2px 4px}',
    '#fk-root .res{display:grid;grid-template-columns:repeat(auto-fill,minmax(430px,1fr));gap:14px}',
    '#fk-root .pvbar{display:block;margin:0 0 10px;font-size:13px;cursor:pointer}','#fk-root .pvbar small{color:#888;margin-left:6px}',
    '#fk-root .pv{position:relative;cursor:zoom-in;user-select:none}','#fk-root .pv img{display:block}',
    '#fk-root .pvx{position:absolute;left:6px;top:12px;background:#fff;border:1px solid #c8cdd0;border-radius:4px;font-size:11px;padding:1px 7px;color:#555;pointer-events:none}','#fk-root .pvx:empty{display:none}',
    '#fk-root .pvh{position:absolute;right:6px;bottom:12px;background:rgba(0,0,0,.62);color:#fff;font-size:11px;padding:3px 10px;border-radius:12px;pointer-events:none}',
    '#fk-root .lens{display:none;position:absolute;width:240px;height:240px;border-radius:50%;border:2px solid #2a8fd6;box-shadow:0 4px 18px rgba(0,0,0,.35);background-color:#fff;background-repeat:no-repeat;pointer-events:none;z-index:3}',
    '#fk-root .fkv{display:none;position:fixed;inset:0;z-index:5;background:#2b2f33;flex-direction:column;color:#fff}','#fk-root .fkv.on{display:flex}',
    '#fk-root .vbar{display:flex;align-items:center;gap:12px;padding:8px 14px;background:#111;font-size:14px}','#fk-root .vbar b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '#fk-root .vbar button{background:transparent;color:#fff;border-color:rgba(255,255,255,.5);font-size:13px;padding:4px 12px}','#fk-root .vk{min-width:110px;text-align:center;font-size:13px}',
    '#fk-root .vstage{flex:1;position:relative;overflow:hidden;cursor:grab;user-select:none}','#fk-root .vstage.drag{cursor:grabbing}',
    '#fk-root .vimg{position:absolute;left:0;top:0;max-width:none;transform-origin:0 0;background:#fff}',
    '#fk-root .varr{position:absolute;top:50%;margin-top:-30px;width:44px;height:60px;padding:0;border:0;background:rgba(0,0,0,.6);color:#fff;font-size:30px;line-height:1;border-radius:6px}','#fk-root .vl{left:12px}','#fk-root .vr{right:12px}',
    '#fk-root .vmini{position:absolute;right:14px;bottom:14px;width:150px;border:2px solid #fff;background:#fff;pointer-events:none;box-shadow:0 2px 10px rgba(0,0,0,.5)}','#fk-root .vmini img{display:block;width:100%}',
    '#fk-root .vmini i{position:absolute;border:2px solid #e74c3c;background:rgba(231,76,60,.15)}',
    '#fk-root .vfoot{display:flex;gap:24px;padding:7px 14px;background:#111;font-size:12px;color:#ccc;flex-wrap:wrap}',
    '#fk-root .res .r{border:1px solid #e3e7e8;border-radius:6px;padding:10px}',
    '#fk-root .res .r.ng{border:2px solid #e74c3c;color:#a5281b}',
    '#fk-root .res img{width:100%;border:1px solid #eee;margin:6px 0}',
    '#fk-root .res a{margin-right:10px;color:#2a8fd6}',
    '#fk-root .cmp{border:2px solid #f0b400;background:#fffbea;border-radius:6px;padding:8px 10px;margin:6px 0 8px;font-size:13px}','#fk-root .cmp.done{border-color:#27ae60;background:#f2fbf5}',
    '#fk-root .res .r.st{grid-column:1/-1;display:grid;grid-template-columns:minmax(290px,56%) 1fr;column-gap:18px;align-items:start}','#fk-root .res .r.st>*{grid-column:1}','#fk-root .res .r.st>.cmp{grid-column:2;grid-row:1/span 12;margin:0;min-width:0}',
    '#fk-root .cmp .crimg{width:auto !important;max-width:100%;height:auto;max-height:64px;border:1px solid #e3e7e8 !important}','#fk-root .cmp .crtxt{line-height:1.6}',
    '#fk-root .cmp table{width:100%}','#fk-root .cmp th{background:none;position:static;white-space:nowrap;color:#666;font-size:12px;padding:3px 8px 3px 0;border:none;vertical-align:top;width:1%}','#fk-root .cmp td{border:none;padding:3px 0;white-space:normal !important;word-break:break-all}',
    '#fk-root .cmp .crtxt{font-size:15px;font-weight:bold;font-family:"Yu Gothic","Meiryo",sans-serif}','#fk-root .cmp .cap{font-size:11px;color:#666;margin-top:6px}','#fk-root .cmp .crimg{background:#fff;margin:2px 0 6px}',
    '#fk-root .cmp .ng{color:#c0392b}','#fk-root .cmp .okm{color:#1e7e45;font-size:12px}','#fk-root .cmp .memo{font-size:12px;color:#8a5f00;margin:4px 0;white-space:pre-wrap}','#fk-root .cmp small{color:#888}',
    '#fk-root .cmp label{display:block;margin-top:8px;font-weight:bold;cursor:pointer}','#fk-root .cmp a{display:inline-block;font-size:12px}',
    '#fk-root .res ul{margin:4px 0 6px;padding-left:0;list-style:none;font-size:12px;line-height:1.7}',
    '#fk-root .res li::before{content:"✓ ";color:#27ae60;font-weight:bold}',
    '#fk-root .res li.w::before{content:""}#fk-root .res li.w{color:#8a5f00}',
    '#fk-root .saveall{margin-top:8px;padding:8px 16px;border:0;border-radius:6px;background:#3498db;color:#fff;font-size:14px;font-weight:bold;cursor:pointer}',
    '#fk-root .savehint{color:#888;font-size:12px;line-height:1.7;margin-top:6px}','#fk-root .pickdir{margin-left:6px}',
    '#fk-root .after{margin-top:14px;padding:12px;background:#f7f9fa;border-radius:6px;font-size:13px;line-height:1.8}',
    '#fk-root .wait{padding:40px;text-align:center;color:#888}',
    '#fk-root .sv{display:inline-block;font-size:11px;padding:1px 8px;border-radius:10px;white-space:nowrap;cursor:default}','#fk-root .sv.ok{color:#1e7e45;background:#e6f6ec}','#fk-root .sv.mid{color:#8a5f00;background:#fff3cf}','#fk-root .sv.no{color:#888;background:#eef0f1}',
    '#fk-root .need .f.mats input{width:300px;display:block;margin-bottom:4px}',
    '#fk-root .need .f.caus{flex:1 1 100%}','#fk-root .shon{cursor:pointer}','#fk-root .shon input{width:auto}','#fk-root .chip.shno{background:#eaf5fd;color:#1b6fa8;font-weight:bold}',
    '#fk-root .res .r.sheet{grid-column:1/-1;border:2px solid #2a8fd6;background:#f7fbff}','#fk-root .caun{color:#1b6fa8}','#fk-root .caun.zero{color:#e74c3c}',
    '#fk-root .causec{margin:0 0 6px;border:1px solid #e3e7e8;border-radius:6px;padding:2px 10px 6px}','#fk-root .causec summary{font-size:12px}',
    '#fk-root .cau{display:flex;gap:8px;align-items:flex-start;padding:4px 0;font-size:12px;line-height:1.6;cursor:pointer;border-top:1px dotted #e3e7e8}',
    '#fk-root .cau input{width:auto;margin-top:3px;flex:none}','#fk-root .cau b{margin-right:8px;color:#333}','#fk-root .cau i{font-style:normal;font-size:11px;color:#8a5f00;background:#fff3cf;border-radius:8px;padding:0 6px;margin-right:6px}','#fk-root .cau span{color:#555}','#fk-root .need .f.mats .must{color:#e74c3c;font-size:11px}','#fk-root .need .f.mats .src{align-self:flex-start}',
    '#fk-root.view .steps,#fk-root.view .go,#fk-root.view .back{display:none !important}','#fk-root.view .pop{width:min(620px,100%)}',
    '#fk-root .vname{font-weight:bold;font-size:15px;margin-bottom:10px}','#fk-root .vf a{margin-right:14px;color:#2a8fd6;font-size:13px}',
    '#fk-root .vhint{color:#888;font-size:12px;margin:4px 0 12px}',
    '.fk-open{background:#2a8fd6;color:#fff;border:1px solid #2a8fd6;border-radius:4px;padding:0 16px;height:40px;font-size:14px;font-weight:bold;cursor:pointer;margin-left:8px}'
  ].join('\n');

  function build() {
    if (root) return;
    var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    root = document.createElement('div'); root.id = 'fk-root';
    root.innerHTML = '<div class="pop"><h2><span>副資材・カートンを作る</span>' +
      '<span class="steps"><span data-s="0">商品を選ぶ</span><span data-s="1">1 中身を確かめる</span><span data-s="2">2 できあがりを見る</span><span data-s="3">3 確定</span></span>' +
      '<button class="x" title="閉じる">×</button></h2><div class="body"></div>' +
      '<div class="foot"><span class="msg"></span><button class="back">戻る</button><button class="close">閉じる</button><button class="primary go"></button></div></div>';
    document.body.appendChild(root);
    $('.x').onclick = $('.close').onclick = function () { root.classList.remove('on'); };
    $('.back').onclick = function () { setStep(step === 2 ? 1 : 0); step === 0 ? renderPick() : render(); };
    $('.go').onclick = onGo;
  }
  function setStep(n) {
    step = n;
    $$('.steps span').forEach(function (s) { s.classList.toggle('on', +s.dataset.s === n); });
    $('.back').style.display = (n === 1 || n === 2) ? '' : 'none';
    $('.go').disabled = false;
    $('.go').textContent = n === 0 ? '次へ' : n === 1 ? '下書きを作る' : n === 2 ? '確定する' : 'ダウンロードフォルダに保存';
  }
  function msg(text, cls) { var m = $('.msg'); m.className = 'msg ' + (cls || ''); m.textContent = text; }
  function fail(e) { msg('うまくいきませんでした：' + (e && e.message ? e.message : e), 'bad'); $('.go').disabled = false; }

  // ---------- 作成済み・保存済みの早見表 ----------
  // サーバーが商品ごとに覚えている {レコード番号: {carton|sticker: {at, by, saved, where}}}。確定で at、フォルダに保存(AI を受け取る)で saved が入る
  var KSHORT = { carton: 'カートン', sticker: 'シール' };
  var md = function (at) { var m = /^\d+-(\d+)-(\d+) (\d+:\d+)/.exec(at || ''); return m ? +m[1] + '/' + +m[2] + ' ' + m[3] : (at || ''); };
  function loadStat() { return call('status').then(function (r) { stat = r.status || {}; fileBase = r.fileBase || ''; told(); }).catch(function () { /* 読めなくても作れる */ }); }
  function told() { if (onChange) try { onChange(stat); } catch (e) { /* 表が閉じていても困らない */ } }   // 進捗表の表に、印の変わったことを伝える
  function statTip(k, e) {
    return KIND[k] + '：' + md(e.at) + ' に' + (e.by ? e.by + 'さんが' : '') + '作成' + (e.saved ? '、' + md(e.saved) + ' に' + (e.where ? '「' + e.where + '」へ' : '') + '保存' : '。まだ保存していません');
  }
  function statHtml(id) {
    var s = stat[id] || {}, ks = Object.keys(KSHORT).filter(function (k) { return s[k]; });
    if (!ks.length) return '<span style="color:#aaa">まだ</span>';
    return ks.map(function (k) { return '<span class="sv ' + (s[k].saved ? 'ok' : 'mid') + '" title="' + esc(statTip(k, s[k])) + '">' + KSHORT[k] + (s[k].saved ? ' 保存済み' : ' 未保存') + '</span>'; }).join(' ');
  }
  function markSaved(list, where) {   // list: 下書きの結果(x)。確定したものだけサーバーが受け付ける
    if (!list.length) return Promise.resolve();
    return call('saved', { where: where, results: list.map(function (x) { return { id: x.id, kind: x.kind, name: x.name }; }) }).then(function (r) {
      list.forEach(function (x) { var e = (stat[x.id] || {})[x.kind]; if (e) { e.saved = r.at; e.where = where; } });
      told();
    });
  }
  // 進捗表の表で印を押したとき:その商品の作成・保存のようすを見せる。ファイルはサーバーに残っている写しから開く
  // (ブラウザからは、パソコンのフォルダそのものは開けない。保存先はフォルダの名前で見せる)
  function show(id, name) {
    build(); root.classList.add('on', 'view'); msg('');
    $('.body').innerHTML = '<div class="wait">作成・保存のようすを読んでいます…</div>';
    var draw = function () {
      var s = stat[id] || {};
      $('.body').innerHTML = '<div class="vname">' + esc(name || '') + '</div>' + Object.keys(KIND).map(function (k) {
        var e = s[k];
        if (!e) return '<div class="card"><div class="ttl"><b>' + KIND[k] + '</b><span class="sv no">まだ作っていません</span></div></div>';
        var url = e.f && e.n && fileBase ? fileBase + e.f + '/' + e.n : '';
        return '<div class="card ' + (e.saved ? 'ready' : 'todo') + '"><div class="ttl"><b>' + KIND[k] + '</b><span class="sv ' + (e.saved ? 'ok' : 'mid') + '">' + (e.saved ? '保存済み' : '作成済み・未保存') + '</span></div>' +
          '<div class="line">作成：' + esc(md(e.at)) + (e.by ? ' ' + esc(e.by) + 'さん' : '') + '<br>保存：' + (e.saved ? esc(md(e.saved)) + (e.where ? ' 保存先「' + esc(e.where) + '」' : '') : 'まだ保存していません') + '</div>' +
          (url ? '<div class="line vf"><a href="' + esc(url + '.pdf') + '" target="_blank">PDF を開く</a><a class="vai" data-k="' + k + '" href="' + esc(url + '.ai') + '" download="' + esc(e.n) + '.ai">AI を保存</a></div>'
               : '<div class="line na">この版のファイルの写しは残っていません。作り直すと開けるようになります</div>') +
          '<div class="line vdel"><button type="button" class="small vun" data-k="' + k + '" title="まちがえて作ったときに、この商品の「' + KIND[k] + '」の作成済みの印を消します。保存したファイルとサーバーの写しは消えません">この印を消す(まちがえて作ったとき)</button></div></div>';
      }).join('') + '<div class="vhint">ファイルは、作ったときの写しをサーバーから開きます(保存したものと同じ中身です)。保存先のフォルダそのものは、ブラウザからは開けません。</div>' +
        '<button type="button" class="vremake">この商品の副資材・カートンを作る(作り直す)</button>';
      $('.vremake').onclick = function () { open([id]); };
      // 印を消す:押すとその場で「本当に消す/やめる」に変わる(確かめの小窓は出さない)
      $$('.vun').forEach(function (b) {
        b.onclick = function () {
          var k = b.dataset.k, box = b.parentNode;
          box.innerHTML = '<span class="vask">「' + esc(KIND[k]) + '」の作成済みの印を消します。保存したファイルは消えません。</span> ' +
            '<button type="button" class="small vyes" title="この商品の「' + esc(KIND[k]) + '」の作成済みの印を消します">消す</button> <button type="button" class="small vno" title="消さずに戻ります">やめる</button>';
          box.querySelector('.vno').onclick = draw;
          box.querySelector('.vyes').onclick = function () {
            this.disabled = true;
            call('unmark', { id: String(id), kind: k }).then(function () {
              if (stat[id]) { delete stat[id][k]; if (!Object.keys(stat[id]).length) delete stat[id]; }
              told(); draw(); msg('「' + KIND[k] + '」の作成済みの印を消しました', 'good');
            }, fail);
          };
        };
      });
      $$('.vai').forEach(function (a) {
        a.addEventListener('click', function () { markSaved([{ id: id, kind: a.dataset.k, name: s[a.dataset.k].n }], '1つずつ受け取り').then(draw, function () {}); });
      });
    };
    loadStat().then(draw);
  }

  // ---------- 0 商品を選ぶ ----------
  // ids を渡すと(進捗表で行を選んでから押したとき)、商品選びを飛ばして、その商品の中身の確認から始める
  function open(ids) {
    ids = (Array.isArray(ids) ? ids : []).map(Number).filter(function (n) { return n > 0; });
    build(); root.classList.add('on'); root.classList.remove('view'); setStep(0); picked = {}; pickFilter = ''; skipped = 0; gotAi = {};
    var ls = loadStat();
    $('.body').innerHTML = '<div class="wait">' + SRC.label + 'を読んでいます…</div>'; msg(''); $('.go').disabled = true;
    var cond = SRC.base; if (!cond) { try { cond = kintone.app.getQueryCondition() || ''; } catch (e) { /* 条件なしで読む */ } }
    var load = ids.length
      ? Promise.all(chunk(ids, 100).map(function (part) { return kget(APP, '$id in (' + part.join(',') + ')', READ); })).then(function (pages) { return [].concat.apply([], pages); })
      : kget(APP, (cond ? cond + ' ' : '') + 'order by $id desc', READ);
    load.then(function (recs) { return ls.then(function () { return recs; }); }).then(function (recs) {
      products = recs.map(toProduct);
      if (ids.length) products.sort(function (a, b) { return ids.indexOf(a.id) - ids.indexOf(b.id); });   // 進捗表の表で選んだ行の順(上から)にする
      // JAN のある商品(=作れる商品)を上に。それぞれの中は新しい順のまま
      products = products.filter(canMake).concat(products.filter(function (p) { return !canMake(p); }));
      if (!ids.length) return renderPick();
      var ok = products.filter(canMake);
      if (ok.length && ok.length <= 50) {   // 選んだ行に JAN があれば、そのまま中身の確認へ
        ok.forEach(function (p) { picked[p.id] = 1; });
        skipped = products.length - ok.length;
        return prepare();
      }
      renderPick();
      msg(ok.length ? '一度に作れるのは 50 商品までです。作る商品を選び直してください' : '選んだ行には JAN かプライズコードの入った商品がありません', 'bad');
    }).catch(fail);
  }
  function renderPick() {
    $('.body').innerHTML = '<input class="find" placeholder="商品名・JAN でさがす" value="' + esc(pickFilter) + '">' +
      '<table><thead><tr><th style="width:34px"></th><th>商品名</th><th>商材</th><th>製造先</th><th>JAN</th><th>税込</th><th title="この機能で作って確定したか、フォルダに保存したか">作成・保存</th></tr></thead><tbody></tbody></table>';
    var draw = function () {
      var q = pickFilter.trim().toLowerCase();
      var list = products.filter(function (p) { return !q || (p.name + ' ' + p.jan + ' ' + p.prize).toLowerCase().indexOf(q) >= 0; });
      $('tbody').innerHTML = list.slice(0, 300).map(function (p) {
        return '<tr class="row" data-id="' + p.id + '"><td><input type="checkbox" ' + (picked[p.id] ? 'checked' : '') + (canMake(p) ? '' : ' disabled') + '></td><td>' + esc(p.name) +
          '</td><td>' + esc(p.category) + '</td><td>' + (esc(p.seizo) || '<span style="color:#aaa">空</span>') + '</td><td class="num">' + (esc(p.jan || p.prize) || '<span style="color:#e74c3c">JANなし</span>') +
          '</td><td>' + (p.priceIn ? esc(Math.round(+p.priceIn)) + '円' : '<span style="color:#aaa">空</span>') + '</td><td>' + statHtml(p.id) + '</td></tr>';
      }).join('') + (list.length > 300 ? '<tr><td colspan="7" style="color:#888">ほか ' + (list.length - 300) + ' 件。上の欄でさがしてください</td></tr>' : '');
      $$('tr.row').forEach(function (tr) {
        tr.onclick = function (e) {
          var c = tr.querySelector('input'); if (c.disabled) return;
          if (e.target !== c) c.checked = !c.checked;
          if (c.checked) picked[tr.dataset.id] = 1; else delete picked[tr.dataset.id];
          foot();
        };
      });
    };
    var foot = function () {
      var n = Object.keys(picked).length;
      msg(n ? n + '件選択中' : '作る商品にチェックを入れてください(JAN もプライズコードもない商品は選べません)', n ? 'good' : '');
      $('.go').disabled = n === 0; $('.go').textContent = n ? '次へ(' + n + '件)' : '次へ';
    };
    $('.find').oninput = function (e) { pickFilter = e.target.value; draw(); };
    draw(); foot();
  }
  function prepare() {
    var sel = products.filter(function (p) { return picked[p.id]; });
    if (sel.length > 50) { msg('一度に作れるのは 50 商品までです(いま ' + sel.length + ' 件)', 'bad'); return; }
    $('.go').disabled = true; msg('JANマスターと照合しています…');
    var jans = sel.map(function (p) { return p.jan; }).filter(Boolean);
    var inq = function (code, part) { return code + ' in (' + part.map(function (j) { return '"' + j + '"'; }).join(',') + ')'; };
    master = {};
    var pMaster = Promise.all(chunk(jans, 100).map(function (part) {
      return kget(CONFIG.appMaster, inq('パックJAN', part), ['$id', 'パックJAN', '商品名', '税込価格', '備考']);
    })).then(function (pages) {
      [].concat.apply([], pages).forEach(function (r) {
        var j = val(r, 'パックJAN');
        (master[j] = master[j] || []).push({ id: r.$id.value, name: val(r, '商品名'), priceIn: val(r, '税込価格'), note: val(r, '備考') });
      });
    });
    var pDup = Promise.all(chunk(jans, 100).map(function (part) { return kget(APP, inq(F.jan, part), ['$id', F.jan]); }))
      .then(function (pages) {
        var c = {}; [].concat.apply([], pages).forEach(function (r) { var j = val(r, F.jan); c[j] = (c[j] || 0) + 1; });
        sel.forEach(function (p) { p.dup = c[p.jan] || 1; });
      });
    var pSeizo = seizoNames ? Promise.resolve() : kget(CONFIG.appSeizo, '', ['製造先名']).then(function (rs) {
      seizoNames = rs.map(function (r) { return val(r, '製造先名'); });
    }).catch(function () { seizoNames = []; });   // 製造先マスタが読めない人でも作れる(原産国は選んでもらう形になる)
    var pzs = sel.map(function (p) { return p.jan ? '' : p.prize; }).filter(Boolean);   // プライズコードの商品は、JANマスターの「プライズコード」の行と見比べる
    var pPrize = Promise.all(chunk(pzs, 100).map(function (part) {
      return kget(CONFIG.appMaster, inq('プライズコード', part), ['$id', 'プライズコード', '商品名', '備考']);
    })).then(function (pages) {
      [].concat.apply([], pages).forEach(function (r) {
        var c = val(r, 'プライズコード');
        (master[c] = master[c] || []).push({ id: r.$id.value, name: val(r, '商品名'), priceIn: '', note: val(r, '備考') });
      });
    });
    Promise.all([pMaster, pDup, pSeizo, pPrize]).then(function () {
      if (!F.price) sel.forEach(function (p) {   // 価格の項目がないアプリ(進捗表)は、JANマスターの価格を使う
        if (!p.priceIn && master[p.jan] && master[p.jan].length === 1) p.priceIn = master[p.jan][0].priceIn;
      });
      return call('prepare', { products: sel, master: master, seizoNames: seizoNames, sourceName: SRC.label });
    }).then(function (r) {
      countries = r.countries; items = r.items; titles = r.titles || []; titlesAt = r.titlesAt || ''; stMats = r.stMats || {};
      stGeneric = r.stGeneric || {}; cautions = r.cautions || []; cautionPicks = r.cautionPicks || {};
      items.forEach(function (it) { applyCau(it, true); applyMats(it); });
      items.forEach(function (it, i) { it.guardOk = false; it.open = false; it.ord = i; });   // ord: 進捗表の並び順(画面では入力待ちを上に並べ替えるので、順番を覚えておく)
      kinds = {};   // 作るものは、開いた人が選ぶ(最初から選んでおくと、カートンと副資材が一緒に作られてしまう)
      setStep(1); render();
      if (skipped) { msg('選んだ行のうち、JAN のない ' + skipped + ' 件は外しました'); skipped = 0; }
    }).catch(fail);
  }

  // ---------- ©:タイトルマスターから ----------
  // 作品を選ぶと、タイトルマスターの字のまま©が入る(手では直せない)。「タイトルマスターに無い」を選んだときだけ手で入れられる。
  // 作るときにサーバーがもう一度マスターと見比べる。
  var fld = function (it, key) { return it.kinds.sticker.fields.filter(function (f) { return f[0] === key; })[0]; };
  var titleOf = function (id) { return titles.filter(function (t) { return t.id === id; })[0]; };
  var tLabel = function (t) { return t.name + (t.note ? '(' + t.note + ')' : '') + (t.cr ? (t.verified ? ' ✓' : ' ※未確認') : ' ※©なし'); };
  // ---------- 注意文(汎用の型のときだけ) ----------
  // 専用の型がない商品は「汎用の型」で作る。注意文は、注意文マスタ(MOJICO)の文から人が選ぶ。
  // 最初は「全商品記載」の基本の文に印。同じ種類で前に確定した組み合わせがあれば、それを最初から入れる
  var isGen = function (it) { var t = it.kinds.sticker && fld(it, 'stType'); return !!(t && stGeneric[t[2]]); };
  var pickKey = function (it) { return fld(it, 'stGroup')[2] + '｜' + (it.category || ''); };
  function applyCau(it, reset) {
    var f = it.kinds.sticker && fld(it, 'cautions'); if (!f) return;
    f[4] = isGen(it);
    if (!f[4]) return;
    if (reset || !f[2]) {
      var known = {}; cautions.forEach(function (r) { known[r.id] = 1; });
      var p = (cautionPicks[pickKey(it)] || []).filter(function (i) { return known[i]; });
      f[2] = (p.length ? p : cautions.filter(function (r) { return r.base; }).map(function (r) { return r.id; })).join(',');
      f[10] = p.length ? 'memo' : 'base';
    }
  }
  function cauHtml(it, f) {
    var on = {}; String(f[2] || '').split(',').forEach(function (i) { if (i) on[i] = 1; });
    var g = fld(it, 'stGroup')[2], A = [], B = [], C = [];
    cautions.forEach(function (r) { (r.groups.indexOf(g) >= 0 ? A : r.all ? B : C).push(r); });
    var row = function (r) {
      return '<label class="cau"><input type="checkbox" class="cauchk" value="' + esc(r.id) + '" ' + (on[r.id] ? 'checked' : '') + '><span><b>' + esc(r.summary || r.item) + '</b>' +
        (r.channels ? '<i>' + esc(r.channels) + ' 向け</i>' : '') + esc(r.text) + '</span></label>';
    };
    var sec = function (title, list, open) {
      if (!list.length) return '';
      var n = list.filter(function (r) { return on[r.id]; }).length;
      return '<details class="causec" ' + (open || n ? 'open' : '') + '><summary>' + title + '(' + list.length + '文' + (n ? '・' + n + '文を選択中' : '') + ')</summary>' + list.map(row).join('') + '</details>';
    };
    if (!cautions.length) return '<div class="f caus"><span>注意文</span><div class="line na">注意文マスタが読めませんでした。小窓を開き直してください</div></div>';
    return '<div class="f caus"><span>注意文(注意文マスタから選ぶ) <b class="caun"></b> <span class="src">' + (f[10] === 'memo' ? '前に同じ種類で確定した組み合わせを入れています' : '基本の文に印を付けています。商品に合わせて足し引きしてください') + '</span></span>' +
      sec('「' + esc(g) + '」向けの文', A, true) + sec('全商品向けの文', B, true) + sec('ほかの商材向けの文', C, false) + '</div>';
  }

  // ---------- 製品素材(素材表記) ----------
  // 素材の欄がある型だけ、型に入っている素材を入力欄に出す(そのままなら型のまま、直せば直した字で作る)。
  // Tシャツのように見本の値が入っている型は、空にして必ず入れてもらう
  var matOf = function (it) { var t = it.kinds.sticker && fld(it, 'stType'); return t ? stMats[t[2]] : null; };
  function applyMats(it, reset) {
    var f = it.kinds.sticker && fld(it, 'materials'); if (!f) return;
    var m = matOf(it), def = m && !m.required ? m.lines.join('／') : '';
    if (reset || !String(f[2] || '').trim()) f[2] = def;   // 型を変えたら、その型の素材に入れ直す(行の数が型ごとに違うため)
    f[4] = !!(m && m.required);
  }
  function applyCr(it) {
    var ft = fld(it, 'crTitle'), ff = fld(it, 'crForm'), fc = fld(it, 'copyright'), ok = fld(it, 'crOk');
    if (!ft || !fc) return;
    var t = titleOf(ft[2]);
    if (t && ff[2] === 'short' && !t.crShort) ff[2] = 'full';   // 短縮表記の無い作品は正規表記
    if (t && !t.cr) { ft[2] = ''; t = null; }
    fc[2] = t ? (ff[2] === 'short' ? t.crShort : t.cr) : '';
    fc[6] = !!t; fc[3] = t ? 'タイトルマスターの字のまま' : '監修済みの表記を入れてください';
    if (ok) ok[2] = '';   // ©が変わったら、目視確認はやり直し
  }
  var hk = function (x) { return String(x || '').normalize('NFKC').toLowerCase().replace(/株式会社|有限会社|合同会社|\(株\)|\(有\)/g, '').replace(/[^0-9a-z\u3040-\u30ff\u3400-\u9fff]/g, ''); };
  function holderCheck(a, b) {
    var sp = function (x) { return String(x || '').normalize('NFKC').split(/[\/、,\n;]/).map(hk).filter(function (y) { return y.length >= 2; }); };
    var A = sp(a), B = sp(b);
    if (!A.length || !B.length) return 'unknown';
    return A.some(function (x) { return B.some(function (y) { return x.indexOf(y) >= 0 || y.indexOf(x) >= 0; }); }) ? 'same' : 'differ';
  }
  function stale() {   // 写しが1日より古いときは知らせる(Apps Script が止まっている)
    var m = /^(\d+)-(\d+)-(\d+) (\d+):(\d+)$/.exec(titlesAt); if (!m) return false;
    return Date.now() - Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 9, +m[5]) > 26 * 3600 * 1000;
  }
  function crLine(it) {
    var ft = fld(it, 'crTitle'); if (!ft) return '';
    var t = titleOf(ft[2]), at = titlesAt ? '(写し ' + esc(titlesAt.slice(5)) + (stale() ? '・⚠ 1日より古い写しです' : '') + ')' : '';
    if (!t) return '<div class="line crl warn">⚠ ©：' + esc(ft[2] ? '選んだ作品が見つかりません' : ft[3]) + '</div>';
    var hc = holderCheck(it.product.holder, t.holder), w = !t.verified || hc === 'differ' || stale();
    return '<div class="line crl ' + (w ? 'warn' : '') + '">' + (w ? '⚠' : '✓') + ' ©はタイトルマスター「' + esc(t.name) + '」' + (t.id !== t.name ? '(' + esc(t.id) + ')' : '') + 'から' +
      (t.verified ? '・確認済み' : '・<b>マスターで「確認済み」になっていません</b>') +
      (hc === 'same' ? '・権利元も' + SRC.label + 'と一致(' + esc(t.holder) + ')' : hc === 'differ' ? '・<b>権利元の書き方が違います</b>：' + SRC.label + '「' + esc(it.product.holder) + '」／マスター「' + esc(t.holder) + '」' : '') +
      ((ft[8] || []).indexOf(t.id) >= 0 && ft[9] ? '・' + esc(ft[9]) : '') +
      ' ' + at + '<br>' + esc(fld(it, 'copyright')[2]) + '</div>';
  }

  // ---------- 1 中身を確かめる ----------
  var avail = function (k) { return items.some(function (it) { return it.kinds[k].available; }); };
  var activeKinds = function (it) { return Object.keys(kinds).filter(function (k) { return it.kinds[k].available; }); };
  var lvl = function (it) { return it.guard ? it.guard.level : 'ok'; };
  function todo(it) {
    var t = [];
    if (lvl(it) === 'stop') return t;
    if (lvl(it) === 'warn' && !it.guardOk) t.push('JANマスターとの違いを確かめる');
    activeKinds(it).forEach(function (k) {
      it.kinds[k].fields.forEach(function (f) {
        var v = String(f[2] == null ? '' : f[2]).trim();
        if (f[4] && !v) t.push(f[1] + 'を入れる'); else if (v && NUM[f[0]] && !isInt(v)) t.push(f[1] + 'は数字で');
      });
    });
    if (!it.madeIn.value) t.push('原産国を選ぶ'); else if (it.madeIn.state === 'predicted') t.push('原産国の予測を確かめる');
    return t;
  }
  var noKind = function () { return !Object.keys(kinds).length; };
  function status(it) { return lvl(it) === 'stop' ? 'stopped' : !activeKinds(it).length ? 'none' : todo(it).length ? 'todo' : 'ready'; }

  function render() {
    var rank = { todo: 0, none: 1, ready: 2, stopped: 3 };   // 入力が要る商品を上に、作らない商品を下に
    items = items.map(function (it, i) { return [rank[status(it)], i, it]; }).sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; }).map(function (x) { return x[2]; });
    var multi = items.length >= 2;
    $('.body').innerHTML = '<div class="kinds"><span class="lab">作るもの</span>' +
      Object.keys(KIND).map(function (k) {
        return '<span class="kchip ' + (kinds[k] ? 'on' : '') + ' ' + (avail(k) ? '' : 'off') + '" data-k="' + k + '">' + (kinds[k] ? '✓ ' : '') + KIND[k] +
          (avail(k) ? '' : ' <small>(選んだ商品の型がまだありません)</small>') + '</span>';
      }).join('') + '</div>' +
      (multi && kinds.sticker ? '<label class="bulk shon"><input type="checkbox" class="shchk" ' + (sheetOn ? 'checked' : '') + '> 同じ型・同じシリーズの副資材シールは、1枚の台紙に並べる ' +
        '<span style="color:#888;font-size:12px">(それぞれトンボ付き。バーコードの上に ①②… を進捗表の並び順で入れます。1種だけの商品には付けません)</span></label>' : '') +
      (multi && kinds.carton ? '<div class="bulk">入り数をまとめて入れる： 1袋 <input class="bper" inputmode="numeric"> 個 × <input class="bbags" inputmode="numeric"> 袋 ' +
        '<button class="small bfill">空いている所に入れる</button><span style="color:#888;font-size:12px">(すでに入っている商品は変えません)</span></div>' : '') +
      items.map(cardHtml).join('') +
      '<details class="tbl"><summary>製造先と原産国の対応表を見る・直す</summary><div class="tblbody">読み込み中…</div></details>';
    if ($('.shchk')) $('.shchk').onchange = function () { sheetOn = $('.shchk').checked; };
    $$('.kchip').forEach(function (c) {
      c.onclick = function () { var k = c.dataset.k; if (!avail(k)) return; if (kinds[k]) delete kinds[k]; else kinds[k] = 1; render(); };
    });
    if (multi && kinds.carton) $('.bfill').onclick = function () {
      var per = $('.bper').value.trim(), bags = $('.bbags').value.trim();
      items.forEach(function (it) {
        it.kinds.carton.fields.forEach(function (f) {
          if (f[0] === 'perBag' && per && !String(f[2]).trim()) f[2] = per;
          if (f[0] === 'bags' && bags && !String(f[2]).trim()) f[2] = bags;
        });
      });
      render();
    };
    $$('.card').forEach(function (card) { wire(card, items[+card.dataset.i]); });
    $('.tbl').ontoggle = function (e) { if (e.target.open) loadTable(); };
    foot1();
  }
  function cardHtml(it, i) {
    var st = status(it), ak = activeKinds(it), main = [], detail = [];
    ak.forEach(function (k) { it.kinds[k].fields.forEach(function (f, j) { (f[5] === 'main' ? main : detail).push([k, j, f]); }); });
    var hist = (it.history || []).filter(function (h) { return kinds[h.kind]; });
    var h = '<div class="card ' + st + '" data-i="' + i + '"><div class="ttl"><b>' + esc(it.productName) + '</b><span class="chip">' + esc(it.category) + '</span><span class="state"></span>' +
      (items.length > 1 ? '<button class="rm" title="この商品を今回の作成から外します">今回は外す</button>' : '') + '</div>' + guardHtml(it);
    if (st === 'stopped') return h + '</div>';
    var sv = Object.keys(kinds).filter(function (k) { return (stat[it.id] || {})[k]; });
    if (sv.length) h += '<div class="line hist">⚠ ' + sv.map(function (k) { return esc(statTip(k, stat[it.id][k])); }).join('／') + '。作り直すと新しい版として残ります。</div>';
    else if (hist.length) h += '<div class="line hist">⚠ ' + hist.map(function (x) { return (x.kind === 'carton' ? 'カートン' : '副資材シール') + 'は ' + esc(x.at) + ' に' + (x.by ? esc(x.by) + 'さんが' : '') + '作成済み'; }).join('／') + '。作り直すと新しい版として残ります。</div>';
    if (!ak.length) return h + '</div>';
    if (kinds.sticker && it.kinds.sticker.available) h += crLine(it);
    var per = main.filter(function (m) { return m[2][0] === 'perBag'; })[0];
    var opts = function (f, attr) {   // 選ぶ形の項目(8番目に [値, 見出し] の並び)
      return '<select ' + attr + '>' + f[7].map(function (o) { return '<option value="' + esc(o[0]) + '" ' + (String(f[2]) === o[0] ? 'selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>';
    };
    var mainHtml = function (m) {
      var f = m[2], attr = 'data-k="' + m[0] + '" data-j="' + m[1] + '"';
      if (f[0] === 'shoshiImage' && fld(it, 'shoshi')[2] !== 'print') return '';   // 証紙データは「印刷証紙」のときだけ
      if (f[0] === 'stInk') return '<div class="f"><span>' + esc(f[1]) + '</span><select ' + attr + ' title="' + esc(f[3]) + '">' +
        f[7].map(function (o) { return '<option value="' + esc(o[0]) + '" ' + (String(f[2]) === o[0] ? 'selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') +
        '<optgroup label="レジで読めないので選べません">' + (f[8] || []).map(function (n) { return '<option disabled>' + esc(n) + '</option>'; }).join('') + '</optgroup></select></div>';
      if (f[0] === 'stGroup' && !isGen(it)) return '';   // 商材と注意文は、汎用の型のときだけ
      if (f[7] === 'cautions') return isGen(it) ? cauHtml(it, f) : '';
      if (f[7] === 'mats') {   // 製品素材:素材の欄がある型だけ。型の行数ぶんの入力欄
        var mt = matOf(it); if (!mt) return '';
        var cur = String(f[2] || '').split(/[／\/\n]/);
        return '<div class="f mats"><span>' + esc(f[1]) + (mt.required ? ' <b class="must">必ず入れる</b>' : '') + '</span>' + mt.lines.map(function (ln, r) {
          return '<input class="matin" data-r="' + r + '" value="' + esc((cur[r] || '').trim()) + '" placeholder="' + esc((mt.required ? '例：' : '') + ln) + '" title="' + esc(f[3]) + '">';
        }).join('') + '<span class="src">' + (mt.required ? 'この型の素材は見本です。商品の素材を入れてください' : '型のままでよければ、そのままで') + '</span></div>';
      }
      var sh = f[0] === 'shoshiImage', isImg = String(f[2]).indexOf('data:image') === 0;
      if (f[7] === 'file') return '<div class="f wide"><span>' + esc(f[1]) + '</span><div class="pic">' + (f[2] ? (isImg ? '<img src="' + esc(f[2]) + '">' : '<span class="chip">' + esc(f[9] || 'ファイル') + ' を選択済み</span>') : '') +
        '<label class="small picbtn">' + (f[2] ? '選び直す' : sh ? '証紙データを選ぶ' : '絵を選ぶ') + '<input type="file" accept="' + (sh ? 'image/png,image/jpeg,.pdf,.ai' : 'image/png,image/jpeg') + '" data-file="1" data-k="' + m[0] + '" data-jj="' + m[1] + '" hidden></label>' +
        (f[2] ? '<button type="button" class="small picrm" data-k="' + m[0] + '" data-jj="' + m[1] + '">外す</button>' : '<span class="src" title="' + esc(f[3]) + '">' + (sh ? 'PNG・JPEG・PDF・AI。入れないと丸ポチのまま' : '絵が要る型だけ') + '</span>') + '</div></div>';
      if (f[7] === 'titles') {   // 作品を選ぶ。商品名から当たった作品を上に、残りは読みの順
        var cand = (f[8] || []).map(titleOf).filter(Boolean), rest = titles.filter(function (t) { return cand.indexOf(t) < 0; })
          .sort(function (a, b) { return (a.yomi || a.name).localeCompare(b.yomi || b.name, 'ja'); });
        var op = function (t) { return '<option value="' + esc(t.id) + '" ' + (f[2] === t.id ? 'selected' : '') + (t.cr ? '' : ' disabled') + '>' + esc(tLabel(t)) + '</option>'; };
        return '<div class="f cr"><span>' + esc(f[1]) + '</span><select ' + attr + ' data-cr="1" title="' + esc(f[3]) + '"><option value="">' + (titles.length ? 'タイトルマスターに無い(©を手で入れる)' : 'タイトルマスターの写しがありません(©を手で入れる)') + '</option>' +
          (cand.length ? '<optgroup label="商品名から当たった作品">' + cand.map(op).join('') + '</optgroup><optgroup label="ほかの作品">' + rest.map(op).join('') + '</optgroup>' : rest.map(op).join('')) + '</select></div>';
      }
      if (f[0] === 'crForm') return '<div class="f"><span>' + esc(f[1]) + '</span><select ' + attr + ' data-cr="1">' + f[7].map(function (o) {
        var t = titleOf(fld(it, 'crTitle')[2]), off = o[0] === 'short' && t && !t.crShort;
        return '<option value="' + esc(o[0]) + '" ' + (String(f[2]) === o[0] ? 'selected' : '') + (off ? ' disabled' : '') + '>' + esc(o[1]) + (off ? '(マスターに無い)' : '') + '</option>'; }).join('') + '</select></div>';
      if (f[0] === 'copyright') return '<div class="f cr"><span>' + esc(f[1]) + '</span><input ' + attr + ' value="' + esc(f[2]) + '" title="' + esc(f[3]) + '" ' + (f[6] ? 'readonly' : 'placeholder="監修済みの表記を入れてください"') + '></div>';
      return '<div class="f' + (NUM[f[0]] ? '' : ' wide') + '"><span>' + esc(f[1]) + '</span>' + (f[7] ? opts(f, attr) : '<input ' + attr + ' value="' + esc(f[2]) + '" ' + (NUM[f[0]] ? 'inputmode="numeric"' : 'title="' + esc(f[3]) + '"') + '>') + '</div>';
    };
    // カートンの入力(個数)→合計→副資材の入力、の順に並べる
    h += '<div class="need">' + main.filter(function (m) { return m[0] === 'carton'; }).map(mainHtml).join('') + (per ? '<div class="total"></div><div class="f"><span>&nbsp;</span><span class="src" style="margin:0 0 6px">' + esc(per[2][3]) + '</span></div>' : '') +
      main.filter(function (m) { return m[0] !== 'carton'; }).map(mainHtml).join('') +
      '<div class="f"><span>原産国</span><div class="mi ' + it.madeIn.state + '"><select class="misel"><option value="">選んでください</option>' +
      countries.map(function (c) { return '<option ' + (it.madeIn.value === c ? 'selected' : '') + '>' + c + '</option>'; }).join('') + '</select><span class="why">' + esc(it.madeIn.why) + '</span>' +
      (it.madeIn.state === 'predicted' ? '<button class="small miok">' + esc(it.madeIn.value) + ' で合っている</button>' : '') + '</div></div></div>';
    h += '<details class="det" ' + (it.open ? 'open' : '') + '><summary>自動で入った内容(' + detail.length + '項目)を見る・直す</summary><div class="grid">' + detail.map(function (d) {
      var f = d[2], attr = 'data-k="' + d[0] + '" data-j="' + d[1] + '"';
      return '<label class="' + (f[4] ? 'req' : '') + '">' + esc(f[1]) + '</label>' +
        (f[7] ? opts(f, attr) : f[0] === 'template' ? '<select ' + attr + '><option value="capsule" ' + (f[2] === 'capsule' ? 'selected' : '') + '>カプセルトイ</option><option value="general" ' + (f[2] === 'general' ? 'selected' : '') + '>一般MD</option></select>'
          : '<input ' + attr + ' value="' + esc(f[2]) + '" ' + (f[6] ? 'readonly title="JAN はここでは書き換えられません。' + SRC.label + 'を直してください"' : '') + '>') +
        '<span class="src">' + esc(f[3]) + (f[6] ? '・書き換え不可' : '') + '</span>';
    }).join('') + '</div></details>';
    return h + '</div>';
  }
  function guardHtml(it) {
    var g = it.guard; if (!g) return '';
    var m = g.master ? '<div class="m">JANマスター：' + esc(g.master.name) + '／' + esc(g.master.priceIn) + '円</div>' : '';
    if (g.level === 'ok' && g.prize) return '<div class="line okline">✓ プライズコード ' + esc(g.prize) + ' は JANマスターと一致(商品名も)。プライズのカートン(アミューズメント専用景品)で作ります</div>';
    if (g.level === 'ok') return '<div class="line okline">✓ JAN ' + esc(it.product.jan) + ' は JANマスターと一致(商品名・税込価格も)</div>';
    if (g.level === 'stop') return '<div class="guard stop"><b>✕ JAN のずれを見つけたので、この商品は作りません</b><br>' + g.stop.map(esc).join('<br>') + m +
      '<div class="m">' + SRC.label + 'かJANマスターを直してから、もう一度開いてください。ほかの商品はこのまま作れます。</div></div>';
    return '<div class="guard warn ' + (it.guardOk ? 'done' : '') + '"><b>⚠ 確かめてください</b><br>' + g.warn.map(esc).join('<br>') + m +
      '<label><input type="checkbox" class="gchk" ' + (it.guardOk ? 'checked' : '') + '> 見比べて、同じ商品だと確かめました</label></div>';
  }
  function wire(card, it) {
    var q = function (s) { return card.querySelector(s); };
    if (q('.rm')) q('.rm').onclick = function () { items.splice(items.indexOf(it), 1); render(); };
    if (q('.gchk')) q('.gchk').onchange = function () { it.guardOk = q('.gchk').checked; q('.guard').classList.toggle('done', it.guardOk); refresh(card, it); };
    Array.prototype.forEach.call(card.querySelectorAll('[data-j]'), function (el) {
      el.oninput = el.onchange = function () {
        it.kinds[el.dataset.k].fields[+el.dataset.j][2] = el.value;
        if (el.dataset.cr) { applyCr(it); return render(); }   // 作品・書き方を変えたら、©をマスターの字で入れ直す
        var fk = it.kinds[el.dataset.k].fields[+el.dataset.j][0];
        if (fk === 'stType') { applyMats(it, true); applyCau(it, true); return render(); }   // 型を変えたら、製品素材と注意文の欄をその型のものに
        if (fk === 'stGroup') { applyCau(it, true); return render(); }                       // 商材を変えたら、その商材で覚えている組み合わせ(無ければ基本の文)に
        if (it.kinds[el.dataset.k].fields[+el.dataset.j][0] === 'shoshi') return render();   // 証紙を変えたら、証紙データの欄を出す・しまう
        refresh(card, it);
      };
    });
    if (q('.det')) q('.det').ontoggle = function () { it.open = q('.det').open; };
    // 商品の絵:その場で小さくしてから持つ(長い辺 1800 まで)。サーバーでグレーにして入れる
    Array.prototype.forEach.call(card.querySelectorAll('input[data-file]'), function (el) {
      el.onchange = function () {
        var file = el.files && el.files[0]; if (!file) return;
        var tf = it.kinds[el.dataset.k].fields[+el.dataset.jj];
        if (/\.(pdf|ai)$/i.test(file.name)) {   // PDF・AI はそのまま送る(サーバーが1ページ目を絵にする)
          if (file.size > 6 * 1024 * 1024) return msg('このファイルは大きすぎます(6MB まで)', 'bad');
          var r2 = new FileReader();
          r2.onload = function () { tf[2] = String(r2.result).replace(/^data:[^;,]*/, 'data:application/pdf'); tf[9] = file.name; render(); };
          return r2.readAsDataURL(file);
        }
        var rd = new FileReader();
        rd.onload = function () {
          var im = new Image();
          im.onload = function () {
            var k = Math.min(1, 1800 / Math.max(im.width, im.height)), c = document.createElement('canvas');
            c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
            var g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(im, 0, 0, c.width, c.height);
            it.kinds[el.dataset.k].fields[+el.dataset.jj][2] = c.toDataURL('image/png'); render();
          };
          im.onerror = function () { msg('この絵は読めませんでした(PNG か JPEG を選んでください)', 'bad'); };
          im.src = rd.result;
        };
        rd.readAsDataURL(file);
      };
    });
    Array.prototype.forEach.call(card.querySelectorAll('.picrm'), function (b) {
      b.onclick = function () { it.kinds[b.dataset.k].fields[+b.dataset.jj][2] = ''; render(); };
    });
    if (q('.misel')) q('.misel').onchange = function () {   // 自分で選び直したら、その商品だけの値として扱う(対応表は変えない)
      var v = q('.misel').value;
      it.madeIn = { value: v, seizo: it.madeIn.seizo, state: v ? 'chosen' : 'none', why: v ? 'この商品だけ手で選びました' : '選んでください' };
      render();
    };
    if (q('.miok')) q('.miok').onclick = function () {   // 予測を確かめた → 製造先ごとに覚える。同じ製造先のほかの商品にも効かせる
      var seizo = it.madeIn.seizo, v = it.madeIn.value; q('.miok').disabled = true;
      call('madein_set', { seizo: seizo, country: v }).then(function () {
        items.forEach(function (x) { if (x.madeIn.seizo === seizo && x.madeIn.state === 'predicted') x.madeIn = { value: v, seizo: seizo, state: 'confirmed', why: '製造先「' + seizo + '」は ' + v + ' と確認済み' }; });
        render();
      }).catch(fail);
    };
    Array.prototype.forEach.call(card.querySelectorAll('.cauchk'), function (el) {   // 注意文:印の付いた番号を , でつないで持つ
      el.onchange = function () {
        fld(it, 'cautions')[2] = Array.prototype.filter.call(card.querySelectorAll('.cauchk'), function (x) { return x.checked; }).map(function (x) { return x.value; }).join(',');
        refresh(card, it);
      };
    });
    Array.prototype.forEach.call(card.querySelectorAll('.matin'), function (el) {   // 製品素材:行ごとの欄を ／ でつないで持つ
      el.oninput = function () {
        fld(it, 'materials')[2] = Array.prototype.map.call(card.querySelectorAll('.matin'), function (x) { return x.value.trim(); }).filter(Boolean).join('／');
        refresh(card, it);
      };
    });
    refresh(card, it);
  }
  function refresh(card, it) {   // 入力のたびに、その商品の状態だけ書き直す(打っている途中で入力欄を作り直さない)
    var st = status(it), t = todo(it);
    card.classList.remove('ready', 'todo', 'stopped'); card.classList.add(st === 'none' ? 'todo' : st);
    card.querySelector('.state').textContent = st === 'stopped' ? '作りません' : st === 'none' ? (noKind() ? '上の「作るもの」を選んでください' : '作れる型がありません') : st === 'ready' ? '✓ そろいました' : 'あと' + t.length + 'つ：' + t[0] + (t.length > 1 ? ' ほか' : '');
    Array.prototype.forEach.call(card.querySelectorAll('[data-j]'), function (el) {
      var f = it.kinds[el.dataset.k].fields[+el.dataset.j], v = String(f[2] == null ? '' : f[2]).trim();
      el.classList.toggle('bad', !!((f[4] && !v) || (v && NUM[f[0]] && !isInt(v))));
    });
    var cn = card.querySelector('.caun');
    if (cn) { var nn = String(fld(it, 'cautions')[2] || '').split(',').filter(Boolean).length; cn.textContent = nn + '文を選択中'; cn.classList.toggle('zero', !nn); }
    var mf = it.kinds.sticker && fld(it, 'materials'), m0 = card.querySelector('.matin');
    if (m0) m0.classList.toggle('bad', !!(mf && mf[4] && !String(mf[2] || '').trim()));
    var sel = card.querySelector('.misel'); if (sel) sel.classList.toggle('bad', !it.madeIn.value);
    var tot = card.querySelector('.total');
    if (tot) {
      var g = function (k) { return it.kinds.carton.fields.filter(function (f) { return f[0] === k; })[0][2]; };
      tot.textContent = isInt(g('perBag')) && isInt(g('bags')) ? '＝ 合計 ' + (+String(g('perBag')).normalize('NFKC') * +String(g('bags')).normalize('NFKC')) + ' 個入り' : (isInt(g('perBag')) && !String(g('bags') || '').trim() ? '(2つ目が空なら、合計とその数を空けて作ります。手で書き込む用)' : '');   // 2026-11-25 BOXTOY は問屋で BOX数が違う
    }
    foot1();
  }
  function foot1() {
    if (step !== 1) return;
    var c = { ready: 0, todo: 0, stopped: 0, none: 0 };
    items.forEach(function (it) { c[status(it)]++; });
    var skip = c.stopped + c.none;
    if (noKind()) { msg('「作るもの」を選んでください(カートンマーク・副資材)', 'bad'); $('.go').disabled = true; $('.go').textContent = '下書きを作る'; return; }
    if (c.todo) msg('入力待ち ' + c.todo + '件(黄色の商品)。そろうと作れます' + (c.ready ? '／そろった ' + c.ready + '件' : ''), 'bad');
    else if (c.ready) msg(c.ready + '件そろいました' + (skip ? '(作らない ' + skip + '件を除く)' : ''), 'good');
    else msg('作れる商品がありません', 'bad');
    $('.go').disabled = c.todo > 0 || c.ready === 0;
    $('.go').textContent = c.ready ? '下書きを作る(' + c.ready + '件)' : '下書きを作る';
  }
  function loadTable() {
    call('madein_get', {}).then(function (d) {
      var keys = Object.keys(d.table);
      $('.tblbody').innerHTML = keys.length ? '<table>' + keys.map(function (k) {
        return '<tr><td>' + esc(k) + '</td><td>→ MADE IN <select data-s="' + esc(k) + '">' + d.countries.map(function (c) { return '<option ' + (d.table[k] === c ? 'selected' : '') + '>' + c + '</option>'; }).join('') + '<option value="">(忘れる)</option></select></td></tr>';
      }).join('') + '</table><div style="color:#888">ここを直すと、次に開いたときからその製造先の商品に効きます。</div>'
        : '<div style="color:#888">まだ覚えている製造先はありません。「○○で合っている」を押すと、ここに増えていきます。</div>';
      $$('.tblbody select').forEach(function (s) {
        s.onchange = function () { call('madein_set', { seizo: s.dataset.s, country: s.value }).then(loadTable).catch(fail); };
      });
    }).catch(function (e) { $('.tblbody').textContent = '読めませんでした：' + e.message; });
  }

  // ---------- 2 できあがりを見る / 3 確定 ----------
  function onGo() {
    if (step === 0) return prepare();
    if (step === 3) return dlAll();   // 確定のあと:下の大きいボタンで、ダウンロードフォルダにまとめて保存(フォルダを選ばないので、つまずかない)
    if (step === 1) {
      $('.go').disabled = true; msg('下書きを作って、バーコードを読み直しています…');
      var send = items.filter(function (it) { return status(it) === 'ready'; }).sort(function (a, b) { return a.ord - b.ord; });   // 進捗表の並び順で送る(番号はこの順)
      return call('generate', { kinds: Object.keys(kinds), items: send, master: master, sourceName: SRC.label, sheet: sheetOn }).then(function (r) {
        draft = r; setStep(2);
        var ok = r.results.filter(function (x) { return x.ok; }), ng = r.results.length - ok.length, sheets = r.sheets || [];
        pics = ok.map(function (x) {
          var it = items.filter(function (i) { return i.id === x.id; })[0] || { productName: '' };
          return { png: x.png, mm: x.mm, title: (x.sheet ? x.sheet.no + ' ' : '') + it.productName + ' ／ ' + (x.kind === 'sticker' ? '副資材シール' : 'カートン') };
        });
        sheets.forEach(function (s) { pics.push({ png: s.png, mm: s.mm, title: '台紙 ' + s.count + '種 ／ ' + s.name }); });   // 台紙の絵は、1枚ずつの絵のあとに並べる
        var sheetHtml = sheets.map(function (s, k) {
          return '<div class="r sheet"><b>1枚の台紙にまとめたもの(' + s.count + '種)</b> <span class="chip">' + s.cols + '列×' + s.rows + '段・' + s.size[0] + '×' + s.size[1] + 'mm</span>' +
            '<div class="pv" data-i="' + (ok.length + k) + '"><img src="' + esc(s.png) + '" draggable="false"><span class="pvx"></span><span class="pvh">押すと拡大</span><div class="lens"></div></div>' +
            '<div class="line">入稿するのは、この台紙のファイルです。番号 ①②… は進捗表の並び順で、下の1枚ずつの絵と同じ番号です。</div>' +
            '<a href="' + esc(s.pdf) + '" target="_blank">PDF を開く</a><a class="getsheet" data-s="' + k + '" href="' + esc(s.ai) + '" download="' + esc(s.name) + '.ai">AI を保存</a></div>';
        }).join('');
        $('.body').innerHTML = (ok.length ? '<label class="pvbar"><input type="checkbox" class="lzon"> 虫めがね <small>絵の上にマウスを置くと、その周りを拡大します。絵を押すと、画面いっぱいの拡大表示が開きます</small></label>' : '') +
          '<div class="res">' + sheetHtml + r.results.map(function (x) {
          var it = items.filter(function (i) { return i.id === x.id; })[0] || { productName: '' };
          return x.ok ? '<div class="r' + (x.kind === 'sticker' && x.cr ? ' st' : '') + '"><b>' + esc(it.productName) + '</b> <span class="chip">' + (x.kind === 'sticker' ? '副資材シール' : 'カートン') + '</span>' +
            (x.sheet ? ' <span class="chip shno">台紙の ' + esc(x.sheet.no) + '(' + x.sheet.of + '種のうち)</span>' : '') +
            '<div class="pv" data-i="' + ok.indexOf(x) + '"><img src="' + esc(x.png) + '" draggable="false"><span class="pvx"></span><span class="pvh">押すと拡大</span><div class="lens"></div></div><ul>' +
            x.checks.map(function (c) { return '<li class="' + (c.indexOf('⚠') === 0 ? 'w' : '') + '">' + esc(c) + '</li>'; }).join('') + '</ul>' + cmpHtml(x) + (x.sheet ? '<span class="src">ファイルは、上の台紙にまとめています</span>' :
              '<a href="' + esc(x.pdf) + '" target="_blank">PDF を開く</a><a class="getai" data-i="' + ok.indexOf(x) + '" href="' + esc(x.ai) + '" download="' + esc(x.name) + '.ai">AI を保存</a>') + '</div>'
            : '<div class="r ng"><b>' + esc(it.productName) + '</b> <span class="chip">' + (x.kind === 'sticker' ? '副資材シール' : 'カートン') + '</span><br>作れませんでした：' + esc(x.error) + '</div>';
        }).join('') + '</div>';
        if (ng) msg(ng + '件が作れませんでした。「戻る」で直してください', 'bad');
        else msg(ok.length + '件の下書きができました。絵を見て、よければ「確定する」', 'good');
        $('.go').disabled = ng > 0 || ok.length === 0;
        $$('.crchk').forEach(function (c) { c.onchange = function () { c.closest('.cmp').classList.toggle('done', c.checked); gate2(); }; });
        wirePics();
        gotAi = {};
        $$('.getsheet').forEach(function (a) {   // 台紙の AI を受け取ったら、その台紙の商品を全部「保存済み」に
          a.addEventListener('click', function () {
            var s = sheets[+a.dataset.s], mem = ok.filter(function (x) { return x.sheet && x.sheet.name === s.name; });
            if (step === 3) markSaved(mem, '1つずつ受け取り').catch(function () {}); else mem.forEach(function (x) { gotAi['s' + ok.indexOf(x)] = x; });
          });
        });
        $$('.getai').forEach(function (a) {   // 確定の前に受け取った分は覚えておき、確定のときにまとめて記録する
          a.addEventListener('click', function () { var x = ok[+a.dataset.i]; if (step === 3) markSaved([x], '1つずつ受け取り').catch(function () {}); else gotAi[a.dataset.i] = x; });
        });
        gate2();
      }).catch(fail);
    }
    if (step === 2) {
      $('.go').disabled = true;
      var ok = draft.results.filter(function (x) { return x.ok; });
      var picks = {};   // 汎用の型で選んだ注意文の組み合わせ。確定したら、種類ごとに覚えてもらう
      ok.forEach(function (x) {
        var it = items.filter(function (i) { return i.id === x.id; })[0];
        if (x.kind === 'sticker' && it && isGen(it) && fld(it, 'cautions')[2]) { picks[pickKey(it)] = fld(it, 'cautions')[2].split(','); cautionPicks[pickKey(it)] = picks[pickKey(it)]; }
      });
      return call('finalize', { folder: draft.folder, picks: picks, results: ok.map(function (x) { return { id: x.id, kind: x.kind, name: x.name, crOk: x.kind === 'sticker' }; }) }).then(function (r) {
        setStep(3);
        var me = ''; try { me = kintone.getLoginUser().name; } catch (e) { /* 名前なし */ }
        ok.forEach(function (x) { (stat[x.id] = stat[x.id] || {})[x.kind] = { at: r.at, by: me, saved: '', where: '', f: draft.folder, n: x.name }; });
        told();
        markSaved(Object.keys(gotAi).map(function (i) { return gotAi[i]; }), '1つずつ受け取り').catch(function () {}); gotAi = {};
        $('.body').insertAdjacentHTML('beforeend', '<div class="after">✓ ' + r.count + '件を確定しました(' + esc(r.at) + ')。作成の記録を残しました。<br><button type="button" class="saveall dlall">ダウンロードフォルダに保存</button> <button type="button" class="small pickdir">保存先のフォルダを選んで保存</button>' +
          '<div class="savehint">「ダウンロードフォルダに保存」を押すと、PDF と AI を1つのファイル(zip)にまとめて、パソコンの「ダウンロード」に入れます。開くときは、そのファイルをダブルクリックしてください。<br>' +
          '「保存先のフォルダを選んで保存」は、選んだフォルダに直接入れます。デスクトップ・ダウンロード・ドキュメントそのものと、ドライブのいちばん上は、ブラウザの決まりで選べません(その中に作ったフォルダなら選べます)。</div></div>');
        $('.dlall').onclick = dlAll; $('.pickdir').onclick = saveAll;
        msg('確定しました。右のボタンで、PDF と AI をまとめて保存できます', 'good');
        $('.body').scrollTop = $('.body').scrollHeight;
      }).catch(fail);
    }
  }

  // 副資材シールの見比べ欄:商品名・作品・©(タイトルマスターの字)と、できあがりの©の拡大を並べる。全部に印が付くまで確定できない
  function cmpHtml(x) {
    var c = x.cr; if (x.kind !== 'sticker' || !c) return '';
    var row = function (k, v) { return '<tr><th>' + k + '</th><td>' + v + '</td></tr>'; };
    return '<div class="cmp"><table>' + row('商品名', esc(c.product)) +
      row('作品', c.manual ? '<b class="ng">タイトルマスターから入れていません(手で入れた表記)</b>'
        : esc(c.title) + (c.id ? ' <small>' + esc(c.id) + '</small>' : '') + (c.verified ? ' <span class="okm">確認済み</span>' : ' <b class="ng">マスターで未確認</b>') + ' <small>' + esc(c.form) + '</small>') +
      row('©', '<span class="crtxt">' + esc(c.text) + '</span>') + '</table>' +
      (c.png ? '<div class="cap">できあがったシールの©(拡大)</div><img class="crimg" src="' + esc(c.png) + '">' : '<div class="cap">この型は©の場所が決まっていないので、上の絵で確かめてください</div>') +
      (c.holder === 'differ' ? '<div class="ng">権利元が違います：' + SRC.label + '「' + esc(c.holderA) + '」／タイトルマスター「' + esc(c.holderB) + '」</div>' : '') +
      (c.memo ? '<div class="memo">タイトルマスターの特記事項：' + esc(c.memo) + '</div>' : '') +
      (c.link ? '<a href="' + esc(c.link) + '" target="_blank" rel="noopener">タイトルマスターのこの行を開く</a>' : '') +
      '<label><input type="checkbox" class="crchk"> ' + (c.manual ? '監修済みの表記と見比べて、©が同じだと確かめました' : 'この商品はこの作品で合っていて、絵の©も同じだと確かめました') + '</label></div>';
  }
  function gate2() {
    if (step !== 2) return;
    var all = $$('.crchk'), left = all.filter(function (c) { return !c.checked; }).length;
    var bad = draft.results.some(function (x) { return !x.ok; });
    if (left) msg('副資材シールの見比べが あと' + left + '件 残っています(商品名・作品・©を見て、印を付けてください)', 'bad');
    else if (all.length && !bad) msg('見比べが済みました。よければ「確定する」', 'good');
    $('.go').disabled = bad || left > 0 || !draft.results.some(function (x) { return x.ok; });
  }

  // ---------- できあがりの絵を大きく見る:虫めがね(マウスを置いた所)と、拡大表示(絵を押す) ----------
  var pics = [], V = null;
  // 実物の何倍で映っているか(画面の細かさは機械で違うので目安)。絵に写した範囲の幅(mm)と、画面での幅(px)から出す
  function realScale(p, w) { return p && p.mm && p.mm[0] ? w / (p.mm[0] / 25.4 * 96) : 0; }
  function times(k) { return k ? '実物の 約' + (k >= 10 ? Math.round(k) : Math.round(k * 10) / 10) + '倍' : ''; }
  function wirePics() {
    var sw = $('.lzon'); if (!sw) return;
    var on = '1'; try { on = localStorage.getItem('fk-lens') || '1'; } catch (e) { /* 覚えられなくても動く */ }
    sw.checked = on === '1';
    sw.onchange = function () { try { localStorage.setItem('fk-lens', sw.checked ? '1' : '0'); } catch (e) { /* 同上 */ } };
    $$('.pv').forEach(function (pv) {
      var img = pv.querySelector('img'), lens = pv.querySelector('.lens'), p = pics[+pv.dataset.i];
      var say = function () { pv.querySelector('.pvx').textContent = times(realScale(p, img.clientWidth)); };
      if (img.complete && img.naturalWidth) say(); else img.onload = say;
      pv.onmousemove = function (e) {
        var b = img.getBoundingClientRect(), mx = e.clientX - b.left, my = e.clientY - b.top, Z = 3, D = 240;
        if (!sw.checked || mx < 0 || my < 0 || mx > b.width || my > b.height) { lens.style.display = 'none'; return; }
        lens.style.display = 'block';
        lens.style.left = (img.offsetLeft + mx - D / 2) + 'px'; lens.style.top = (img.offsetTop + my - D / 2) + 'px';
        lens.style.backgroundImage = 'url("' + img.src + '")';
        lens.style.backgroundSize = (b.width * Z) + 'px ' + (b.height * Z) + 'px';
        lens.style.backgroundPosition = (D / 2 - mx * Z) + 'px ' + (D / 2 - my * Z) + 'px';
      };
      pv.onmouseleave = function () { lens.style.display = 'none'; };
      pv.onclick = function () { lens.style.display = 'none'; view(+pv.dataset.i); };
    });
  }
  // 拡大表示:小窓の上に重ねる。ホイールで拡大・縮小(マウスの位置を中心に)、押したまま動かして移動、← → で前後の絵、Esc で閉じる
  function view(i) {
    if (!V) {
      var el = document.createElement('div'); el.className = 'fkv';
      el.innerHTML = '<div class="vbar"><b class="vt"></b><span class="vn"></span><button type="button" class="small vm" title="縮小">−</button><span class="vk"></span><button type="button" class="small vp" title="拡大">＋</button>' +
        '<button type="button" class="small vfit">全体を見る</button><button type="button" class="small vx">✕ 閉じる</button></div>' +
        '<div class="vstage"><img class="vimg" draggable="false"><button type="button" class="varr vl" title="前の絵">‹</button><button type="button" class="varr vr" title="次の絵">›</button>' +
        '<div class="vmini"><img draggable="false"><i></i></div></div>' +
        '<div class="vfoot"><span>ホイール：拡大・縮小</span><span>押したまま動かす：見たい所へ</span><span>← →：前後の絵</span><span>Esc：閉じる</span></div>';
      root.appendChild(el);
      V = { el: el, i: 0, s: 1, x: 0, y: 0, img: el.querySelector('.vimg'), stage: el.querySelector('.vstage') };
      var q = function (s) { return el.querySelector(s); };
      V.draw = function () {
        var W = V.stage.clientWidth, H = V.stage.clientHeight, nw = V.img.naturalWidth, nh = V.img.naturalHeight;
        if (!nw) return;
        // 絵が枠より小さい向きは真ん中に、大きい向きは端より外へ行かないように
        var fx = nw * V.s <= W, fy = nh * V.s <= H;
        V.x = fx ? (W - nw * V.s) / 2 : Math.min(0, Math.max(W - nw * V.s, V.x));
        V.y = fy ? (H - nh * V.s) / 2 : Math.min(0, Math.max(H - nh * V.s, V.y));
        V.img.style.transform = 'translate(' + V.x + 'px,' + V.y + 'px) scale(' + V.s + ')';
        q('.vk').textContent = times(realScale(pics[V.i], nw * V.s));
        var mini = q('.vmini'), box = mini.querySelector('i');
        mini.style.display = fx && fy ? 'none' : 'block';
        box.style.left = Math.max(0, -V.x / V.s / nw * 100) + '%'; box.style.top = Math.max(0, -V.y / V.s / nh * 100) + '%';
        box.style.width = Math.min(100, W / V.s / nw * 100) + '%'; box.style.height = Math.min(100, H / V.s / nh * 100) + '%';
      };
      V.fit = function () { var nw = V.img.naturalWidth, nh = V.img.naturalHeight; if (!nw) return; V.min = Math.min(V.stage.clientWidth / nw, V.stage.clientHeight / nh) * 0.96; V.s = V.min; V.draw(); };
      V.zoom = function (k, cx, cy) {   // (cx, cy) の下にある所を動かさずに、k 倍する
        var ns = Math.min(Math.max(V.s * k, V.min || 0.05), 3);
        V.x = cx - (cx - V.x) * ns / V.s; V.y = cy - (cy - V.y) * ns / V.s; V.s = ns; V.draw();
      };
      V.show = function (n) {
        V.i = (n + pics.length) % pics.length; var p = pics[V.i];
        q('.vt').textContent = p.title; q('.vn').textContent = pics.length > 1 ? (V.i + 1) + ' / ' + pics.length + ' 枚目' : '';
        q('.vl').style.display = q('.vr').style.display = pics.length > 1 ? '' : 'none';
        V.img.onload = V.fit; V.img.src = p.png; q('.vmini img').src = p.png;
        if (V.img.complete && V.img.naturalWidth) V.fit();
      };
      V.close = function () { el.classList.remove('on'); };
      var mid = function () { return [V.stage.clientWidth / 2, V.stage.clientHeight / 2]; };
      q('.vx').onclick = V.close; q('.vfit').onclick = V.fit;
      q('.vp').onclick = function () { var m = mid(); V.zoom(1.4, m[0], m[1]); };
      q('.vm').onclick = function () { var m = mid(); V.zoom(1 / 1.4, m[0], m[1]); };
      q('.vl').onclick = function () { V.show(V.i - 1); }; q('.vr').onclick = function () { V.show(V.i + 1); };
      V.stage.addEventListener('wheel', function (e) {
        e.preventDefault(); var b = V.stage.getBoundingClientRect();
        V.zoom(Math.exp(-e.deltaY * 0.0015), e.clientX - b.left, e.clientY - b.top);
      }, { passive: false });
      V.stage.addEventListener('mousedown', function (e) {
        if (e.target.closest('button')) return;
        e.preventDefault(); var sx = e.clientX - V.x, sy = e.clientY - V.y; V.stage.classList.add('drag');
        var mv = function (ev) { V.x = ev.clientX - sx; V.y = ev.clientY - sy; V.draw(); };
        var up = function () { V.stage.classList.remove('drag'); document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); };
        document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
      });
      V.stage.addEventListener('dblclick', function (e) { if (e.target.closest('button')) return; var b = V.stage.getBoundingClientRect(); V.zoom(2, e.clientX - b.left, e.clientY - b.top); });
      document.addEventListener('keydown', function (e) {   // 開いている間だけ。下の画面にキーが届かないようにする
        if (!el.classList.contains('on') || !root.classList.contains('on')) return;
        var k = e.key, m = mid();
        if (k === 'Escape') V.close(); else if (k === 'ArrowLeft') { if (pics.length > 1) V.show(V.i - 1); } else if (k === 'ArrowRight') { if (pics.length > 1) V.show(V.i + 1); }
        else if (k === '+' || k === ';') V.zoom(1.4, m[0], m[1]); else if (k === '-') V.zoom(1 / 1.4, m[0], m[1]); else return;
        e.preventDefault(); e.stopPropagation();
      }, true);
      window.addEventListener('resize', function () { if (el.classList.contains('on')) V.draw(); });
    }
    V.el.classList.add('on'); V.show(i);
  }

  // ---------- まとめてフォルダに保存(確定のあと) ----------
  // 保存先はその場で選ぶ(共有ドライブのフォルダも選べる)。同じ名前のファイルがあるときは、上書きの前に必ず聞く。
  function saveList() {
    var files = [], done = draft.results.filter(function (x) { return x.ok; }), seen = {};
    done.forEach(function (x) {
      if (seen[x.name]) return; seen[x.name] = 1;   // 台紙にまとめた商品は、同じファイルを1回だけ保存する
      files.push({ name: x.name + '.pdf', url: x.pdf }); files.push({ name: x.name + '.ai', url: x.ai });
    });
    return { files: files, done: done };
  }
  // フォルダを選ばない保存:全部を1つのファイル(zip。中身は縮めずそのまま)にまとめて、ふつうのダウンロードで渡す
  function crc32(u8) {
    var t = crc32.t || (crc32.t = (function () { var a = [], n, k, c; for (n = 0; n < 256; n++) { c = n; for (k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; a[n] = c >>> 0; } return a; })());
    var c = 0xFFFFFFFF; for (var i = 0; i < u8.length; i++) c = t[(c ^ u8[i]) & 255] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }
  function zipBlob(list) {   // list: [{name, data(Uint8Array)}]。名前は UTF-8(日本語の名前がそのまま出る)
    var enc = new TextEncoder(), parts = [], cen = [], off = 0;
    var le = function (n, b) { var a = []; for (var i = 0; i < b; i++) a.push((n >>> (8 * i)) & 255); return a; };
    list.forEach(function (f) {
      var nm = enc.encode(f.name), crc = crc32(f.data), sz = f.data.length;
      var mid = [].concat(le(20, 2), le(0x0800, 2), le(0, 2), le(0, 2), le(0x21, 2), le(crc, 4), le(sz, 4), le(sz, 4), le(nm.length, 2), le(0, 2));
      parts.push(new Uint8Array([0x50, 0x4b, 3, 4].concat(mid)), nm, f.data);
      cen.push({ h: [0x50, 0x4b, 1, 2].concat(le(20, 2), mid, le(0, 2), le(0, 2), le(0, 2), le(0, 4), le(off, 4)), nm: nm });
      off += 4 + mid.length + nm.length + sz;
    });
    var cs = 0; cen.forEach(function (c) { parts.push(new Uint8Array(c.h), c.nm); cs += c.h.length + c.nm.length; });
    parts.push(new Uint8Array([0x50, 0x4b, 5, 6].concat(le(0, 2), le(0, 2), le(list.length, 2), le(list.length, 2), le(cs, 4), le(off, 4), le(0, 2))));
    return new Blob(parts, { type: 'application/zip' });
  }
  function dlAll() {
    var L = saveList(), d = new Date(), z = function (n) { return (n < 10 ? '0' : '') + n; };
    var zname = '副資材・カートン_' + d.getFullYear() + z(d.getMonth() + 1) + z(d.getDate()) + '_' + z(d.getHours()) + z(d.getMinutes()) + '.zip';
    msg('まとめています…'); $('.go').disabled = true;
    Promise.all(L.files.map(function (f) {
      return fetch(f.url).then(function (r) { if (!r.ok) throw new Error(f.name + ' を取り出せませんでした'); return r.arrayBuffer(); }).then(function (b) { return { name: f.name, data: new Uint8Array(b) }; });
    })).then(function (list) {
      var a = document.createElement('a'); a.href = URL.createObjectURL(zipBlob(list)); a.download = zname; document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
      $('.go').disabled = false;
      var done = '「ダウンロード」に「' + zname + '」を保存しました(PDF と AI ' + L.files.length + ' 個入り)。';
      msg(done, 'good');
      return markSaved(L.done, 'ダウンロード').then(function () { msg(done + '保存済みの印を付けました', 'good'); }, function () {});
    }).catch(function (e) { $('.go').disabled = false; msg('保存できませんでした：' + (e && e.message ? e.message : e), 'bad'); });
  }
  function saveAll() {
    if (!window.showDirectoryPicker) return msg('このブラウザではフォルダを選んで保存できません。「ダウンロードフォルダに保存」を使ってください', 'bad');
    var L = saveList(), files = L.files, done = L.done;
    var dir;
    window.showDirectoryPicker({ id: 'bcr-fukushizai', mode: 'readwrite' }).then(function (d) {
      dir = d; msg('保存しています…');
      return Promise.all(files.map(function (f) { return dir.getFileHandle(f.name).then(function () { return f.name; }, function () { return null; }); }));
    }).then(function (exist) {
      exist = exist.filter(Boolean);
      if (exist.length && !window.confirm('このフォルダには、同じ名前のファイルが ' + exist.length + ' 個あります。上書きしますか?\n\n' + exist.slice(0, 6).join('\n') + (exist.length > 6 ? '\nほか' : ''))) return 0;
      return files.reduce(function (p, f) {
        return p.then(function () {
          return fetch(f.url).then(function (r) { if (!r.ok) throw new Error(f.name + ' を取り出せませんでした'); return r.blob(); }).then(function (b) {
            return dir.getFileHandle(f.name, { create: true }).then(function (h) { return h.createWritable(); }).then(function (w) { return w.write(b).then(function () { return w.close(); }); });
          });
        });
      }, Promise.resolve()).then(function () { return files.length; });
    }).then(function (n) {
      if (!n) return msg('保存をやめました');
      msg('フォルダ「' + dir.name + '」に ' + n + ' 個のファイルを保存しました', 'good');
      return markSaved(done, dir.name).then(function () { msg('フォルダ「' + dir.name + '」に ' + n + ' 個のファイルを保存しました。保存済みの印を付けました', 'good'); },
        function () { msg('フォルダ「' + dir.name + '」に ' + n + ' 個のファイルを保存しました(保存済みの印は付けられませんでした)', 'good'); });
    }).catch(function (e) {
      if (e && e.name === 'AbortError') return msg('フォルダが選ばれませんでした。「ダウンロードフォルダに保存」なら、フォルダを選ばずに保存できます');
      msg('保存できませんでした：' + (e && e.message ? e.message : e), 'bad');
    });
  }

  // ---------- 入口:一覧「副資材・カートン」のときだけボタンを出す ----------
  window.BCR_FUKU = { open: open, show: show, status: function () { return loadStat().then(function () { return stat; }); },
    set onChange(f) { onChange = f; } };   // show: 印を押したときの小窓。onChange: 印が変わったら呼ぶ(進捗表の表が入れる)   // status: 作成済み・保存済みの早見表(進捗表の表に印を出すとき用)   // 進捗表の表(別の枠の中)から呼ぶ入口: parent.BCR_FUKU.open([レコード番号…])
  function onIndex(ev) {
    if (APP !== 852 || ev.viewName !== CONFIG.view) return ev;   // ボタンを足すのは商品管理表の専用一覧だけ。進捗表は表の道具列のボタンから開く
    if (document.querySelector('.fk-open')) return ev;   // 古い登録(ファイル版)が残っていても、ボタンは1つだけ
    var b = document.createElement('button'); b.className = 'fk-open'; b.type = 'button'; b.textContent = '副資材・カートンを作る';
    b.onclick = open;
    build();   // 見た目(ボタンの色)を先に入れておく
    kintone.app.getHeaderMenuSpaceElement().appendChild(b);
    return ev;
  }
  if (MADO) MADO.feature('fukushizai', { 'app.record.index.show': onIndex });   // 窓口から呼ばれる
  else kintone.events.on('app.record.index.show', onIndex);                      // 単体で登録されたとき
})();
