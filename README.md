# Code:HOSHI ポートフォリオ（Astro + microCMS）

https://free-star-work.com/ のソースです。WordPress のオリジナルテーマから、Astro（静的サイト）+ microCMS に作り直しました。
見た目は公開中の WordPress 版と同じになるよう、SCSS（FLOCSS）をそのまま移植しています。

| 役割 | 使っているもの |
| --- | --- |
| サイト生成 | Astro 7（静的出力。`dist/` に HTML を書き出す） |
| 制作実績の管理 | microCMS（制作実績 `works` と非公開実績 `private-works` の 2 API） |
| スタイル | Sass + PostCSS（autoprefixer / css-declaration-sorter / postcss-sort-media-queries） |
| スライダー | Swiper |
| お問い合わせ | 外部フォームサービス（Formspree など）へ送信 |

```
src/
  pages/            … ページ（/、/works/、/works/[id]/、/works/category/[id]/、/contact/）
  components/       … ヘッダー・フッター・実績一覧などの部品
  layouts/          … <head>（タイトル・OGP・GA・GTM）を含む共通レイアウト
  lib/microcms.ts   … microCMS からのデータ取得（未設定時は仮データを使う）
  data/fixtures/    … 仮データ兼、移行データ（WordPress から抽出した実績 20 件）
  scripts/          … ブラウザで動く JS（メニュー、スライダー、フォーム送信）
  styles/           … WordPress テーマから移した SCSS
public/             … 画像・.htaccess（旧 URL からの転送）
microcms/schema/    … microCMS にインポートする API スキーマ
microcms/thumbnails/ … 移行時に WordPress の画像の代わりに登録するサムネイル
scripts/            … 移行スクリプト・デプロイスクリプト
deploy/             … rsync で消してはいけないファイルの一覧
```

## 開発

Node.js 22.23 以上が必要です（`.nvmrc` は 24）。

```bash
nvm use
```

```bash
npm ci
```

```bash
npm run dev
```

http://localhost:4321/ で確認できます。`.env` に microCMS の設定がなければ、`src/data/fixtures/` の仮データで表示されます。

```bash
npm run build
```

`dist/` に公開用のファイルが出力されます。

## 環境変数

`.env.example` を参考に `.env` に追記してください（`.env` は Git 管理外です）。

| 変数 | 用途 |
| --- | --- |
| `MICROCMS_SERVICE_DOMAIN` | microCMS のサービスID |
| `MICROCMS_API_KEY` | 読み取り用 API キー（GET 権限のみ） |
| `MICROCMS_WRITE_API_KEY` | 移行スクリプト専用（PUT 権限＋メディアのアップロード権限） |
| `PUBLIC_FORM_ENDPOINT` | お問い合わせフォームの送信先 URL |

## microCMS の準備

1. microCMS でサービスを作成します（Hobby プランで足ります。API は 2 つ使います）。
2. API を 2 つ作ります。どちらも「リスト形式」で、スキーマは JSON をインポートします。

   | API 名 | エンドポイント | スキーマ | サイトでの使い道 |
   | --- | --- | --- | --- |
   | 制作実績 | `works` | `microcms/schema/api-works.json` | トップのスライダー・実績一覧のカード・実績詳細 |
   | 非公開実績 | `private-works` | `microcms/schema/api-private-works.json` | 実績一覧の下の「その他の実績」の表だけ |

   インポートできない場合は、JSON の内容（フィールドID・種類）どおりに手で作ってください。セレクトフィールドは次のとおりです。**「複数選択」はフィールドを作るときにしか設定できず、あとから変えられない**ので、必ずオンにしてください。
   - 制作実績の「カテゴリ」: `LP`・`WordPress`・`サービスサイト`・`コーポレートサイト`・`デモサイト`・`ブランドサイト`・`店舗サイト`
   - 両方の「担当領域」: `ディレクション`・`デザイン`・`コーディング`

3. 「API キー」で 2 つのキーを作ります。
   - 読み取り用：全 API の GET のみ → `MICROCMS_API_KEY`
   - 移行用：全 API の GET・PUT、マネジメント API の「メディアのアップロード」「メディアの取得」「API情報の取得」 → `MICROCMS_WRITE_API_KEY`
4. WordPress の実績を移行します。まず確認だけ行い、内容に問題がなければ `--execute` を付けて実行します。実行すると、公開中の WordPress サイトからサムネイル画像をダウンロードして microCMS にアップロードします。登録済みの ID とアップロード済みの画像は飛ばすので、途中で失敗したらそのまま再実行してください。
   - 確認モードでも本登録でも、最初に 2 つの API のスキーマが `microcms/schema/` の JSON と合っているか（API・フィールドの有無、種類、複数選択、使う選択肢）を確かめます。合わなければ、直す箇所を表示して何も書き込まずに止まります。
   - 制作実績 11 件は `works` に、非公開実績 9 件は `private-works` に登録します。
   - 「個人整体 スッキリフワリ様」の LP は、ドメインが失効してサイトの公開が終わっているため、移行の対象から外しました（旧 URL は `/works/` へ転送）。
   - WordPress 時代のカテゴリ（お客様案件・その他など）は、サイトの種類（コーポレートサイト・サービスサイト・店舗サイトなど）で振り分け直してあります（`src/data/fixtures/works.json`）。
   - WordPress 時代の担当領域（「実装、コーディング」など自由な文章）は、すべて選択肢の「コーディング」にまとめて登録します。
   - 非公開実績の「管理用タイトル」は、公開リポジトリに実名を載せないよう案件概要と同じ文言にしてあります。サイトには出ないので、移行後に管理画面で実際の社名に書き換えても構いません。
   - `microcms/thumbnails/<実績ID>.webp` などがあれば、WordPress の画像の代わりにそれを登録します。5MB（API でアップロードできる上限）を超える画像は、画像なしで登録して最後に知らせます。
   - 「ドッグティースマイルLP」の元画像はページ全体のスクリーンショット（2560×16384px、21MB）なので、上部 2560×2560px を切り出した `microcms/thumbnails/dogteethsmile.webp` を登録します。サイトの枠はどれも画像の上部だけを表示するので、見た目は変わりません。

   ```bash
   npm run microcms:import
   ```

   ```bash
   npm run microcms:import -- --execute
   ```

5. 移行が終わったら、移行用キーは microCMS の管理画面で削除してください。

### 実績の入力ルール

- **公開できる実績は「制作実績」**、公開できない実績は **「非公開実績」** に入れます。
  - 制作実績は、トップのスライダー（新しい 10 件）・実績一覧のカード・実績詳細ページに出ます。**クライアント様 / 案件概要** が見出しとページタイトルになります。
  - 非公開実績は、実績一覧（`/works/`）の下の「その他の実績」の表にだけ出ます。列は「サイト概要・業務内容（担当領域）・担当ページ数・期間（制作期間）」です。サイト概要では社名を伏せてください。
  - どちらも **管理用タイトル** はサイトに出ません。
  - お客様のサイトが閉鎖されるなどして公開が終わった制作実績は、microCMS で削除（あとで戻せるようにするなら「公開終了」）してください。
- **担当領域** は選択肢（ディレクション・デザイン・コーディング）から複数選べます。サイトでは選んだ順に関係なく、この並びで「デザイン、コーディング」のように表示します。選択肢を増やしたときは、`src/lib/microcms.ts` の `AREA_ORDER` に足すと並び順が決まります（足さなければ後ろに並びます）。
- 一覧と表は公開日の新しい順です。
- カテゴリの選択肢と、URL に使う英字ID（`/works/category/corporate/` の `corporate`）・絞り込みナビの並び順の対応は、`src/lib/microcms.ts` の `CATEGORIES` に書いてあります。
  - 選択肢を増やす・文言を変えるときは、microCMS の選択肢と `CATEGORIES` の両方を直してから反映してください。
  - `CATEGORIES` にない選択肢が付いた実績があると、ビルドがエラーで止まります（知らないカテゴリのまま公開されないようにするため）。
  - 実績が 0 件のカテゴリ（今はブランドサイト）も、ナビと一覧ページは作ります。

## お問い合わせフォーム

Contact Form 7 の代わりに、外部のフォームサービスへ送信します（Formspree を想定）。

1. Formspree でフォームを作り、送信先 URL（`https://formspree.io/f/xxxxxxxx`）を `PUBLIC_FORM_ENDPOINT` に設定します。
2. 送信に成功すると `/contact/thanks/` に移動します。失敗したときはフォームの下に案内が出ます。
3. 送信される項目名：`name`（お名前）、`kana`（フリガナ）、`company`（会社名）、`email`、`tel`、`message`。`_gotcha` はスパム対策用の見えない欄です。

## デプロイ

今のサーバーのドキュメントルートへ、`dist/` を rsync で差分転送します。

> WordPress 時代の `.env` の接続設定は FTP（ポート 21）です。rsync には SSH 接続が必要なので、サーバー側で SSH を有効にして公開鍵を登録してください。SSH が使えないサーバーの場合は、デプロイ方法（FTP/SFTP での差分反映）を見直します。`deploy/rsync-exclude.txt` に書いたもの（`/sobolon/`、`/demo-lp/` など、サーバーにだけあるもの）は転送も削除もされません。

### 手動で反映する

`.env.deploy.local` に `DEPLOY_HOST` / `DEPLOY_USER` / `DEPLOY_PORT` / `DEPLOY_DOCROOT`（ドキュメントルート）を書いてから実行します。引数なしは dry-run です。

```bash
npm run build && scripts/deploy.sh
```

```bash
scripts/deploy.sh --execute
```

### microCMS の更新で自動反映する（GitHub Actions）

`.github/workflows/deploy.yml` が、master への push・手動実行・microCMS の Webhook でビルドと rsync を行います。**本番切り替えまでは動かないよう止めてあります**（リポジトリの Variables で `DEPLOY_ENABLED` を `true` にすると有効）。

- Secrets：`MICROCMS_SERVICE_DOMAIN`、`MICROCMS_API_KEY`、`PUBLIC_FORM_ENDPOINT`、`DEPLOY_HOST`、`DEPLOY_USER`、`DEPLOY_PORT`、`DEPLOY_DOCROOT`、`DEPLOY_SSH_KEY`（デプロイ用の秘密鍵）、`DEPLOY_KNOWN_HOSTS`（`ssh-keyscan -p ポート ホスト` の結果）
- microCMS 側：`works` と `private-works` の両方の API で「API設定 → Webhook → GitHub Actions」を追加し、トリガーイベント名を `microcms_update` にします。GitHub のトークンは、このリポジトリの Contents に読み書き権限を付けた fine-grained token を使います。

## WordPress からの切り替え手順

1. microCMS の準備と移行を済ませ、実データで `npm run build` が通ることを確認する。
2. Formspree を設定し、ローカルで送信テストをする。
3. サーバーのドキュメントルートを一覧し、`deploy/rsync-exclude.txt` を確定する。サーバーの既存 `.htaccess`（HTTPS 転送など）と `public/.htaccess` を見比べ、必要な設定を移す。
4. `scripts/deploy.sh` の dry-run で転送・削除の内容を確認してから反映する。
5. 旧 URL の転送（下表）と各ページを確認し、Search Console に `/sitemap-index.xml` を送信する。
6. WordPress 本体を削除するかどうかは、問題がないことを確認してから判断する。

### URL の変更

| WordPress | Astro |
| --- | --- |
| `/2025/05/04/createe/` など | `/works/createe/`（一覧は `public/.htaccess`） |
| 非公開実績の記事（`/2025/04/15/private6/` など） | `/works/`（詳細ページはなくなり、一覧の表にまとめる） |
| `/category/lp/`・`/category/wp/`・`/category/demo/` | `/works/category/lp/` など（同じ ID） |
| `/category/client/`・`/category/uncategorized/`・`/category/private/` | `/works/`（Astro 版に同じカテゴリがない） |
| `/works/`、`/contact/`、`/contact/thanks/` | 変更なし |

## WordPress 版からの主な変更点

- jQuery・WOW.js・animate.css をやめ、素の JavaScript に書き直しました（動きは同じです）。
- カテゴリを、お客様案件・その他・非公開実績から、サイトの種類（サービスサイト・コーポレートサイト・ブランドサイト・店舗サイト）に変えました。LP・WordPress・デモサイトはそのままです。
- 非公開実績は、ダミー画像のカードと詳細ページをやめ、別の API（`private-works`）で管理して、実績一覧の下の「その他の実績」の表にまとめました（2023 年 11 月〜2024 年 5 月の WordPress テーマと同じ見せ方です。当時の表にあった、ログイン中だけ出る URL の列は、静的サイトにはログインがないためなくしました）。
- 実績詳細の「目安価格（税抜）」は出さないことにし、microCMS の項目からも外しました。
- フッターの Works リンクが `/work/`（存在しないページ）になっていたのを `/works/` に直しました。
- トップの Skills（3 項目）と、Check セクションを載せない構成は、公開中のサイトに合わせています。Check セクションへのナビのリンクも外しました。
- All in One SEO の代わりに、タイトル・説明文・OGP・canonical・サイトマップを Astro 側で出力しています。
- OGP 画像・ファビコン・ホーム画面用アイコンは、WordPress の「サイトアイコン」と All in One SEO に設定されていた画像（`wp-content/uploads/2025/04/`）を `public/assets/images/` に移しました。ホーム画面用アイコンはテーマのクラゲの絵ではなく、サイトアイコンの「CODE:HOSHI」ロゴです。
