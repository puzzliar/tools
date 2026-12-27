# 削減アミダクジ — 運営ツール

リアル交渉ゲーム「削減アミダクジ」の運営ツール一式。

- **集計ツール** (`tool.html`): ディーラー用。セッション管理／物品リスト／場所決め投票／本戦集計／最終結果
- **発表ツール** (`present.html`): プレイヤー卓のスクリーン用。ルール説明／タイマー／結果発表
- **共通処理** (`common.js`): 両ツールのログイン・通信。変更したら、両 HTML の `common.js?v=` の番号も上げる（古い版が端末に残るのを防ぐため）
- **ランディング** (`index.html`): 上記2ツールへのリンク

集計ツールの画面下に常に出ている「発表リモコン」から、発表ツールのスライド送り・戻しとタイマーの開始・停止・±1分を操作できます。BroadcastChannel でつなぐため、**両ツールを同じ端末の同じブラウザ（別ウィンドウ）で開いているとき**だけ使えます。タイマーが動いていないスライドでは「次へ」でタイマーが動き、動作中は「次へ」を2回押すと次のスライドへ進みます。

最終結果は、発表ツールの画面のどこかを押すか「次へ」を押すごとに、プラス収支の下位 → 1位 → マイナス収支の上位 → 下位の順で1つの順位ずつ開示されます（同率の人は同時）。「全員開示」と「開示をリセット」は、最終結果のスライドを出している間、発表リモコンに出ます。

発表ツールは、読み込んだ公演の内容でスライドを動かします。通信を待つのは結果を発表する移動（場所決めの結果・各ラウンドの集計後・最終結果）だけです。集計ツールは、通信が切れても操作を続けられ、未保存の内容をつながったときに自動で送ります。

Google ログインの有効期限は1時間ですが、開いている間は自動で延長します。延長できなかったときは画面上部に「ログインし直す」が出て、入力中の内容やスライドを残したまま別の画面でログインし直せます。

奇数人の公演で加わる空席は、運営が最後の番号（15人なら16番）のプレイヤーとして集計ツールから投票できます。投票しないターンがあっても投票権は失いません。発表ツールには、この番号も投票したことも出しません。

最終ラウンドの結果と振り返りでは、換金対象の最終生存者（ルートの短い順。同率は始点がAに近い方）を金・銀・銅の色と「1位」「2位」「3位」で示します。1位のみ換金の公演では1位だけです。

本戦の投票は、マイナス・プラスとも1人が何枚でも入力できます。同じ種類を2枚以上出した人は、無効票も枚数に数えて、その種類が全て無効になります（投票権は維持）。1枚ずつなら両方とも有効です。無効になった票は、永久ロックの回数にも数えません。

データストアは Supabase（`wiqnmebudaadwqdaxwko`）を共有しているため、両ツールは同じセッションを参照します。

---

## 🌐 公開URL

リポジトリ `puzzliar/tools`（GitHub Pages、カスタムドメイン `tools.puzzliar.jp`）の `amida/` フォルダとして配信しています。

- ランディング: https://tools.puzzliar.jp/amida/
- 集計ツール: https://tools.puzzliar.jp/amida/tool.html
- 発表ツール: https://tools.puzzliar.jp/amida/present.html

旧URL `amida.puzzliar.jp`（リポジトリ `puzzliar/amida-tools`）は新URLへの転送専用です。

---

## 🔧 更新（バージョンアップ時）

新版を入手したら、`amida/tool.html` / `amida/present.html` を差し替えてコミット → プッシュ。  
数分以内に GitHub Pages が再ビルドされ自動反映されます。

```bash
# 例
cp ~/Downloads/amida_tool_v6.4.html amida/tool.html
cp ~/Downloads/amida_present_v6.4.html amida/present.html
git add amida/tool.html amida/present.html
git commit -m "update to v6.4"
git push
```

---

## ⚠️ 重要事項

### Supabase Anon Key の公開について

両 HTML には Supabase の Anon Key が埋め込まれています。Anon Key は public とすることを前提とした鍵で、データベース側の Row Level Security (RLS) で守られています。リポジトリを public にしても Anon Key の漏洩はセキュリティ上の問題になりません。

ただし、`amida_sessions` テーブルが現状 RLS 未設定で全アクセス可能の場合、Supabase Dashboard で適切な RLS ポリシーを設定することを推奨します。

### Supabase プロジェクトの状態

無料プランは1週間以上 inactive で自動 pause されます。長期間使わない予定がある場合は Supabase Dashboard で定期的にアクセス／プロジェクトを restore してください。

---

## 📂 ファイル構成

```
tools/（リポジトリ直下）
├─ CNAME            # tools.puzzliar.jp
├─ index.html       # ツール一覧
└─ amida/
   ├─ index.html    # ランディングページ
   ├─ tool.html     # 集計ツール
   ├─ present.html  # 発表ツール
   ├─ medals/       # メダル画像
   ├─ AUTH_SETUP.md / setup_auth.sql / setup_session_kind.sql
   └─ README.md     # このファイル
```

---

最終更新: 2026-11-23（tools.puzzliar.jp/amida/ へ移転）
