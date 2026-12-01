"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import Link from "next/link";
import { imageProxyUrl } from "../../lib/image-proxy";
import { CoverImage } from "../lib/cover-image";
import { loadFirestoreMangaCatalog } from "../lib/firebase-client";
import { setLocalStorageCacheItem } from "../lib/local-storage-cache";
import { useNsfwVisibility } from "../lib/nsfw";

type CurrentManga = {
  slug: string;
  title: string;
  img?: string;
  cover?: string;
  genres?: string[];
  info?: Record<string, unknown>;
};

type Recommendation = {
  title: string;
  slug: string;
  img: string;
  cover: string;
  desc: string;
  altTitle: string;
  genres: string[];
  rating: unknown;
  status: string;
  type: string;
  author: string;
  artist: string;
  publication: string;
  serialization: string;
  demographic: string;
  series: string;
  characters: string;
  circle: string;
  group: string;
  femaleTags: unknown;
  maleTags: unknown;
  source: string;
  updatedAt: number;
  managedByAdmin: boolean;
  nsfw?: boolean;
  info: Record<string, unknown>;
};

const CACHE_KEY = "mk_rec_sidebar_metadata_fs_v4";
const VISIBILITY_KEY = "mk_rec_sidebar_hidden";
const SHOW_BUTTON_TOP_KEY = "mk_rec_sidebar_show_button_top";
const CACHE_TTL = 25 * 60 * 1000;
const HEADER_SAFE_TOP = 72;
const BUTTON_HEIGHT = 44;
const NO_COVER =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='120' height='170'%3E%3Crect width='120' height='170' fill='%231a1a1a'/%3E%3C/svg%3E";

function readVisibility(): boolean {
  try {
    return localStorage.getItem(VISIBILITY_KEY) !== "true";
  } catch (error) {
    console.warn("Preferensi tampilan rekomendasi tidak dapat dibaca.", error);
    return true;
  }
}

function clampShowButtonTop(top: number): number {
  if (typeof window === "undefined") return top;
  const minTop = HEADER_SAFE_TOP;
  const maxTop = Math.max(minTop, window.innerHeight - BUTTON_HEIGHT - 16);
  return Math.min(maxTop, Math.max(minTop, top));
}

function readShowButtonTop(): number | null {
  try {
    const raw = localStorage.getItem(SHOW_BUTTON_TOP_KEY);
    if (raw == null) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? clampShowButtonTop(value) : null;
  } catch {
    return null;
  }
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : value == null ? fallback : String(value);
}

function normalizeKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function normalizeSlug(value: string): string {
  return value.toLowerCase().trim().replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-").replace(/-+/g, "-");
}

function displayTitle(item: Recommendation): string {
  if (item.title.trim().toLowerCase() !== item.slug.trim().toLowerCase()) return item.title;
  return item.title
    .replace(/[-_]+/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\b[a-z]/g, (letter) => letter.toUpperCase());
}

function resolveCover(value: unknown): string {
  const cover = asString(value).trim().replace(/\.$/, "");
  if (!cover || cover === "-") return "";
  return /^https?:\/\//i.test(cover) ? cover : "";
}

function thumbnailUrl(value: string): string {
  if (!value) return NO_COVER;
  if (value.includes("res.cloudinary.com")) {
    return value.replace("/upload/", "/upload/w_140,h_203,c_fill,q_auto,f_auto/");
  }
  if (
    value.includes("blogger.googleusercontent.com") ||
    value.includes("lh3.googleusercontent.com") ||
    /\/s\d+(-c)?\//.test(value)
  ) {
    return value.replace(/\/s\d+(-c)?\//, "/s140/");
  }
  return imageProxyUrl(value, "recommendation");
}

function asStringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((item) => asString(item).trim()).filter(Boolean);
  return asString(value).split(",").map((item) => item.trim()).filter(Boolean);
}

function getTimestamp(item: Record<string, unknown>): number {
  for (const key of [
    "updatedAt",
    "latestUpdate",
    "published",
    "updated",
    "createdAt",
    "timestamp",
    "lastUpdate",
    "date",
  ]) {
    const value = item[key];
    if (!value) continue;
    const timestamp = new Date(
      typeof value === "number" || typeof value === "string" ? value : asString(value),
    ).getTime();
    if (Number.isFinite(timestamp)) return timestamp;
  }
  return 0;
}

function normalizeRecommendation(
  item: Record<string, unknown>,
  fallbackSource: string,
): Recommendation | null {
  const title = asString(item.title || item.name).trim();
  if (!title) return null;

  const cover = resolveCover(item.img || item.cover || item.image);
  const genres = item.genres ?? item.genre;
  const info = item.info && typeof item.info === "object"
    ? item.info as Record<string, unknown>
    : item;

  return {
    title,
    slug: asString(item.slug).trim() || normalizeSlug(title),
    img: cover,
    cover,
    desc: asString(item.desc || item.description || item.synopsis || item.sinopsis),
    altTitle: asString(item.altTitle || item.alternative || item.alt_title),
    genres: asStringList(genres),
    rating: item.rating ?? null,
    status: asString(item.status, "unknown").toLowerCase(),
    type: asString(item.type, "manga").toLowerCase(),
    author: asString(item.author || item.authors, "-"),
    artist: asString(item.artist || item.artists, "-"),
    publication: asString(item.publication || item.year, "-"),
    serialization: asString(item.serialization, "-"),
    demographic: asString(item.demographic, "-"),
    series: asString(item.series),
    characters: asString(item.characters),
    circle: asString(item.circle),
    group: asString(item.group),
    femaleTags: item.femaleTags || item.female_tags || [],
    maleTags: item.maleTags || item.male_tags || [],
    source: asString(item.source, fallbackSource),
    updatedAt: getTimestamp(item),
    managedByAdmin: Boolean(item.managedByAdmin),
    nsfw: typeof item.nsfw === "boolean"
      ? item.nsfw
      : typeof info.nsfw === "boolean"
        ? info.nsfw
        : undefined,
    info,
  };
}

function readCache(): Recommendation[] {
  try {
    const cached = localStorage.getItem(CACHE_KEY);
    if (!cached) return [];
    const parsed = JSON.parse(cached) as { time?: number; data?: unknown };
    if (!Array.isArray(parsed.data) || Date.now() - (parsed.time || 0) > CACHE_TTL) return [];
    return parsed.data.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const recommendation = normalizeRecommendation(item as Record<string, unknown>, "cache");
      return recommendation ? [recommendation] : [];
    });
  } catch (error) {
    console.warn("Cache rekomendasi manga tidak valid dan akan diabaikan.", error);
    return [];
  }
}

function isAbortError(error: unknown): boolean {
  if (error == null) return false;
  // abort("reason") can reject fetch with the raw reason (string), not AbortError
  if (error === "unmount" || error === "cleanup") return true;
  if (typeof error === "string" && /abort|unmount/i.test(error)) return true;
  if (typeof error === "object") {
    const name = (error as { name?: string }).name || "";
    const message = String((error as { message?: string }).message || "");
    if (name === "AbortError") return true;
    if (/aborted|abort|unmount/i.test(message)) return true;
  }
  if (typeof DOMException !== "undefined" && error instanceof DOMException) {
    return error.name === "AbortError" || error.code === DOMException.ABORT_ERR;
  }
  return false;
}

function saveCache(items: Recommendation[]): void {
  if (!items.length) return;
  const compact = items.slice(0, 80).map((item) => ({
    title: item.title,
    slug: item.slug,
    img: item.img,
    cover: item.cover,
    desc: item.desc.slice(0, 160),
    genres: item.genres.slice(0, 12),
    status: item.status,
    type: item.type,
    rating: item.rating,
    nsfw: item.nsfw,
    source: item.source,
    updatedAt: item.updatedAt,
  }));
  const cacheValue = (items: typeof compact) =>
    JSON.stringify({ time: Date.now(), data: items });
  if (!setLocalStorageCacheItem(CACHE_KEY, cacheValue(compact))) {
    setLocalStorageCacheItem(CACHE_KEY, cacheValue(compact.slice(0, 40)));
  }
}

function stableRecommendationRank(seed: string): number {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash = Math.imul(hash ^ seed.charCodeAt(index), 16777619);
  }
  return hash >>> 0;
}

function recommendationPayload(item: Recommendation): Recommendation {
  return {
    ...item,
    img: item.cover || item.img,
    cover: item.cover || item.img,
    genres: Array.isArray(item.genres) ? item.genres : [],
    updatedAt: item.updatedAt || 0,
    info: item.info || item,
  };
}

export default function RecommendationSidebar({
  manga,
}: {
  manga: CurrentManga;
}) {
  const [showNsfw] = useNsfwVisibility();
  const [catalogue, setCatalogue] = useState<Recommendation[]>([]);
  const [loading, setLoading] = useState(true);
  const [visible, setVisible] = useState(readVisibility);
  const [showButtonTop, setShowButtonTop] = useState<number | null>(() => readShowButtonTop());
  const dragRef = useRef<{
    pointerId: number;
    startY: number;
    startTop: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    document.documentElement.dataset.recommendationsHidden = String(!visible);
  }, [visible]);

  useEffect(() => {
    const onResize = () => {
      setShowButtonTop((current) => (current == null ? current : clampShowButtonTop(current)));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const onShowButtonPointerDown = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    const button = event.currentTarget;
    const rect = button.getBoundingClientRect();
    const startTop = showButtonTop ?? rect.top;
    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startTop,
      moved: false,
    };
    button.setPointerCapture(event.pointerId);
  }, [showButtonTop]);

  const onShowButtonPointerMove = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const delta = event.clientY - drag.startY;
    if (!drag.moved && Math.abs(delta) < 4) return;
    drag.moved = true;
    setShowButtonTop(clampShowButtonTop(drag.startTop + delta));
  }, []);

  const finishShowButtonDrag = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.moved) suppressClickRef.current = true;
    dragRef.current = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // ignore
    }
    if (drag.moved) {
      setShowButtonTop((current) => {
        const next = current == null ? null : clampShowButtonTop(current);
        if (next != null) {
          try {
            localStorage.setItem(SHOW_BUTTON_TOP_KEY, String(next));
          } catch {
            // ignore
          }
        }
        return next;
      });
    }
  }, []);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    const controller = new AbortController();
    const items = new Map<string, Recommendation>();
    const publish = (persist = true) => {
      if (!active) return;
      const list = [...items.values()];
      setCatalogue(list);
      if (persist) saveCache(list);
    };
    const upsert = (recommendation: Recommendation | null) => {
      if (!recommendation) return;
      const key = normalizeKey(recommendation.title);
      if (!key) return;
      const previous = items.get(key);
      items.set(key, previous
        ? {
          ...previous,
          ...recommendation,
            nsfw: recommendation.source === "github"
              ? previous.nsfw ?? recommendation.nsfw
              : recommendation.nsfw ?? previous.nsfw,
            img: recommendation.cover || recommendation.img || previous.cover || previous.img,
          cover: recommendation.cover || recommendation.img || previous.cover || previous.img,
          desc: recommendation.desc.length > previous.desc.length
            ? recommendation.desc
            : previous.desc,
          genres: recommendation.genres.length ? recommendation.genres : previous.genres,
          info: recommendation.info || previous.info,
        }
        : recommendation);
    };

    const cachedItems = readCache();
    cachedItems.forEach(upsert);
    if (cachedItems.length) publish(false);

    const addLocalManga = () => {
      Object.values(window.mangaData || {}).forEach((value) => {
        if (!value || typeof value !== "object") return;
        const item = value as Record<string, unknown>;
        upsert(normalizeRecommendation(item, asString(item.source, "local")));
      });
      publish();
    };

    let mangaDataTimeout: number | undefined;
    const handleMangaDataReady = () => {
      if (mangaDataTimeout !== undefined) window.clearTimeout(mangaDataTimeout);
      addLocalManga();
    };
    window.addEventListener("mangaDataReady", handleMangaDataReady);
    if (Object.keys(window.mangaData || {}).length) addLocalManga();
    else {
      mangaDataTimeout = window.setTimeout(() => {
        addLocalManga();
        window.removeEventListener("mangaDataReady", handleMangaDataReady);
      }, 3500);
    }

    const loadMetadata = async () => {
      try {
        if (controller.signal.aborted || !active) return;
        const data = await loadFirestoreMangaCatalog();
        if (!active || controller.signal.aborted) return;
        data.forEach((value) => {
          upsert(normalizeRecommendation(value, "metadata"));
        });
        publish();
      } catch (error) {
        if (isAbortError(error) || !active) return;
        throw error;
      }
    };

    const loadFirestore = async () => {
      try {
        const deadline = Date.now() + 8000;
        while (
          active &&
          !controller.signal.aborted &&
          Date.now() < deadline &&
          (!window.firestore || !window.fs?.collection || !window.fs.getDocs)
        ) {
          await new Promise((resolve) => window.setTimeout(resolve, 100));
        }
        if (!active || controller.signal.aborted) return;
        if (!window.firestore || !window.fs?.collection || !window.fs.getDocs) {
          return;
        }
        const collection = window.fs.collection(window.firestore, "manga");
        const snapshot = await window.fs.getDocs(collection);
        if (!active || controller.signal.aborted) return;
        if (snapshot.empty) return;
        snapshot.forEach((document: { id: string; data: () => Record<string, unknown> }) => {
          const data = document.data();
          upsert(normalizeRecommendation({
            ...data,
            slug: data.slug || normalizeSlug(asString(data.title || data.name, document.id)) || document.id,
          }, "firestore"));
        });
        publish();
      } catch (error) {
        if (isAbortError(error) || !active) return;
        throw error;
      }
    };

    const reportFailure = (source: string) => (error: unknown) => {
      if (!active || isAbortError(error)) return;
      console.warn(`${source} rekomendasi manga gagal dimuat.`, error);
    };

    void Promise.allSettled([loadMetadata(), loadFirestore()]).then((results) => {
      results.forEach((result, index) => {
        if (result.status === "rejected") {
          if (isAbortError(result.reason) || !active) return;
          reportFailure(index === 0 ? "Dataset GitHub" : "Firestore")(result.reason);
        }
      });
      if (active) setLoading(false);
    }).catch(() => {
      /* ignore unmount races */
    });

    return () => {
      active = false;
      try {
        if (!controller.signal.aborted) {
          // No reason string: some browsers reject fetch with the raw reason ("unmount")
          // which Next.js surfaces as Runtime Error. AbortError is handled by isAbortError.
          controller.abort();
        }
      } catch {
        /* ignore */
      }
      if (mangaDataTimeout !== undefined) window.clearTimeout(mangaDataTimeout);
      window.removeEventListener("mangaDataReady", handleMangaDataReady);
    };
  }, [visible]);

  const recommendations = useMemo(() => {
    const currentKey = normalizeKey(manga.title || manga.slug);
    const currentSlug = normalizeSlug(manga.slug || manga.title);
    const pool = catalogue.filter((item) =>
      normalizeKey(item.title) !== currentKey && normalizeSlug(item.slug || item.title) !== currentSlug,
    );
    const currentGenres = [
      ...(manga.genres || []),
      ...asStringList(manga.info?.genres),
    ].map((genre) => genre.toLowerCase().trim()).filter(Boolean);

    return pool
      .map((item) => ({
        item,
        score: currentGenres.length
          ? item.genres.filter((genre) => currentGenres.includes(genre.toLowerCase())).length
          : 0,
        rank: stableRecommendationRank(`${currentSlug}:${item.slug || item.title}`),
      }))
      .sort((left, right) =>
        right.score - left.score ||
        left.rank - right.rank ||
        left.item.slug.localeCompare(right.item.slug),
      )
      .slice(0, 12)
      .map(({ item }) => item);
  }, [catalogue, manga.genres, manga.info, manga.slug, manga.title]);

  const toggleVisibility = () => {
    const nextVisible = !visible;
    setVisible(nextVisible);
    try {
      localStorage.setItem(VISIBILITY_KEY, String(!nextVisible));
    } catch (error) {
      console.warn("Preferensi tampilan rekomendasi tidak dapat disimpan.", error);
    }
    requestAnimationFrame(() => {
      document.getElementById(nextVisible ? "rec-sidebar-hide-button" : "rec-sidebar-show-button")?.focus();
    });
  };

  return (
    <>
      {visible && (
        <aside
          id="rec-sidebar-root"
          aria-label="Manga recommendations"
          className="relative z-10 mx-auto mb-2 mt-6 w-[calc(100%-24px)] max-w-[720px] overflow-visible font-[Kodchasan,sans-serif] text-zinc-900 lg:absolute lg:top-[30px] lg:mx-0 lg:mb-0 lg:mt-0 lg:w-[var(--sidebar-width,280px)] lg:max-w-none dark:text-white"
        >
        <div className="overflow-hidden py-[14px] lg:flex lg:h-full lg:flex-col lg:py-0">
          <h2 className="mb-3 flex items-center justify-between gap-2 px-[14px] text-[15px] font-bold lg:px-0 lg:text-base">
            <span className="flex items-center gap-2">
              <svg className="shrink-0 text-violet-600 dark:text-violet-400" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
              </svg>
              Recommendations
            </span>
            <button
              id="rec-sidebar-hide-button"
              type="button"
              aria-label="Hide recommendations"
              title="Hide recommendations"
              aria-expanded="true"
              aria-controls="rec-sidebar-root"
              onClick={toggleVisibility}
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-red-500/35 text-red-500 transition hover:bg-red-500/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m18 6-12 12M6 6l12 12" />
              </svg>
            </button>
          </h2>
          <div
            id="rec-recommend-grid"
            className="flex max-h-[440px] flex-col gap-3 overflow-x-hidden overflow-y-auto px-[14px] pb-2 [scrollbar-width:thin] md:px-[18px] lg:min-h-0 lg:max-h-[65vh] lg:flex-1 lg:gap-2 lg:px-0"
            aria-busy={loading}
            aria-live="polite"
          >
            {loading && catalogue.length === 0 && (
              <div className="w-full px-3 py-5 text-center text-[13px] text-zinc-500 dark:text-zinc-400" role="status">
                <svg className="mx-auto mb-2 h-[22px] w-[22px] animate-spin text-violet-600 dark:text-violet-400" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 0 1 8-8v4a4 4 0 0 0-4 4H4z" />
                </svg>
                Loading...
              </div>
            )}
            {!loading && recommendations.length === 0 && (
              <p className="w-full px-3 py-5 text-center text-[13px] text-zinc-500 dark:text-zinc-400">
                No recommendations available
              </p>
            )}
            {recommendations.map((item, index) => {
              const itemCover = item.img || item.cover || "";
              const itemThumb = item.nsfw && !showNsfw
                ? imageProxyUrl(itemCover, "nsfwCover")
                : thumbnailUrl(itemCover);
              return (
              <Link
                href={`/series/${encodeURIComponent(item.slug || normalizeSlug(item.title))}`}
                prefetch={false}
                key={`${item.slug}-${item.title}`}
                title={item.title}
                onClick={() => {
                  setLocalStorageCacheItem("currentManga", JSON.stringify(recommendationPayload(item)));
                }}
                className={`relative flex h-[78px] min-h-[78px] w-full shrink-0 items-center gap-2.5 overflow-hidden rounded-xl border border-black/[0.06] p-1.5 text-inherit no-underline transition hover:border-violet-400/40 hover:brightness-[1.03] dark:border-white/[0.08]${index >= 5 ? " max-[767px]:hidden" : ""}`}
              >
                {itemCover ? (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 z-0"
                  >
                    <span
                      className="absolute inset-0 bg-cover bg-center"
                      style={{ backgroundImage: `url("${itemThumb}")` }}
                    />
                    <span className="absolute inset-0 bg-gradient-to-r from-white/70 via-white/45 to-white/20 dark:from-black/75 dark:via-black/50 dark:to-black/25" />
                  </span>
                ) : (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 z-0 bg-black/[0.035] dark:bg-white/[0.06]"
                  />
                )}
                <span className="relative z-10 h-[66px] w-[46px] shrink-0 overflow-hidden rounded-lg bg-zinc-900 shadow-sm ring-1 ring-black/10 dark:ring-white/10">
                  <CoverImage
                    src={itemThumb}
                    loading="lazy"
                    alt=""
                    nsfw={item.nsfw}
                    showNsfwBadge={false}
                    onError={(event) => {
                      event.currentTarget.src = NO_COVER;
                    }}
                    className="!block !h-full !w-full !max-w-none !object-cover"
                  />
                </span>
                <span className="relative z-10 line-clamp-2 min-w-0 flex-1 overflow-hidden pr-1 text-left text-[12px] font-semibold leading-[1.35] text-zinc-900 drop-shadow-sm dark:text-white">
                  {displayTitle(item)}
                </span>
              </Link>
              );
            })}
          </div>
        </div>
        </aside>
      )}
      {!visible && (
        <button
          id="rec-sidebar-show-button"
          type="button"
          aria-label="Show recommendations"
          title="Show recommendations (drag to move)"
          aria-expanded="false"
          aria-controls="rec-sidebar-root"
          onClick={(event) => {
            if (suppressClickRef.current) {
              event.preventDefault();
              event.stopPropagation();
              suppressClickRef.current = false;
              return;
            }
            toggleVisibility();
          }}
          onPointerDown={onShowButtonPointerDown}
          onPointerMove={onShowButtonPointerMove}
          onPointerUp={finishShowButtonDrag}
          onPointerCancel={finishShowButtonDrag}
          style={
            showButtonTop == null
              ? undefined
              : { top: showButtonTop, transform: "none" }
          }
          className={`fixed right-0 z-[10000] flex h-11 w-9 touch-none cursor-grab items-center justify-center rounded-l-lg border border-r-0 border-black/10 bg-white text-zinc-900 shadow-[0_2px_10px_rgba(0,0,0,0.16)] hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 active:cursor-grabbing dark:border-white/15 dark:bg-[#1a1a2e] dark:text-white dark:hover:bg-white/10 ${showButtonTop == null ? "top-1/2 -translate-y-1/2" : ""}`}
        >
          <svg className="pointer-events-none text-violet-600 dark:text-violet-400" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m15 18-6-6 6-6" />
          </svg>
        </button>
      )}
    </>
  );
}
