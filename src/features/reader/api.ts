import type {
  NewReadingMark,
  ReadingMark,
  ReadingMarkPatch,
  TocNode,
} from "./epub/types";

/** Book fields the reader needs (subset of a `Book` row). */
export type ReaderBook = {
  id: number;
  title: string;
  /** `epub` | `pdf`; the route switches readers on this. */
  format: "epub" | "pdf";
  /** Saved CFI or PDF `page:<0-based>` (`""` when never opened). */
  current: string;
  /** Member-URL prefix of the book's archive (EPUB). */
  filesBaseUrl: string;
  /** Spine member path → byte size, used for section progress. */
  spineSizes: Record<string, number>;
  /** PDF page count when the upload-time parse produced it. */
  pageCount: number | null;
};

/** Everything `/reader/{id}` needs, injected by the route (W4). */
export type ReaderData = {
  book: ReaderBook;
  toc: TocNode[];
  highlights: ReadingMark[];
  bookmarks: ReadingMark[];
};

/**
 * Bridge to the server functions. The reader never imports them directly, so it
 * can run in tests with a stub and W4 keeps ownership of the wiring:
 *
 * ```ts
 * const api: ReaderApi = {
 *   addMark: (mark) => addMark({ data: mark }),
 *   updateMark: (mark) => updateMark({ data: mark }),
 *   removeMark: (id) => removeMark({ data: { id } }),
 *   updateBookCurrent: (bookId, current, percent) =>
 *     updateBookCurrent({ data: { bookId, current, percent } }),
 * };
 * ```
 */
export interface ReaderApi {
  /** Persists a new mark; the reader only needs the assigned id back. */
  addMark(mark: NewReadingMark): Promise<{ id: number }>;
  updateMark(mark: ReadingMarkPatch): Promise<void>;
  removeMark(id: number): Promise<void>;
  /** Progress report, already throttled to one write per second. */
  /** 阅读位置 + 已读百分比（0–100），一次请求写完。 */
  updateBookCurrent(
    bookId: number,
    current: string,
    percent: number,
  ): Promise<void>;
}

/** Message for the error toast; server `RequestError`s already carry one. */
export function readerErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === "string" && error) return error;
  return "操作失败，请重试";
}

/** 离开阅读器时等进度写完的上限（见 `settleReport`）。 */
const EXIT_REPORT_TIMEOUT_MS = 1000;

/**
 * 离开阅读器前把最后这一次进度写完再走：书架回来后会重新拉书列表（见
 * `routes/reader.$id.tsx` 里的缓存失效），读到的必须是这一程的位置。服务端
 * 没响应时也不能把人困在阅读器里，所以最多等 {@link EXIT_REPORT_TIMEOUT_MS}。
 */
export async function settleReport(report: Promise<void>): Promise<void> {
  await Promise.race([
    report,
    new Promise<void>((resolve) => {
      setTimeout(resolve, EXIT_REPORT_TIMEOUT_MS);
    }),
  ]);
}
