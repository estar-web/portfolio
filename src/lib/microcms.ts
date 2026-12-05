import { createClient } from 'microcms-js-sdk';
import type { MicroCMSImage, MicroCMSListContent } from 'microcms-js-sdk';
import { MICROCMS_API_KEY, MICROCMS_SERVICE_DOMAIN } from 'astro:env/server';
import worksFixture from '../data/fixtures/works.json';

export type Category = {
  /** URL に使う ID（/works/category/<id>/） */
  id: string;
  /** microCMS のセレクトフィールドの選択肢の文言。絞り込みナビなどに表示する */
  name: string;
};

/**
 * カテゴリの一覧。この並びが絞り込みナビの並び順になる。
 * microCMS の works の「カテゴリ」（セレクトフィールド）の選択肢と 1 対 1 で対応させるので、
 * 選択肢を増やしたり文言を変えたりしたときは、ここも合わせて直す。
 */
export const CATEGORIES: readonly Category[] = [
  { id: 'lp', name: 'LP' },
  { id: 'wp', name: 'WordPress' },
  { id: 'client', name: 'お客様案件' },
  { id: 'other', name: 'その他' },
  { id: 'demo', name: 'デモサイト' },
  { id: 'private', name: '非公開実績' },
];

type WorkFields = {
  /** 管理用タイトル。サイト上には表示しない */
  title: string;
  /** クライアント様 / 案件概要。一覧・詳細の見出しとして表示する */
  customer: string;
  thumbnail?: MicroCMSImage;
  url?: string;
  /** ページ数（非公開実績の表にのみ表示） */
  pages?: number;
  period?: string;
  comment?: string;
};

/** microCMS の works API が返す実績。カテゴリと担当領域は選択肢の文言の配列（入稿画面で選んだ順） */
type WorkContent = MicroCMSListContent & WorkFields & { categories: string[]; area?: string[] };

/** サイトで使う実績。カテゴリは CATEGORIES の並び順にそろえ、担当領域は「デザイン、コーディング」のような 1 つの文字列にしてある */
export type Work = MicroCMSListContent & WorkFields & { categories: Category[]; area?: string };

/** 担当領域の選択肢の並び順（microCMS の選択肢と同じ順）。ここにない選択肢は後ろに並べる */
const AREA_ORDER = ['ディレクション', 'デザイン', 'コーディング'];

const areaRank = (name: string) => {
  const index = AREA_ORDER.indexOf(name);
  return index === -1 ? AREA_ORDER.length : index;
};

/** このカテゴリが付いた実績はカードと詳細ページを作らず、/works/ の「その他の実績」の表にだけ出す */
export const PRIVATE_CATEGORY_ID = 'private';

export const isPrivateWork = (work: Work): boolean =>
  work.categories.some((category) => category.id === PRIVATE_CATEGORY_ID);

const client =
  MICROCMS_SERVICE_DOMAIN && MICROCMS_API_KEY
    ? createClient({ serviceDomain: MICROCMS_SERVICE_DOMAIN, apiKey: MICROCMS_API_KEY })
    : null;

/** microCMS の接続情報が未設定のときは、ローカルの仮データでビルドする */
export const isUsingFixtures = client === null;

if (isUsingFixtures) {
  console.warn('[microcms] MICROCMS_SERVICE_DOMAIN / MICROCMS_API_KEY が未設定のため、src/data/fixtures のデータでビルドします。');
}

const byPublishedAtDesc = (a: MicroCMSListContent, b: MicroCMSListContent) =>
  (b.publishedAt ?? b.createdAt).localeCompare(a.publishedAt ?? a.createdAt);

const categoryNames = new Set(CATEGORIES.map((category) => category.name));

/** カテゴリの選択肢を Category に置き換え、担当領域を 1 つの文字列にまとめる。CATEGORIES にない選択肢があればビルドを止める */
function toWork(content: WorkContent): Work {
  const unknownNames = content.categories.filter((name) => !categoryNames.has(name));
  if (unknownNames.length > 0) {
    throw new Error(
      `実績 ${content.id} のカテゴリ「${unknownNames.join('」「')}」が src/lib/microcms.ts の CATEGORIES にありません。microCMS の選択肢に合わせて CATEGORIES を直してください。`,
    );
  }
  return {
    ...content,
    categories: CATEGORIES.filter((category) => content.categories.includes(category.name)),
    area: content.area?.length ? [...content.area].sort((a, b) => areaRank(a) - areaRank(b)).join('、') : undefined,
  };
}

// ビルド中は全ページで同じ結果を使い回し、API へのリクエストを 1 回にする
let worksPromise: Promise<Work[]> | undefined;

/** 制作実績を新しい順にすべて取得する */
export function getWorks(): Promise<Work[]> {
  worksPromise ??= (
    client
      ? client.getAllContents<WorkContent>({ endpoint: 'works', queries: { orders: '-publishedAt' } })
      : Promise.resolve([...(worksFixture as WorkContent[])].sort(byPublishedAtDesc))
  ).then((contents) => contents.map(toWork));
  return worksPromise;
}

const MICROCMS_IMAGE_HOST = 'images.microcms-assets.io';

/**
 * microCMS の画像 API で WebP・指定幅に変換した URL を返す。
 * microCMS 以外の画像（仮データ）はそのまま返す。
 */
export function imageUrl(image: MicroCMSImage, width?: number): string {
  const url = new URL(image.url);
  if (url.hostname !== MICROCMS_IMAGE_HOST) return image.url;
  url.searchParams.set('fm', 'webp');
  if (width) url.searchParams.set('w', String(width));
  return url.toString();
}

/** microCMS の画像なら幅違いの srcset を返す */
export function imageSrcset(image: MicroCMSImage, widths: number[]): string | undefined {
  if (new URL(image.url).hostname !== MICROCMS_IMAGE_HOST) return undefined;
  return widths
    .filter((w) => !image.width || w <= image.width)
    .map((w) => `${imageUrl(image, w)} ${w}w`)
    .join(', ') || undefined;
}
