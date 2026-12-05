#!/usr/bin/env node
/**
 * WordPress 時代の実績データ（src/data/fixtures）を microCMS へ登録する移行スクリプト。
 *   - 制作実績（公開実績） src/data/fixtures/works.json         → works API
 *   - 非公開実績           src/data/fixtures/private-works.json → private-works API
 *
 *   npm run microcms:import              … 登録内容の確認のみ（何も書き込まない）
 *   npm run microcms:import -- --execute … 実際に登録する
 *
 * 必要な環境変数（.env）:
 *   MICROCMS_SERVICE_DOMAIN  サービスID
 *   MICROCMS_WRITE_API_KEY   移行用キー。works・private-works の GET・PUT 権限と、マネジメント API の
 *                            「メディアのアップロード」「メディアの取得」「API情報の取得」権限を付ける
 *
 * 登録の前に、microCMS の 2 つの API のスキーマが microcms/schema/ の JSON と合っているかを確かめます
 * （確認モードでも、環境変数があれば確かめます）。合わなければ何も書き込まずに止まります。
 *
 * 制作実績は、サムネイル画像を microCMS のメディアにアップロードしてから登録します。
 * 画像は microcms/thumbnails/<実績ID>.<拡張子> があればそれを使い、なければ公開中の WordPress サイトからダウンロードします。
 * 同じファイル名の画像がすでにアップロードされていれば、それを使い回します。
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
const hasCredentials = Boolean(serviceDomain && writeKey);

if (EXECUTE && !hasCredentials) {
  console.error('MICROCMS_SERVICE_DOMAIN と MICROCMS_WRITE_API_KEY を .env に設定してください。');
  process.exit(1);
}

const headers = { 'X-MICROCMS-API-KEY': writeKey };
const contentApi = `https://${serviceDomain}.microcms.io/api/v1`;
const managementApi = `https://${serviceDomain}.microcms-management.io/api`;

const readJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const joinList = (list) => (list ?? []).join('、') || 'なし';

/** 登録先の API ごとの設定。セレクトフィールド（カテゴリ・担当領域）は、選択肢の文言の配列で送る */
const TARGETS = [
  {
    endpoint: 'works',
    schemaPath: '../microcms/schema/api-works.json',
    items: await readJson('../src/data/fixtures/works.json'),
    withThumbnail: true,
    describe: (work) => `カテゴリ: ${joinList(work.categories)}／担当領域: ${joinList(work.area)}`,
    toContent: (work, thumbnail) => ({
      title: work.title,
      customer: work.customer,
      thumbnail,
      categories: work.categories,
      url: work.url,
      area: work.area,
      period: work.period,
      comment: work.comment,
    }),
  },
  {
    endpoint: 'private-works',
    schemaPath: '../microcms/schema/api-private-works.json',
    items: await readJson('../src/data/fixtures/private-works.json'),
    withThumbnail: false,
    describe: (work) => `担当領域: ${joinList(work.area)}／${work.pages ?? '-'}ページ／${work.period ?? '-'}`,
    toContent: (work) => ({
      title: work.title,
      customer: work.customer,
      area: work.area,
      pages: work.pages,
      period: work.period,
    }),
  },
];

// テキストとテキストエリアは、どちらも文字列で登録できるので同じものとして扱う
const TEXT_KINDS = new Set(['text', 'textArea']);
const sameKind = (a, b) => a === b || (TEXT_KINDS.has(a) && TEXT_KINDS.has(b));

/** microCMS の API のスキーマが microcms/schema/ の JSON と合っているかを確かめ、合わない点を返す */
async function findSchemaProblems(target) {
  // API がないとき、マネジメント API は 404 ではなく 500 を返すので、コンテンツ API で有無を先に確かめる
  const list = await fetch(`${contentApi}/${target.endpoint}?limit=0`, { headers });
  if (list.status === 404) {
    return [`API がありません（エンドポイント「${target.endpoint}」で、${target.schemaPath.replace('../', '')} をインポートして作ってください）`];
  }
  const res = await fetch(`${managementApi}/v1/apis/${target.endpoint}`, { headers });
  if (res.status === 403) return null;
  if (!res.ok) throw new Error(`${target.endpoint} のスキーマの取得に失敗しました: HTTP ${res.status} ${await res.text()}`);

  const actualFields = new Map((await res.json()).apiFields.map((field) => [field.fieldId, field]));
  const expectedFields = (await readJson(target.schemaPath)).apiFields;
  const problems = [];
  for (const expected of expectedFields) {
    const label = `${expected.fieldId}（${expected.name}）`;
    const actual = actualFields.get(expected.fieldId);
    if (!actual) {
      problems.push(`${label}: フィールドがありません（種類: ${expected.kind}）`);
      continue;
    }
    if (!sameKind(actual.kind, expected.kind)) {
      problems.push(`${label}: 種類が ${actual.kind} になっています（${expected.kind} で作り直してください）`);
      continue;
    }
    if (expected.kind === 'select') {
      if (expected.multipleSelect && !actual.multipleSelect) {
        problems.push(`${label}: 「複数選択」がオフです（あとから変えられないので、フィールドを作り直してください）`);
      }
      const options = new Set(actual.selectItems.map((item) => item.value));
      const used = new Set(target.items.flatMap((item) => item[expected.fieldId] ?? []));
      const missing = [...used].filter((value) => !options.has(value));
      if (missing.length > 0) problems.push(`${label}: 選択肢「${missing.join('」「')}」がありません`);
    }
  }
  return problems;
}

/** 2 つの API のスキーマを確かめ、合わなければ止める */
async function checkSchemas() {
  let ok = true;
  for (const target of TARGETS) {
    const problems = await findSchemaProblems(target);
    if (problems === null) {
      console.warn(`※ ${target.endpoint} のスキーマを確認できませんでした（移行用キーにマネジメント API の「API情報の取得」権限がありません）。確認せずに進みます。`);
      continue;
    }
    if (problems.length === 0) {
      console.log(`スキーマの確認（${target.endpoint}）: OK`);
      continue;
    }
    ok = false;
    console.error(`microCMS の ${target.endpoint} のスキーマが ${target.schemaPath.replace('../', '')} と合いません:`);
    for (const problem of problems) console.error(`  - ${problem}`);
  }
  if (!ok) {
    console.error('直してから再実行してください（何も登録していません）。');
    process.exit(1);
  }
}

/** アップロード済みの画像（ファイル名 → URL）。再実行で同じ画像を二重にアップロードしないために使う */
async function listUploadedMedia() {
  const uploaded = new Map();
  const limit = 100;
  let token;
  for (;;) {
    const query = new URLSearchParams({ limit: String(limit), ...(token ? { token } : {}) });
    const res = await fetch(`${managementApi}/v2/media?${query}`, { headers });
    if (res.status === 403) {
      console.warn('※ アップロード済みの画像を確認できませんでした（「メディアの取得」権限がありません）。画像は毎回アップロードします。');
      return uploaded;
    }
    if (!res.ok) throw new Error(`メディアの一覧の取得に失敗しました: HTTP ${res.status} ${await res.text()}`);
    const { media, token: nextToken } = await res.json();
    for (const item of media) uploaded.set(decodeURIComponent(new URL(item.url).pathname.split('/').pop()), item.url);
    if (media.length < limit || !nextToken) return uploaded;
    token = nextToken;
  }
}

/** その ID のコンテンツがすでに登録されているか */
async function exists(endpoint, id) {
  const res = await fetch(`${contentApi}/${endpoint}/${encodeURIComponent(id)}?fields=id`, { headers });
  if (res.status === 404) return false;
  if (res.ok) return true;
  throw new Error(`${endpoint}/${id} の確認に失敗しました: HTTP ${res.status}（移行用キーに GET 権限があるか確認してください）`);
}

/** コンテンツ ID を指定して公開状態で登録する */
async function putContent(endpoint, id, content) {
  const res = await fetch(`${contentApi}/${endpoint}/${encodeURIComponent(id)}`, {
    method: 'PUT',
    headers: { ...headers, 'Content-Type': 'application/json' },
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
  const upload = await fetch(`${managementApi}/v1/media`, { method: 'POST', headers, body: form });
  if (!upload.ok) throw new Error(`画像のアップロードに失敗しました: HTTP ${upload.status} ${await upload.text()}`);
  return (await upload.json()).url;
}

/** サムネイルを用意して URL を返す（アップロード済みなら使い回し、5MB 超なら undefined） */
async function prepareThumbnail(work, uploadedMedia, oversized) {
  const source = thumbnailSource(work);
  if (!source) return undefined;
  const filename = `${work.id}${source.ext}`;
  const uploaded = uploadedMedia.get(filename);
  if (uploaded) {
    console.log(`  → アップロード済みの画像（${filename}）を使います`);
    return uploaded;
  }
  const blob = await loadImage(source);
  if (blob.size > MAX_MEDIA_BYTES) {
    console.log(`  → 画像が 5MB を超えている（${(blob.size / 1024 / 1024).toFixed(1)}MB）ため、画像なしで登録します`);
    oversized.push(`${work.id}: ${source.label}`);
    return undefined;
  }
  return uploadImage(blob, filename);
}

console.log(EXECUTE ? '== microCMS へ登録します ==' : '== 確認のみ（--execute を付けると登録します） ==');

if (hasCredentials) await checkSchemas();
const uploadedMedia = EXECUTE ? await listUploadedMedia() : new Map();
const oversized = [];

for (const target of TARGETS) {
  // 公開日時の並びを保つため、古いものから順に登録する
  const oldestFirst = [...target.items].sort((a, b) => a.publishedAt.localeCompare(b.publishedAt));
  for (const work of oldestFirst) {
    const source = target.withThumbnail ? thumbnailSource(work) : undefined;
    console.log(`[${target.endpoint}] ${work.id}: ${work.customer}（${target.describe(work)}）${source ? `（画像: ${source.label}）` : ''}`);
    if (!EXECUTE) continue;
    if (await exists(target.endpoint, work.id)) {
      console.log('  → 登録済みのため飛ばします');
      continue;
    }
    const thumbnail = target.withThumbnail ? await prepareThumbnail(work, uploadedMedia, oversized) : undefined;
    await putContent(target.endpoint, work.id, target.toContent(work, thumbnail));
    console.log(`  → 登録しました${thumbnail ? '（画像あり）' : ''}`);
    await sleep(1000);
  }
}

if (oversized.length > 0) {
  console.log('\n画像が 5MB を超えていたため、画像なしで登録した実績です。管理画面からサムネイルを設定してください:');
  for (const line of oversized) console.log(`  ${line}`);
}
console.log(
  EXECUTE ? '登録が完了しました。' : `制作実績 ${TARGETS[0].items.length} 件、非公開実績 ${TARGETS[1].items.length} 件を登録予定です。`,
);
