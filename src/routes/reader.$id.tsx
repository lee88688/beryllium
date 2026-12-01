import { parseMarkSearchParam } from "@/lib/reader-mark";
import { serializeAnchor } from "@/lib/reader-anchor";
import {
  createFileRoute,
  redirect,
  useNavigate,
  useRouter,
} from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useCallback, useEffect, useMemo } from "react";
import { ReaderShell } from "@/features/reader/ReaderShell";

const PdfReader = lazy(() =>
  import("@/features/reader/PdfReader").then((module) => ({
    default: module.PdfReader,
  })),
);
import type { ReaderApi } from "@/features/reader/api";
import { BOOKS_QUERY_KEY } from "@/features/bookshelf/queries";
import { getReaderData, updateBookCurrent } from "@/server/fns/books";
import { addMark, removeMark, updateMark } from "@/server/fns/marks";
import { me } from "@/server/fns/session";

export const Route = createFileRoute("/reader/$id")({
  /**
   * 这份 loader 数据带着「打开瞬间的阅读位置」快照，不能跨访问复用。
   *
   * 路由默认会把上一次的 match 留在缓存里，再进来时先用旧数据渲染、再在后台
   * revalidate；而阅读器只在挂载时读一次 `current`，拿到的就是上一程的旧位置
   * （刚读完的那本则是空串 → 从头打开），随后每秒一次的上报还会把真正的位置
   * 覆盖掉。`gcTime: 0` 让 match 在离开时就出缓存，下次进入必须等 loader 返回
   * 才挂载阅读器。
   */
  gcTime: 0,
  validateSearch: (search: Record<string, unknown>): { mark?: number } =>
    parseMarkSearchParam(search.mark),
  beforeLoad: async () => {
    const user = await me();
    if (!user) throw redirect({ to: "/login", replace: true });
  },
  /**
   * One request for book + TOC + marks (replaces the legacy RSC prefetch). A
   * missing id, a non-numeric id, or a book that is not the caller's all end up
   * on the shelf — the server answers `NOT_FOUND` for every one of them.
   */
  loader: async ({ params }) => {
    const bookId = Number.parseInt(params.id, 10);
    if (!Number.isInteger(bookId) || bookId <= 0) {
      throw redirect({ to: "/bookshelf", replace: true });
    }
    try {
      return await getReaderData({ data: { bookId } });
    } catch {
      throw redirect({ to: "/bookshelf", replace: true });
    }
  },
  component: ReaderPage,
});

function ReaderPage() {
  const data = Route.useLoaderData();
  const { mark } = Route.useSearch();
  const navigate = useNavigate();
  const router = useRouter();
  const client = useQueryClient();

  /**
   * 阅读器是唯一改阅读进度的地方，离开时把书架列表标记为过期：那个查询的
   * `staleTime` 是 30s，不主动失效的话，刚从阅读器回到书架还会显示进去之前
   * 的进度（新的书则是「没读过」）。放在卸载里而不是 `handleExit`，返回书架
   * 也可能走浏览器后退。
   */
  useEffect(
    () => () => {
      void client.invalidateQueries({ queryKey: BOOKS_QUERY_KEY });
    },
    [client],
  );

  /** Bridge from the reader shell to the server functions (see `reader/api.ts`). */
  const api = useMemo<ReaderApi>(
    () => ({
      addMark: (mark) => {
        // `ReaderApi` widens the kind to `string`; the server takes the union.
        if (mark.type !== "bookmark" && mark.type !== "highlight") {
          return Promise.reject(new Error(`未知的标记类型：${mark.type}`));
        }
        const { anchor, ...rest } = mark;
        return addMark({
          data: { ...rest, type: mark.type, ...serializeAnchor(anchor) },
        });
      },
      updateMark: async (mark) => {
        await updateMark({ data: mark });
      },
      removeMark: async (id) => {
        await removeMark({ data: { id } });
      },
      updateBookCurrent: async (bookId, current, percent) => {
        await updateBookCurrent({ data: { bookId, current, percent } });
      },
    }),
    [],
  );

  /**
   * The shell renders the mark lists from its props, so a mark mutation has to
   * re-run this route's loader (one `getReaderData` round trip). The rendition
   * itself is created once per mount, so the reader is not re-initialised.
   */
  const handleMarksChanged = useCallback(() => {
    void router.invalidate();
  }, [router]);

  const handleExit = useCallback(() => {
    // 阅读器在调用 `onExit` 之前已经把这次的位置写完（`settleReport`）。
    void navigate({ to: "/bookshelf" });
  }, [navigate]);

  return data.book.format === "pdf" ? (
    <Suspense
      fallback={
        <div className="text-muted grid h-dvh place-items-center text-sm">
          正在打开 PDF…
        </div>
      }
    >
      <PdfReader
        data={data}
        api={api}
        initialMarkId={mark}
        onMarksChanged={handleMarksChanged}
        onExit={handleExit}
      />
    </Suspense>
  ) : (
    <ReaderShell
      book={data.book}
      toc={data.toc}
      highlights={data.highlights}
      bookmarks={data.bookmarks}
      api={api}
      initialMarkId={mark}
      onMarksChanged={handleMarksChanged}
      onExit={handleExit}
    />
  );
}
