/* AIファイルビューア：UI に依存しない純粋関数（ブラウザでは window.AiViewer、Node では require） */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AiViewer = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const MIN_SCALE = 0.02;
  const MAX_SCALE = 64;
  /** 100% 表示のときの 1pt あたりの CSS px */
  const CSS_PER_PT = 96 / 72;

  /** 先頭のバイト列から形式を判定する */
  function detectFormat(bytes) {
    if (bytes[0] === 0xc5 && bytes[1] === 0xd0 && bytes[2] === 0xd3 && bytes[3] === 0xc6) return 'postscript';
    let head = '';
    for (let i = 0; i < Math.min(bytes.length, 1024); i++) head += String.fromCharCode(bytes[i]);
    if (head.includes('%PDF-')) return 'pdf';
    if (head.includes('%!PS')) return 'postscript';
    return 'unknown';
  }

  /** 「PDF互換ファイルを作成」をオフにして保存した .ai に入る代替ページかどうか */
  function isPlaceholderText(text) {
    return /saved\s+without\s+PDF\b/i.test(text);
  }

  /**
   * PDF.js の Order（ID の文字列、または {name, order} の入れ子）を表示用の一覧にする。
   * PDF.js は Order で読み取れなかったレイヤーを名前なしの1組にして末尾へ足す。.ai では再保存前の
   * 古い定義がここに大量に入るので、実際に絵で使われているもの（usedIds）だけを残す。
   * 並びは Illustrator のレイヤーパネルと同じ（前面が上）。
   */
  function buildLayers(order, getGroup, usedIds) {
    const out = [];
    const seen = new Set();
    (function walk(items, depth) {
      for (const item of items || []) {
        if (typeof item === 'string') {
          const group = getGroup(item);
          if (!group || seen.has(item)) continue;
          seen.add(item);
          out.push({ id: item, name: group.name || '（名称なし）', depth, visible: !!group.visible });
        } else if (item && item.name === null) {
          walk(item.order.filter((id) => usedIds && usedIds.has(id)), depth);
        } else if (item && item.order) {
          out.push({ id: null, name: item.name, depth });
          walk(item.order, depth + 1);
        }
      }
    })(order, 0);
    return out;
  }

  function ptToMm(pt) {
    return Math.round((pt * 25.4 / 72) * 10) / 10;
  }

  function clampScale(scale) {
    return Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));
  }

  /** ページ全体を中央に収める表示位置 */
  function fitView(page, stage, margin) {
    const m = margin === undefined ? 24 : margin;
    const scale = clampScale(Math.min(
      Math.max(1, stage.width - m * 2) / page.width,
      Math.max(1, stage.height - m * 2) / page.height,
    ));
    return { scale, x: (stage.width - page.width * scale) / 2, y: (stage.height - page.height * scale) / 2 };
  }

  /** 点 (cx, cy) を動かさずに拡大・縮小する */
  function zoomAt(view, factor, cx, cy) {
    const scale = clampScale(view.scale * factor);
    const k = scale / view.scale;
    return { scale, x: cx - (cx - view.x) * k, y: cy - (cy - view.y) * k };
  }

  /** ページを見失わないよう、少なくとも一部が画面に残る位置に収める */
  function keepInView(view, page, stage) {
    const keep = 40;
    const w = page.width * view.scale;
    const h = page.height * view.scale;
    const clamp = (v, lo, hi) => Math.min(Math.max(v, Math.min(lo, hi)), Math.max(lo, hi));
    return {
      scale: view.scale,
      x: clamp(view.x, keep - w, stage.width - keep),
      y: clamp(view.y, keep - h, stage.height - keep),
    };
  }

  return { CSS_PER_PT, detectFormat, isPlaceholderText, buildLayers, ptToMm, fitView, zoomAt, keepInView };
});
