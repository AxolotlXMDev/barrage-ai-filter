import type {
  ErrorPayload,
  ExtensionRequest,
  HttpResponsePayload,
  MainWorldOperation,
  VideoAnalysisRecord,
  VideoCacheClearPayload,
  VideoCacheExportAllPayload,
  VideoCacheGetPayload,
  VideoCacheListPayload,
} from "./messages";
import { toVideoCacheSummary, validVideoRecord, validVideoSummary } from "./video-cache";

const pendingRequests = new Map<string, AbortController>();

const DATABASE_NAME = "barrage-ai-filter";
const DATABASE_VERSION = 2;
const STORE_NAME = "video-results";
const SUMMARY_STORE_NAME = "video-summaries";

let databasePromise: Promise<IDBDatabase> | null = null;

function requestResult<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("IndexedDB request failed"));
  });
}

function transactionComplete(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error || new Error("IndexedDB transaction failed"));
    transaction.onabort = () =>
      reject(transaction.error || new Error("IndexedDB transaction aborted"));
  });
}

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      const upgradeTx = request.transaction;
      const hadResultsStore = database.objectStoreNames.contains(STORE_NAME);
      if (!hadResultsStore) {
        database.createObjectStore(STORE_NAME, { keyPath: "cid" });
      }
      if (!database.objectStoreNames.contains(SUMMARY_STORE_NAME)) {
        const summaryStore = database.createObjectStore(SUMMARY_STORE_NAME, {
          keyPath: "cid",
        });
        // v1 -> v2 无损迁移：流式遍历旧表并生成轻量摘要，避免一次性将全量弹幕读入内存
        if (hadResultsStore && upgradeTx) {
          const resultsStore = upgradeTx.objectStore(STORE_NAME);
          const cursorReq = resultsStore.openCursor();
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result;
            if (!cursor) return;
            if (validVideoRecord(cursor.value)) {
              summaryStore.put(toVideoCacheSummary(cursor.value));
            }
            cursor.continue();
          };
        }
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        databasePromise = null;
      };
      resolve(database);
    };
    request.onerror = () =>
      reject(request.error || new Error("Unable to open video cache database"));
    request.onblocked = () => reject(new Error("Video cache upgrade is blocked"));
  });
  databasePromise.catch(() => {
    databasePromise = null;
  });
  return databasePromise;
}

async function cacheGet(cid: number): Promise<VideoCacheGetPayload> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_NAME, "readonly");
  const [record] = await Promise.all([
    requestResult(tx.objectStore(STORE_NAME).get(cid)),
    transactionComplete(tx),
  ]);
  return { ok: true, record: validVideoRecord(record) ? record : null };
}

async function cachePut(record: VideoAnalysisRecord): Promise<{ ok: true }> {
  if (!validVideoRecord(record)) throw new Error("视频分析结果无效");
  const db = await openDatabase();
  const tx = db.transaction([STORE_NAME, SUMMARY_STORE_NAME], "readwrite");
  tx.objectStore(STORE_NAME).put(record);
  tx.objectStore(SUMMARY_STORE_NAME).put(toVideoCacheSummary(record));
  await transactionComplete(tx);
  return { ok: true };
}

async function cacheBulkPut(
  records: VideoAnalysisRecord[],
): Promise<{ ok: true; count: number }> {
  for (const record of records) {
    if (!validVideoRecord(record)) throw new Error("存在无效的视频分析记录");
  }
  const db = await openDatabase();
  const tx = db.transaction([STORE_NAME, SUMMARY_STORE_NAME], "readwrite");
  const resultsStore = tx.objectStore(STORE_NAME);
  const summaryStore = tx.objectStore(SUMMARY_STORE_NAME);
  for (const record of records) {
    resultsStore.put(record);
    summaryStore.put(toVideoCacheSummary(record));
  }
  await transactionComplete(tx);
  return { ok: true, count: records.length };
}

async function cacheDelete(cid: number): Promise<{ ok: true }> {
  const db = await openDatabase();
  const tx = db.transaction([STORE_NAME, SUMMARY_STORE_NAME], "readwrite");
  tx.objectStore(STORE_NAME).delete(cid);
  tx.objectStore(SUMMARY_STORE_NAME).delete(cid);
  await transactionComplete(tx);
  return { ok: true };
}

async function cacheList(): Promise<VideoCacheListPayload> {
  const db = await openDatabase();
  const tx = db.transaction(SUMMARY_STORE_NAME, "readonly");
  const [all] = await Promise.all([
    requestResult(tx.objectStore(SUMMARY_STORE_NAME).getAll()),
    transactionComplete(tx),
  ]);
  const summaries = (all as unknown[])
    .filter(validVideoSummary)
    .sort((a, b) => b.analyzedAt - a.analyzedAt);
  return { ok: true, summaries };
}

async function cacheExportAll(): Promise<VideoCacheExportAllPayload> {
  const db = await openDatabase();
  const tx = db.transaction(STORE_NAME, "readonly");
  const [all] = await Promise.all([
    requestResult(tx.objectStore(STORE_NAME).getAll()),
    transactionComplete(tx),
  ]);
  const records = (all as unknown[])
    .filter(validVideoRecord)
    .sort((a, b) => b.analyzedAt - a.analyzedAt);
  return { ok: true, records };
}

async function cacheClear(): Promise<VideoCacheClearPayload> {
  const db = await openDatabase();
  const tx = db.transaction([STORE_NAME, SUMMARY_STORE_NAME], "readwrite");
  const resultsStore = tx.objectStore(STORE_NAME);
  const summaryStore = tx.objectStore(SUMMARY_STORE_NAME);
  const countReq = resultsStore.count();
  const count = await new Promise<number>((resolve, reject) => {
    countReq.onsuccess = () => {
      resultsStore.clear();
      summaryStore.clear();
      resolve(countReq.result);
    };
    countReq.onerror = () => reject(countReq.error);
  });
  await transactionComplete(tx);
  return { ok: true, count };
}

void openDatabase().catch((error) => {
  console.warn("[弹幕 AI 过滤器] 视频缓存初始化失败", error);
});

function errorPayload(error: unknown): ErrorPayload {
  const value = error as { name?: string; message?: string } | null;
  return {
    ok: false,
    errorName: value?.name || "Error",
    errorMessage: value?.message || String(error),
  };
}

async function handleHttpRequest(
  message: Extract<ExtensionRequest, { type: "lf-http-request" }>,
): Promise<HttpResponsePayload | ErrorPayload> {
  const controller = new AbortController();
  pendingRequests.set(message.requestId, controller);
  try {
    const response = await fetch(message.url, {
      ...message.init,
      signal: controller.signal,
    });
    return {
      ok: true,
      status: response.status,
      statusText: response.statusText,
      headers: Object.fromEntries(response.headers.entries()),
      body: await response.text(),
    };
  } catch (error) {
    return errorPayload(error);
  } finally {
    pendingRequests.delete(message.requestId);
  }
}

function executeMainWorldOperation(
  operation: MainWorldOperation,
  args: unknown[],
): unknown {
  const pageWindow = window as typeof window & {
    player?: {
      pause?: () => void;
      play?: () => void;
      seek?: (seconds: number) => void;
      setCurrentTime?: (seconds: number) => void;
      getCurrentTime?: () => number;
      getDuration?: () => number;
      getManifest?: () => { cid?: number | string; aid?: number | string } | null;
    };
    __INITIAL_STATE__?: any;
  };

  const readDuration = (): number => {
    const p = pageWindow.player;
    if (p && typeof p.getDuration === "function") {
      try {
        const d = Number(p.getDuration());
        if (Number.isFinite(d) && d > 0) return d;
      } catch {
        // ignore
      }
    }
    const videoEl = document.querySelector("video");
    if (videoEl && Number.isFinite(videoEl.duration) && videoEl.duration > 0) {
      return videoEl.duration;
    }
    const s = pageWindow.__INITIAL_STATE__;
    const vd = s?.videoData;
    if (vd && typeof vd.duration === "number" && vd.duration > 0) return vd.duration;
    const ep = s && (s.epInfo || (s.h1 && s.h1.epInfo));
    if (ep && typeof ep.duration === "number" && ep.duration > 0) {
      return ep.duration > 36000 ? ep.duration / 1000 : ep.duration;
    }
    return 0;
  };

  if (operation === "control-playback") {
    const player = pageWindow.player;
    if (!player) return "no-player";
    if (args[0] === "pause") player.pause?.();
    else player.play?.();
    return "ok";
  }

  if (operation === "seek") {
    const player = pageWindow.player;
    if (!player) return "no-player";
    const seconds = Number(args[0]);
    if (typeof player.seek === "function") {
      player.seek(seconds);
      return "ok";
    }
    if (typeof player.setCurrentTime === "function") {
      player.setCurrentTime(seconds);
      return "ok";
    }
    return "no-seek";
  }

  if (operation === "read-playback-time") {
    const p = pageWindow.player;
    let currentTime = 0;
    if (p && typeof p.getCurrentTime === "function") {
      try {
        const t = Number(p.getCurrentTime());
        if (Number.isFinite(t) && t >= 0) currentTime = t;
      } catch {
        // ignore
      }
    } else {
      const videoEl = document.querySelector("video");
      if (videoEl && Number.isFinite(videoEl.currentTime) && videoEl.currentTime >= 0) {
        currentTime = videoEl.currentTime;
      }
    }
    return { currentTime, duration: readDuration() };
  }

  const doc = document;
  const ogImage = doc.querySelector<HTMLMetaElement>('meta[property="og:image"]')?.content;
  const ogTitle = doc.querySelector<HTMLMetaElement>('meta[property="og:title"]')?.content;
  const metaDesc = doc.querySelector<HTMLMetaElement>('meta[name="description"]')?.content;
  const fallbackTitle = ogTitle || doc.title || "";
  const duration = readDuration();

  const readDomText = (selector: string): string => {
    const el = doc.querySelector(selector);
    return el?.textContent ? el.textContent.trim() : "";
  };
  const readDomTags = (): string[] => {
    const nodes = doc.querySelectorAll(".tag-link, .video-tag-container .tag-txt");
    const tags: string[] = [];
    nodes.forEach((n) => {
      const t = n.textContent?.trim();
      if (t) tags.push(t);
    });
    return tags;
  };

  const state = pageWindow.__INITIAL_STATE__;
  const episode = state && (state.epInfo || (state.h1 && state.h1.epInfo));
  const mediaInfo = state && (state.mediaInfo || (state.h1 && state.h1.mediaInfo));
  const video = state && state.videoData;

  const extractStateTags = (): string[] => {
    const out: string[] = [];
    if (video?.tname && typeof video.tname === "string") out.push(video.tname);
    if (Array.isArray(state?.tags)) {
      for (const t of state.tags) {
        if (typeof t?.tag_name === "string" && t.tag_name.trim()) out.push(t.tag_name.trim());
      }
    }
    if (Array.isArray(mediaInfo?.styles)) {
      for (const s of mediaInfo.styles) {
        if (typeof s === "string" && s.trim()) out.push(s.trim());
      }
    }
    return out.length ? out : readDomTags();
  };

  const extractUpName = (): string => {
    return (
      video?.owner?.name ||
      state?.upData?.name ||
      state?.upInfo?.name ||
      mediaInfo?.upInfo?.name ||
      readDomText(".up-name, .up-detail-top .up-name, .staff-name") ||
      ""
    );
  };

  const extractVideoPart = (cidNum: number): string => {
    if (Array.isArray(video?.pages) && video.pages.length > 1) {
      const page = video.pages.find((p: any) => Number(p?.cid) === cidNum);
      if (page?.part) return String(page.part);
    }
    if (episode) {
      return episode.long_title || episode.titleFormat || episode.title || "";
    }
    return "";
  };

  const videoDanmaku =
    video && video.stat && typeof video.stat.danmaku === "number"
      ? video.stat.danmaku
      : null;
  const formatCount = (count: number) =>
    count >= 10000 ? `${(count / 10000).toFixed(1)}万` : count.toLocaleString("en-US");

  const player = pageWindow.player;
  if (player && typeof player.getManifest === "function") {
    try {
      const manifest = player.getManifest();
      if (manifest?.cid) {
        const mCid = Number(manifest.cid);
        const mAid = manifest.aid ? Number(manifest.aid) : 0;
        const videoMatches =
          !!video &&
          ((mCid > 0 && Number(video.cid) === mCid) ||
            (mAid > 0 && Number(video.aid) === mAid) ||
            (Array.isArray(video.pages) &&
              video.pages.some((p: any) => Number(p?.cid) === mCid)));
        const epMatches =
          !!episode &&
          ((mCid > 0 && Number(episode.cid) === mCid) ||
            (mAid > 0 && Number(episode.aid) === mAid));
        const title = videoMatches
          ? video.title || fallbackTitle
          : epMatches
            ? episode.title || episode.long_title || fallbackTitle
            : fallbackTitle;
        return {
          cid: mCid,
          aid: mAid,
          title,
          cover: ogImage ? String(ogImage).replace(/^http:/, "https:") : "",
          danmakuCount: videoMatches && videoDanmaku != null ? formatCount(videoDanmaku) : "",
          duration,
          upName: videoMatches || epMatches ? extractUpName() : readDomText(".up-name"),
          videoDesc: videoMatches
            ? video.desc || metaDesc || ""
            : epMatches
              ? mediaInfo?.evaluate || metaDesc || ""
              : metaDesc || "",
          videoTags: videoMatches || epMatches ? extractStateTags() : readDomTags(),
          videoPart: videoMatches || epMatches ? extractVideoPart(mCid) : "",
        };
      }
    } catch {
      // fall through
    }
  }

  if (video?.cid) {
    const vCid = Number(video.cid);
    return {
      cid: vCid,
      aid: video.aid ? Number(video.aid) : 0,
      title: video.title || fallbackTitle || "",
      cover: video.pic || ogImage || "",
      danmakuCount: videoDanmaku != null ? formatCount(videoDanmaku) : "",
      duration,
      upName: extractUpName(),
      videoDesc: video.desc || metaDesc || "",
      videoTags: extractStateTags(),
      videoPart: extractVideoPart(vCid),
    };
  }
  if (episode?.cid) {
    const eCid = Number(episode.cid);
    return {
      cid: eCid,
      aid: episode.aid ? Number(episode.aid) : 0,
      title: mediaInfo?.title
        ? `${mediaInfo.title} ${episode.title || episode.long_title || ""}`.trim()
        : episode.title || episode.long_title || fallbackTitle || "",
      cover: episode.pic || ogImage || "",
      danmakuCount: "",
      duration,
      upName: extractUpName(),
      videoDesc: mediaInfo?.evaluate || metaDesc || "",
      videoTags: extractStateTags(),
      videoPart: extractVideoPart(eCid),
    };
  }
  return null;
}

async function handleMainWorldRequest(
  message: Extract<ExtensionRequest, { type: "lf-main-world" }>,
  sender: chrome.runtime.MessageSender,
): Promise<{ ok: true; result: unknown } | ErrorPayload> {
  const tabId = sender.tab?.id;
  if (tabId == null) return errorPayload(new Error("无法确定当前 B 站标签页"));
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      world: "MAIN",
      func: executeMainWorldOperation,
      args: [message.operation, message.args],
    });
    return { ok: true, result: results[0]?.result };
  } catch (error) {
    return errorPayload(error);
  }
}

chrome.runtime.onMessage.addListener((message: ExtensionRequest, sender, sendResponse) => {
  if (message.type === "lf-http-abort") {
    pendingRequests.get(message.requestId)?.abort();
    sendResponse({ ok: true });
    return false;
  }
  if (message.type === "lf-http-request") {
    void handleHttpRequest(message).then(sendResponse);
    return true;
  }
  if (message.type === "lf-main-world") {
    void handleMainWorldRequest(message, sender).then(sendResponse);
    return true;
  }
  if (message.type === "video-cache-get") {
    void cacheGet(message.cid).catch(errorPayload).then(sendResponse);
    return true;
  }
  if (message.type === "video-cache-put") {
    void cachePut(message.record).catch(errorPayload).then(sendResponse);
    return true;
  }
  if (message.type === "video-cache-bulk-put") {
    void cacheBulkPut(message.records).catch(errorPayload).then(sendResponse);
    return true;
  }
  if (message.type === "video-cache-delete") {
    void cacheDelete(message.cid).catch(errorPayload).then(sendResponse);
    return true;
  }
  if (message.type === "video-cache-list") {
    void cacheList().catch(errorPayload).then(sendResponse);
    return true;
  }
  if (message.type === "video-cache-export-all") {
    void cacheExportAll().catch(errorPayload).then(sendResponse);
    return true;
  }
  if (message.type === "video-cache-clear") {
    void cacheClear().catch(errorPayload).then(sendResponse);
    return true;
  }
  return false;
});
