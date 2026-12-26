# AIファイルビューア

Illustrator の `.ai` をブラウザで開き、プレビューとレイヤーの表示/非表示の切り替えだけを行うツール（https://tools.puzzliar.jp/ai-viewer/）。編集・保存はしない。ファイルは端末内で処理し、どこにも送信しない。

## 仕組み

`.ai` は「PDF互換ファイルを作成」（Illustrator の初期設定でオン）で保存すると、中に PDF が入る。その PDF を同梱の PDF.js で描画し、PDF のレイヤー（オプショナルコンテンツ）を切り替える。

- `.ai` には再保存前の古いレイヤー定義が残るため、一覧には PDF の `Order` に載っているものと、絵の中で実際に使われているものだけを出す。
- 見えている範囲だけを表示倍率に合わせて描くので、拡大しても粗くならない。

## 制限

- 「PDF互換ファイルを作成」をオフにして保存したファイル、PostScript 形式（EPS・Illustrator 8 以前）は表示できない（理由を画面に出す）。
- 切り替えられるのは PDF 側に入っているレイヤーだけ。PDF 1.4 互換の古い `.ai` はレイヤー情報を持たない。
- CMYK・特色・オーバープリントは画面用の近似表示。色校正や入稿前の最終確認には使えない。

## PDF.js

`vendor/pdfjs/` は [`pdfjs-dist`](https://www.npmjs.com/package/pdfjs-dist) 6.5.438（Apache-2.0）の `legacy/build`・`cmaps`・`standard_fonts`・`wasm`・`iccs` のコピー（未改変。使わない QuickJS は除く）。更新するときは同じファイルを差し替える。
