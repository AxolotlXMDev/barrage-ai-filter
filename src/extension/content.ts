import "./runtime";
import { createApp } from "vue";
import MainPanel from "../components/MainPanel.vue";
import { analyzeEpisode, restoreLastVideo, runOnce, stop } from "../services/engine";
import { registerInterceptor, restoreAllMasked } from "../services/interceptor";
import {
  hidePanelHost,
  loadPanelVisibility,
  readEpisodeInfo,
  showPanelHost,
  store,
} from "../services/state";
import { videoNavigationKey } from "./video-cache";

const HOST_ID = "lf-spoiler-dm-root";
const TOGGLE_ID = "lf-spoiler-dm-toggle";

function cleanVideoKey(url: string): string {
  if (!url) return "";
  try {
    return videoNavigationKey(url);
  } catch {
    return url.split(/[?#]/)[0] || url;
  }
}

function shouldAutoRun(): boolean {
  const state = store.get();
  if (state.mode !== "auto" || state.phase !== "idle") return false;
  const resolved = store.getResolvedProfile();
  const hasRules =
    store.getDefaultProfile().rules.some((r) => r.enabled) ||
    resolved.rules.some((r) => r.enabled);
  return !!resolved.apiKey.trim() || hasRules;
}

function refreshVideoInfo(
  maxAttempts = 15,
  delayMs = 250,
  previousCid: number | null = null,
): Promise<boolean> {
  const expectedKey = cleanVideoKey(location.href);
  return new Promise((resolve) => {
    let attempt = 0;
    const tick = async () => {
      attempt++;
      const info = await readEpisodeInfo();
      if (cleanVideoKey(location.href) !== expectedKey) {
        resolve(false);
        return;
      }
      const isNewVideo =
        info && info.cid && (previousCid === null || info.cid !== previousCid);
      if (isNewVideo) {
        store.patch({
          cid: info.cid,
          aid: info.aid || 0,
          title: info.title || "",
          cover: info.cover || "",
          danmakuCount: info.danmakuCount || "",
          duration: info.duration || 0,
          upName: info.upName || "",
          videoDesc: info.videoDesc || "",
          videoTags: info.videoTags || [],
          videoPart: info.videoPart || "",
        });
        await store.applyVideoProfile(info.cid);
        await restoreLastVideo();
        if (cleanVideoKey(location.href) !== expectedKey) {
          resolve(false);
          return;
        }
        resolve(true);
        return;
      }
      if (attempt >= maxAttempts) {
        resolve(false);
        return;
      }
      setTimeout(tick, delayMs);
    };
    void tick();
  });
}

async function bootstrap() {
  await store.loadSettings();
  const panelVisible = await loadPanelVisibility();

  LFRuntime.mountHot("barrage-ai-filter-main", ({ onDispose }) => {
    if (!document.getElementById(HOST_ID)) {
      const host = document.createElement("div");
      host.id = HOST_ID;
      host.style.cssText =
        "position:fixed;top:110px;right:16px;z-index:2147483640;" +
        (panelVisible ? "" : "display:none;");
      document.body.appendChild(host);
      LFRuntime.trackNode(host);
    }

    function ensureToggleIntoDmRoot() {
      if (document.getElementById(TOGGLE_ID)) return;
      const dmSetting = document.querySelector(".bpx-player-dm-setting");
      const dmRoot = dmSetting && dmSetting.parentElement;
      if (!dmRoot || !dmSetting) return;
      const toggle = document.createElement("button");
      toggle.id = TOGGLE_ID;
      toggle.removeAttribute("title");
      toggle.style.cssText =
        "display:inline-flex;align-items:center;justify-content:center;" +
        "width:24px;height:24px;margin-right:16px;flex:0 0 auto;position:relative;" +
        "background:transparent;border:none;color:#61666d;cursor:pointer;" +
        "padding:0;transition:color .15s;";
      toggle.innerHTML =
        '<svg width="25" height="25" viewBox="0 0 24 24" fill="currentColor" xmlns="http://www.w3.org/2000/svg">' +
        '<circle cx="12" cy="4.6" r="1.4" fill="currentColor"/>' +
        '<rect x="10.8" y="5.8" width="2.4" height="2.4" fill="currentColor"/>' +
        '<rect x="5.5" y="8" width="13" height="10.5" rx="3.5" fill="currentColor"/>' +
        '<rect x="8.6" y="11.2" width="3.2" height="3.2" rx="1" fill="#fff"/>' +
        '<rect x="12.2" y="11.2" width="3.2" height="3.2" rx="1" fill="#fff"/>' +
        '<circle cx="9.6" cy="15.4" r="0.9" fill="currentColor"/>' +
        '<circle cx="14.4" cy="15.4" r="0.9" fill="currentColor"/>' +
        '<rect x="7" y="18.5" width="2" height="2.2" rx="0.6" fill="currentColor"/>' +
        '<rect x="15" y="18.5" width="2" height="2.2" rx="0.6" fill="currentColor"/>' +
        "</svg>" +
        '<div class="lf-dm-toggle-tip">弹幕 AI 过滤器</div>' +
        "<style>" +
        ".lf-dm-toggle-tip{" +
        "position:absolute;bottom:calc(100% + 6px);left:50%;transform:translateX(-50%);" +
        "background-color:rgb(35,37,39);color:#fff;font-size:12px;line-height:1.5;" +
        "padding:6px 10px;border-radius:6px;white-space:nowrap;opacity:0;" +
        "pointer-events:none;transition:opacity .18s;z-index:999999;}" +
        `#${TOGGLE_ID}:hover{color:#00a1d6;}` +
        `#${TOGGLE_ID}:hover .lf-dm-toggle-tip{opacity:1;}` +
        "</style>";
      toggle.addEventListener("mouseenter", () => {
        toggle.style.color = "#00a1d6";
      });
      toggle.addEventListener("mouseleave", () => {
        toggle.style.color = "#61666d";
      });
      toggle.addEventListener("click", () => {
        const host = document.getElementById(HOST_ID);
        if (!host) return;
        const isHidden =
          host.style.display === "none" || getComputedStyle(host).display === "none";
        if (isHidden) showPanelHost();
        else hidePanelHost();
      });
      dmSetting.insertAdjacentElement("afterend", toggle);
      LFRuntime.trackNode(toggle);
    }

    ensureToggleIntoDmRoot();
    const dmRootTimer = setInterval(ensureToggleIntoDmRoot, 500);
    onDispose(() => clearInterval(dmRootTimer));

    const app = createApp(MainPanel);
    app.mount(`#${HOST_ID}`);
    onDispose(() => {
      app.unmount();
      const t = document.getElementById(TOGGLE_ID);
      if (t && t.parentNode) t.parentNode.removeChild(t);
    });

    const unsubInterceptor = registerInterceptor();
    onDispose(() => {
      if (typeof unsubInterceptor === "function") unsubInterceptor();
    });
  });

  let lastVideoKey = cleanVideoKey(location.href);
  function watchUrlChange() {
    const cur = cleanVideoKey(location.href);
    if (cur && cur !== lastVideoKey) {
      lastVideoKey = cur;
      const previousCid = store.get().cid;
      stop(false);
      restoreAllMasked();
      store.resetForUrlChange();
      void refreshVideoInfo(15, 250, previousCid).then((ready) => {
        if (ready && shouldAutoRun()) {
          void runOnce("auto");
        }
      });
    }
  }

  const origPush = history.pushState;
  const origReplace = history.replaceState;
  history.pushState = function (...args) {
    const r = origPush.apply(this, args);
    watchUrlChange();
    return r;
  };
  history.replaceState = function (...args) {
    const r = origReplace.apply(this, args);
    watchUrlChange();
    return r;
  };
  setInterval(watchUrlChange, 500);

  const ready = await refreshVideoInfo();
  if (ready && shouldAutoRun()) {
    await analyzeEpisode({ mode: "auto", resumeOnDone: store.get().resumeOnDone });
  }
}

void bootstrap();
