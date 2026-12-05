import { createClient } from 'microcms-js-sdk';
import type { MicroCMSImage, MicroCMSListContent } from 'microcms-js-sdk';
import { MICROCMS_API_KEY, MICROCMS_SERVICE_DOMAIN } from 'astro:env/server';
import worksFixture from '../data/fixtures/works.json';
import privateWorksFixture from '../data/fixtures/private-works.json';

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
  { id: 'service', name: 'サービスサイト' },
  { id: 'corporate', name: 'コーポレートサイト' },
  { id: 'demo', name: 'デモサイト' },
  { id: 'brand', name: 'ブランドサイト' },
  { id: 'shop', name: '店舗サイト' },
];

/** 制作実績（公開実績）。カードと詳細ページを作る */
type WorkFields = {
  /** 管理用タイトル。サイト上には表示しない */
  title?: string;
  /** クライアント様 / 案件概要。一覧・詳細の見出しとして表示する */
  customer: string;
  thumbnail?: MicroCMSImage;
  url?: string;
  period?: string;
  comment?: string;
};

/** microCMS の works API が返す実績。カテゴリと担当領域は選択肢の文言の配列（入稿画面で選んだ順） */
type WorkContent = MicroCMSListContent & WorkFields & { categories: string[]; area?: string[] };

/** サイトで使う実績。カテゴリは CATEGORIES の並び順にそろえ、担当領域は「デザイン、コーディング」のような 1 つの文字列にしてある */
export type Work = MicroCMSListContent & WorkFields & { categories: Category[]; area?: string };

/** 非公開実績。/works/ の「その他の実績」の表に 1 行ずつ出す */
type PrivateWorkFields = {
  /** 管理用タイトル。サイト上には表示しない */
  title?: string;
  /** サイト概要（表の 1 列目）。社名は伏せて書く */
  customer: string;
  /** 担当ページ数 */
  pages?: number;
  /** 期間 */
  period?: string;
};

/** microCMS の private-works API が返す非公開実績。担当領域は選択肢の文言の配列 */
type PrivateWorkContent = MicroCMSListContent & PrivateWorkFields & { area?: string[] };

/** サイトで使う非公開実績。担当領域（表の「業務内容」）は 1 つの文字列にしてある */
export type PrivateWork = MicroCMSListContent & PrivateWorkFields & { area?: string };

/** 担当領域の選択肢の並び順（microCMS の選択肢と同じ順）。ここにない選択肢は後ろに並べる */
const AREA_ORDER = ['ディレクション', 'デザイン', 'コーディング'];

const areaRank = (name: string) => {
  const index = AREA_ORDER.indexOf(name);
  return index === -1 ? AREA_ORDER.length : index;
};

/** 担当領域の選択肢を AREA_ORDER の順に並べ、「デザイン、コーディング」のような 1 つの文字列にする */
const joinArea = (area?: string[]) => (area?.length ? [...area].sort((a, b) => areaRank(a) - areaRank(b)).join('、') : undefined);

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

/** API（未設定時は仮データ）からコンテンツを新しい順にすべて取得する */
function getAllNewestFirst<T extends MicroCMSListContent>(endpoint: string, fixture: unknown[]): Promise<T[]> {
  return client
    ? client.getAllContents<T>({ endpoint, queries: { orders: '-publishedAt' } })
    : Promise.resolve([...(fixture as T[])].sort(byPublishedAtDesc));
}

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
    area: joinArea(content.area),
  };
}

// ビルド中は全ページで同じ結果を使い回し、API へのリクエストを 1 回ずつにする
let worksPromise: Promise<Work[]> | undefined;
let privateWorksPromise: Promise<PrivateWork[]> | undefined;

/** 制作実績（公開実績）を新しい順にすべて取得する */
export function getWorks(): Promise<Work[]> {
  worksPromise ??= getAllNewestFirst<WorkContent>('works', worksFixture).then((contents) => contents.map(toWork));
  return worksPromise;
}

/** 非公開実績を新しい順にすべて取得する */
export function getPrivateWorks(): Promise<PrivateWork[]> {
  privateWorksPromise ??= getAllNewestFirst<PrivateWorkContent>('private-works', privateWorksFixture).then((contents) =>
    contents.map((content) => ({ ...content, area: joinArea(content.area) })),
  );
  return privateWorksPromise;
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
