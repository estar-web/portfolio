#!/usr/bin/env node
/**
 * WordPress 時代の実績データ（src/data/fixtures）を microCMS へ登録する移行スクリプト。
 *
 *   npm run microcms:import              … 登録内容の確認のみ（何も書き込まない）
 *   npm run microcms:import -- --execute … 実際に登録する
 *
 * 必要な環境変数（.env）:
 *   MICROCMS_SERVICE_DOMAIN  サービスID
 *   MICROCMS_WRITE_API_KEY   works の GET・PUT 権限と「メディアのアップロード」権限を付けたキー
 *
 * 実行すると、実績のサムネイル画像を microCMS のメディアにアップロードしてから実績を登録します。
 * 画像は microcms/thumbnails/<実績ID>.<拡張子> があればそれを使い、なければ公開中の WordPress サイトからダウンロードします。
 * 5MB を超える画像は画像なしで登録し、最後に一覧で知らせます（管理画面からサムネイルを設定してください）。
 * すでに登録済みの ID は飛ばすので、途中で失敗しても再実行で続きから登録できます。
 */
import { readFile, readdir } from 'node:fs/promises';
import { basename, extname } from 'node:path';

const EXECUTE = process.argv.includes('--execute');
const MAX_MEDIA_BYTES = 5 * 1024 * 1024; // マネジメント API のアップロード上限

try {
  process.loadEnvFile('.env');
} catch {
  // .env がなければ環境変数をそのまま使う
}

const serviceDomain = process.env.MICROCMS_SERVICE_DOMAIN;
const writeKey = process.env.MICROCMS_WRITE_API_KEY;

if (EXECUTE && (!serviceDomain || !writeKey)) {
  console.error('MICROCMS_SERVICE_DOMAIN と MICROCMS_WRITE_API_KEY を .env に設定してください。');
  process.exit(1);
}

const readJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const works = await readJson('../src/data/fixtures/works.json');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** その ID のコンテンツがすでに登録されているか */
async function exists(endpoint, id) {
  const res = await fetch(`https://${serviceDomain}.microcms.io/api/v1/${endpoint}/${encodeURIComponent(id)}?fields=id`, {
    headers: { 'X-MICROCMS-API-KEY': writeKey },
  });
  if (res.status === 404) return false;
  if (res.ok) return true;
  throw new Error(`${endpoint}/${id} の確認に失敗しました: HTTP ${res.status}（移行用キーに GET 権限があるか確認してください）`);
}

/** コンテンツ ID を指定して公開状態で登録する */
async function putContent(endpoint, id, content) {
  const res = await fetch(`https://${serviceDomain}.microcms.io/api/v1/${endpoint}/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { 'X-MICROCMS-API-KEY': writeKey, 'Content-Type': 'application/json' },
    body: JSON.stringify(content),
  });
  if (!res.ok) throw new Error(`${endpoint}/${id} の登録に失敗しました: HTTP ${res.status} ${await res.text()}`);
}

const LOCAL_THUMBNAILS_DIR = new URL('../microcms/thumbnails/', import.meta.url);
const IMAGE_TYPES = { '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif' };

/** microcms/thumbnails にある差し替え用の画像（拡張子を除いたファイル名 = 実績 ID） */
const localThumbnails = new Map(
  (await readdir(LOCAL_THUMBNAILS_DIR).catch(() => []))
    .filter((name) => IMAGE_TYPES[extname(name).toLowerCase()])
    .map((name) => [basename(name, extname(name)), name]),
);

/** サムネイル画像の取得元。手元の差し替え画像があればそちらを使う */
function thumbnailSource(work) {
  const localName = localThumbnails.get(work.id);
  if (localName) {
    return { label: `microcms/thumbnails/${localName}`, file: new URL(localName, LOCAL_THUMBNAILS_DIR), ext: extname(localName) };
  }
  if (work.thumbnail) {
    return { label: work.thumbnail.url, url: work.thumbnail.url, ext: extname(new URL(work.thumbnail.url).pathname) };
  }
  return undefined;
}

/** 画像を読み込む（手元のファイル、または公開中のサイトからダウンロード） */
async function loadImage(source) {
  if (source.file) {
    return new Blob([await readFile(source.file)], { type: IMAGE_TYPES[source.ext.toLowerCase()] });
  }
  const res = await fetch(source.url);
  if (!res.ok) throw new Error(`画像の取得に失敗しました: ${source.url} (HTTP ${res.status})`);
  return res.blob();
}

/** 画像をファイル名 filename で microCMS のメディアにアップロードし、その URL を返す */
async function uploadImage(blob, filename) {
  const form = new FormData();
  form.append('file', blob, filename);
  const upload = await fetch(`https://${serviceDomain}.microcms-management.io/api/v1/media`, {
    method: 'POST',
    headers: { 'X-MICROCMS-API-KEY': writeKey },
    body: form,
  });
  if (!upload.ok) throw new Error(`画像のアップロードに失敗しました: HTTP ${upload.status} ${await upload.text()}`);
  return (await upload.json()).url;
}

console.log(EXECUTE ? '== microCMS へ登録します ==' : '== 確認のみ（--execute を付けると登録します） ==');

// 公開日時の並びを保つため、古いものから順に登録する
const oldestFirst = [...works].sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
const oversized = [];
for (const work of oldestFirst) {
  const source = thumbnailSource(work);
  console.log(`[works] ${work.id}: ${work.customer}（カテゴリ: ${work.categories.join('、')}）${source ? `（画像: ${source.label}）` : ''}`);
  if (!EXECUTE) continue;
  if (await exists('works', work.id)) {
    console.log('  → 登録済みのため飛ばします');
    continue;
  }

  let thumbnail;
  if (source) {
    const blob = await loadImage(source);
    if (blob.size > MAX_MEDIA_BYTES) {
      console.log(`  → 画像が 5MB を超えている（${(blob.size / 1024 / 1024).toFixed(1)}MB）ため、画像なしで登録します`);
      oversized.push(`${work.id}: ${source.label}`);
    } else {
      thumbnail = await uploadImage(blob, `${work.id}${source.ext}`);
    }
  }
  await putContent('works', work.id, {
    title: work.title,
    customer: work.customer,
    thumbnail,
    // セレクトフィールドは配列で送る。GET で返ってくる形と同じ「選択肢の文言」の配列にしている（未検証）
    categories: work.categories,
    url: work.url,
    pages: work.pages,
    area: work.area,
    period: work.period,
    comment: work.comment,
  });
  console.log(`  → 登録しました${thumbnail ? '（画像あり）' : ''}`);
  await sleep(1000);
}

if (oversized.length > 0) {
  console.log('\n画像が 5MB を超えていたため、画像なしで登録した実績です。管理画面からサムネイルを設定してください:');
  for (const line of oversized) console.log(`  ${line}`);
}
console.log(EXECUTE ? '登録が完了しました。' : `実績 ${works.length} 件を登録予定です。`);
