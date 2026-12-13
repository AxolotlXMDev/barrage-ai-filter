import { isItemHidden } from "../core/chart";
import { emptyStats } from "../core/cost";
import {
  createDefaultProfile,
  DEFAULT_PROFILE_ID,
  ensureProfilesValid,
  resolveDefaultProfile,
  resolveProfile,
} from "../core/profiles";
import type { PromptVideoContext } from "../core/prompt-vars";
import type {
  AnalysisStats,
  DanmakuDecisionItem,
  GlobalSettings,
  Mode,
  ProfileConfig,
  ResolvedProfile,
} from "../core/types";
import { fetchViewMetadata, formatCount, segUrl } from "./bilibili";

const SETTINGS_KEY = "barrageAiFilterSettings_v2";
const VIDEO_PROFILES_KEY = "barrageVideoProfiles_v2";
const MAX_VIDEO_PROFILES = 500;
const PANEL_VISIBLE_KEY = "barragePanelVisible_v2";
const PANEL_POS_KEY = "barragePanelPos_v2";

type VideoProfileEntry = {
  profileId: string;
  updatedAt: number;
};

export type PanelPosition = { left: number; top: number };

export type Phase = "idle" | "paused" | "analyzing" | "done" | "error";

export type FilteredDm = {
  text: string;
  time: number;
};

export type FilterState = {
  mode: Mode;
  phase: Phase;
  cid: number | null;
  aid: number | null;
  title: string;
  cover: string;
  danmakuCount: string;
  duration: number;
  upName: string;
  videoDesc: string;
  videoTags: string[];
  videoPart: string;
  resumeOnDone: boolean;
  profiles: ProfileConfig[];
  activeProfileId: string;
  globalProfileId: string;
  analysisItems: DanmakuDecisionItem[];
  filteredDm: FilteredDm[];
  stats: AnalysisStats;
  analyzedProfileName: string;
  analyzedAt: number | null;
  analysisComplete: boolean;
  analyzedCount: number;
  totalCount: number;
  progress: number;
  errorMsg: string;
  handledEp: string | null;
  logs: string[];
  interceptEnabled: boolean;
};

function defaultState(): FilterState {
  const def = createDefaultProfile();
  return {
    mode: "manual",
    phase: "idle",
    cid: null,
    aid: null,
    title: "",
    cover: "",
    danmakuCount: "",
    duration: 0,
    upName: "",
    videoDesc: "",
    videoTags: [],
    videoPart: "",
    resumeOnDone: true,
    profiles: [def],
    activeProfileId: DEFAULT_PROFILE_ID,
    globalProfileId: DEFAULT_PROFILE_ID,
    analysisItems: [],
    filteredDm: [],
    stats: emptyStats("USD"),
    analyzedProfileName: "",
    analyzedAt: null,
    analysisComplete: false,
    analyzedCount: 0,
    totalCount: 0,
    progress: 0,
    errorMsg: "",
    handledEp: null,
    logs: [],
    interceptEnabled: true,
  };
}

class StateStore {
  private state: FilterState = defaultState();
  private listeners = new Set<(s: FilterState) => void>();
  private decisionMap = new Map<string, DanmakuDecisionItem>();
  private globalProfileId: string = DEFAULT_PROFILE_ID;

  get(): FilterState {
    return this.state;
  }

  subscribe(fn: (s: FilterState) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn(this.state);
  }

  getDefaultProfile(): ProfileConfig {
    return (
      this.state.profiles.find((p) => p.id === DEFAULT_PROFILE_ID) ??
      createDefaultProfile()
    );
  }

  getActiveProfile(): ProfileConfig {
    return (
      this.state.profiles.find((p) => p.id === this.state.activeProfileId) ??
      this.getDefaultProfile()
    );
  }

  getPromptContext(): PromptVideoContext {
    return {
      title: this.state.title,
      upName: this.state.upName,
      desc: this.state.videoDesc,
      tags: this.state.videoTags,
      part: this.state.videoPart,
      duration: this.state.duration,
    };
  }

  getResolvedProfile(profileId?: string): ResolvedProfile {
    const def = this.getDefaultProfile();
    if (!profileId || profileId === DEFAULT_PROFILE_ID) {
      if (profileId === DEFAULT_PROFILE_ID) return resolveDefaultProfile(def);
      return resolveProfile(this.getActiveProfile(), def);
    }
    const target = this.state.profiles.find((p) => p.id === profileId) ?? def;
    return resolveProfile(target, def);
  }

  private rebuildDerived(): void {
    const resolved = this.getResolvedProfile();
    const map = new Map<string, DanmakuDecisionItem>();
    const filtered: FilteredDm[] = [];
    let decided = 0;

    for (const item of this.state.analysisItems) {
      const key = item.text.trim();
      const prev = map.get(key);
      if (!prev || (prev.source === "pending" && item.source !== "pending")) {
        map.set(key, item);
      }
      if (item.source !== "pending") decided++;
      if (isItemHidden(item, resolved.hideThreshold, this.state.interceptEnabled)) {
        filtered.push({ text: item.text, time: item.time });
      }
    }

    this.decisionMap = map;
    this.state.filteredDm = filtered;
    this.state.analyzedCount = decided;
    this.state.totalCount = this.state.analysisItems.length;
    this.state.progress = this.state.totalCount
      ? decided / this.state.totalCount
      : this.state.phase === "done"
        ? 1
        : 0;
  }

  patch(p: Partial<FilterState>): void {
    Object.assign(this.state, p);
    if (
      p.analysisItems !== undefined ||
      p.profiles !== undefined ||
      p.activeProfileId !== undefined ||
      p.interceptEnabled !== undefined
    ) {
      this.rebuildDerived();
    }
    this.emit();
  }

  pushLog(line: string): void {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const ts = `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
    this.state.logs = [...this.state.logs, `[${ts}] ${line}`];
    this.emit();
  }

  resetForEpisode(
    cid: number,
    aid: number,
    title: string,
    cover: string,
    danmakuCount: string,
    duration = 0,
    meta?: {
      upName?: string;
      videoDesc?: string;
      videoTags?: string[];
      videoPart?: string;
    },
  ): void {
    this.decisionMap.clear();
    this.state = {
      ...defaultState(),
      cid,
      aid,
      title,
      cover,
      danmakuCount,
      duration,
      upName: meta?.upName ?? this.state.upName,
      videoDesc: meta?.videoDesc ?? this.state.videoDesc,
      videoTags: meta?.videoTags ?? this.state.videoTags,
      videoPart: meta?.videoPart ?? this.state.videoPart,
      mode: this.state.mode,
      resumeOnDone: this.state.resumeOnDone,
      profiles: this.state.profiles,
      activeProfileId: this.state.activeProfileId,
      globalProfileId: this.state.globalProfileId,
    };
    this.emit();
  }

  resetForUrlChange(): void {
    this.decisionMap.clear();
    this.state = {
      ...defaultState(),
      mode: this.state.mode,
      resumeOnDone: this.state.resumeOnDone,
      profiles: this.state.profiles,
      activeProfileId: this.state.activeProfileId,
      globalProfileId: this.state.globalProfileId,
    };
    this.emit();
  }

  async rememberVideoProfile(cid: number, profileId: string): Promise<void> {
    if (!Number.isSafeInteger(cid) || cid <= 0) return;
    try {
      const raw = await LFStore.get<Record<string, VideoProfileEntry>>(VIDEO_PROFILES_KEY, {});
      const map: Record<string, VideoProfileEntry> =
        raw && typeof raw === "object" && !Array.isArray(raw) ? { ...raw } : {};
      map[String(cid)] = { profileId, updatedAt: Date.now() };
      const keys = Object.keys(map);
      if (keys.length > MAX_VIDEO_PROFILES) {
        keys.sort((a, b) => (map[a]?.updatedAt ?? 0) - (map[b]?.updatedAt ?? 0));
        for (const k of keys.slice(0, keys.length - MAX_VIDEO_PROFILES)) {
          delete map[k];
        }
      }
      await LFStore.set(VIDEO_PROFILES_KEY, map);
    } catch {
      // 环境不支持存储时静默
    }
  }

  async getRememberedVideoProfile(cid: number): Promise<string | null> {
    if (!Number.isSafeInteger(cid) || cid <= 0) return null;
    try {
      const raw = await LFStore.get<Record<string, VideoProfileEntry>>(VIDEO_PROFILES_KEY, {});
      const entry = raw && typeof raw === "object" ? raw[String(cid)] : undefined;
      return entry && typeof entry.profileId === "string" && entry.profileId
        ? entry.profileId
        : null;
    } catch {
      return null;
    }
  }

  async applyVideoProfile(cid: number): Promise<boolean> {
    const savedId = await this.getRememberedVideoProfile(cid);
    const hasSaved = !!savedId && this.state.profiles.some((p) => p.id === savedId);
    if (hasSaved && savedId) {
      if (this.state.activeProfileId !== savedId) {
        this.patch({ activeProfileId: savedId });
      }
      return true;
    }
    const fallbackId = this.state.profiles.some((p) => p.id === this.globalProfileId)
      ? this.globalProfileId
      : DEFAULT_PROFILE_ID;
    if (this.state.activeProfileId !== fallbackId) {
      this.patch({ activeProfileId: fallbackId });
    }
    return false;
  }

  async saveSettings(
    next?: Partial<GlobalSettings> & { globalProfileId?: string },
  ): Promise<void> {
    const prevActiveId = this.state.activeProfileId;
    if (next) {
      const profiles = next.profiles
        ? ensureProfilesValid(next.profiles)
        : this.state.profiles;
      if (next.globalProfileId !== undefined) {
        this.globalProfileId = profiles.some((p) => p.id === next.globalProfileId)
          ? next.globalProfileId
          : DEFAULT_PROFILE_ID;
      } else if (!profiles.some((p) => p.id === this.globalProfileId)) {
        this.globalProfileId = DEFAULT_PROFILE_ID;
      }
      const candidateId = next.activeProfileId ?? this.state.activeProfileId;
      const activeProfileId = profiles.some((p) => p.id === candidateId)
        ? candidateId
        : DEFAULT_PROFILE_ID;

      if (next.activeProfileId !== undefined) {
        if (this.state.cid === null && next.globalProfileId === undefined) {
          this.globalProfileId = activeProfileId;
        } else if (this.state.cid !== null && activeProfileId !== prevActiveId) {
          await this.rememberVideoProfile(this.state.cid, activeProfileId);
        }
      }

      this.patch({
        ...(next.mode ? { mode: next.mode } : {}),
        ...(next.resumeOnDone !== undefined ? { resumeOnDone: next.resumeOnDone } : {}),
        profiles,
        activeProfileId,
        globalProfileId: this.globalProfileId,
      });
    }
    try {
      const payload: GlobalSettings = {
        activeProfileId: this.globalProfileId,
        mode: this.state.mode,
        resumeOnDone: this.state.resumeOnDone,
        profiles: this.state.profiles,
      };
      await LFStore.set(SETTINGS_KEY, payload);
    } catch {
      // 环境不支持存储时静默
    }
  }

  async setMode(mode: Mode): Promise<void> {
    await this.saveSettings({ mode });
  }

  async setActiveProfile(profileId: string): Promise<void> {
    const validId = this.state.profiles.some((p) => p.id === profileId)
      ? profileId
      : DEFAULT_PROFILE_ID;
    if (this.state.cid !== null) {
      this.patch({ activeProfileId: validId });
      await this.rememberVideoProfile(this.state.cid, validId);
      return;
    }
    this.globalProfileId = validId;
    this.patch({ activeProfileId: validId, globalProfileId: validId });
    await this.saveSettings();
  }

  async loadSettings(): Promise<GlobalSettings | null> {
    try {
      const saved = await LFStore.get<GlobalSettings | null>(SETTINGS_KEY, null);
      if (saved && typeof saved === "object" && Array.isArray(saved.profiles)) {
        const profiles = ensureProfilesValid(saved.profiles);
        const activeProfileId = profiles.some((p) => p.id === saved.activeProfileId)
          ? saved.activeProfileId
          : DEFAULT_PROFILE_ID;
        const mode: Mode = saved.mode === "auto" ? "auto" : "manual";
        const resumeOnDone =
          typeof saved.resumeOnDone === "boolean" ? saved.resumeOnDone : true;
        this.globalProfileId = activeProfileId;
        this.patch({
          profiles,
          activeProfileId,
          globalProfileId: activeProfileId,
          mode,
          resumeOnDone,
        });
        return { activeProfileId, mode, resumeOnDone, profiles };
      }
    } catch {
      // 读取失败时保留默认配置
    }
    return null;
  }

  shouldHide(text: string): boolean {
    if (!this.state.interceptEnabled) return false;
    const item = this.decisionMap.get(text.trim());
    if (!item) return false;
    return isItemHidden(
      item,
      this.getResolvedProfile().hideThreshold,
      this.state.interceptEnabled,
    );
  }
}

export const store = new StateStore();

export async function controlPlayback(action: "pause" | "play"): Promise<void> {
  try {
    await LFRuntime.runInMainWorld(() => "noop", { args: [action] });
  } catch {
    // 静默
  }
}

export async function seekTo(seconds: number): Promise<void> {
  try {
    await LFRuntime.runInMainWorld(() => "noop", { args: [seconds] });
  } catch {
    // 静默
  }
}

export async function readEpisodeInfo(): Promise<{
  cid: number;
  aid: number;
  title: string;
  cover: string;
  danmakuCount: string;
  duration: number;
  upName: string;
  videoDesc: string;
  videoTags: string[];
  videoPart: string;
} | null> {
  try {
    const info = await LFRuntime.runInMainWorld<{
      cid: number;
      aid: number;
      title: string;
      cover: string;
      danmakuCount: string;
      duration?: number;
      upName?: string;
      videoDesc?: string;
      videoTags?: string[];
      videoPart?: string;
    } | null>(() => null);
    if (info && info.cid) {
      let danmakuCount = info.danmakuCount || "";
      let title = info.title || "";
      let upName = info.upName || "";
      let videoDesc = info.videoDesc || "";
      const videoTags = Array.isArray(info.videoTags) ? [...info.videoTags] : [];
      const videoPart = info.videoPart || "";

      if (info.aid && (!danmakuCount || !upName || !videoDesc)) {
        const viaApi = await fetchViewMetadata(info.aid);
        if (viaApi) {
          if (!danmakuCount && viaApi.danmakuCount) danmakuCount = viaApi.danmakuCount;
          if (!title && viaApi.title) title = viaApi.title;
          if (!upName && viaApi.upName) upName = viaApi.upName;
          if (!videoDesc && viaApi.desc) videoDesc = viaApi.desc;
          if (viaApi.tname && !videoTags.includes(viaApi.tname)) {
            videoTags.unshift(viaApi.tname);
          }
        }
      }
      return {
        cid: info.cid,
        aid: info.aid || 0,
        title,
        cover: info.cover || "",
        danmakuCount,
        duration: typeof info.duration === "number" && Number.isFinite(info.duration) ? info.duration : 0,
        upName,
        videoDesc,
        videoTags,
        videoPart,
      };
    }
  } catch {
    // ignore
  }
  return null;
}

export async function readPlaybackTime(): Promise<{
  currentTime: number;
  duration: number;
}> {
  const videoEl =
    typeof document !== "undefined" ? document.querySelector("video") : null;
  if (videoEl && Number.isFinite(videoEl.currentTime)) {
    return {
      currentTime: Math.max(0, videoEl.currentTime),
      duration:
        Number.isFinite(videoEl.duration) && videoEl.duration > 0
          ? videoEl.duration
          : store.get().duration,
    };
  }
  try {
    const res = await LFRuntime.runInMainWorld<{
      currentTime?: number;
      duration?: number;
    } | null>(() => null, { args: ["__playback_time__"] });
    return {
      currentTime:
        typeof res?.currentTime === "number" && Number.isFinite(res.currentTime)
          ? Math.max(0, res.currentTime)
          : 0,
      duration:
        typeof res?.duration === "number" && Number.isFinite(res.duration) && res.duration > 0
          ? res.duration
          : store.get().duration,
    };
  } catch {
    return { currentTime: 0, duration: store.get().duration };
  }
}

export { segUrl };

const CURSOR_ANCHOR_ID = "lf-spoiler-cursor-anchor";
let hidePanelFrame: number | null = null;

export async function loadPanelVisibility(): Promise<boolean> {
  try {
    return (await LFStore.get<boolean>(PANEL_VISIBLE_KEY, false)) === true;
  } catch {
    return false;
  }
}

function savePanelVisibility(visible: boolean): void {
  void LFStore.set(PANEL_VISIBLE_KEY, visible).catch(() => undefined);
}

export async function loadPanelPosition(): Promise<PanelPosition | null> {
  try {
    const pos = await LFStore.get<PanelPosition | null>(PANEL_POS_KEY, null);
    if (
      pos &&
      typeof pos.left === "number" &&
      Number.isFinite(pos.left) &&
      typeof pos.top === "number" &&
      Number.isFinite(pos.top)
    ) {
      return { left: pos.left, top: pos.top };
    }
    return null;
  } catch {
    return null;
  }
}

export function savePanelPosition(pos: PanelPosition): void {
  void LFStore.set(PANEL_POS_KEY, {
    left: Math.round(pos.left),
    top: Math.round(pos.top),
  }).catch(() => undefined);
}

function ensureCursorAnchor(x: number, y: number): void {
  let anchor = document.getElementById(CURSOR_ANCHOR_ID);
  if (!anchor) {
    anchor = document.createElement("div");
    anchor.id = CURSOR_ANCHOR_ID;
    anchor.style.cssText =
      "position:fixed;left:" +
      (x - 12) +
      "px;top:" +
      (y - 12) +
      "px;width:24px;height:24px;background:transparent;border:none;padding:0;margin:0;" +
      "cursor:default;z-index:2147483647;";
    document.body.appendChild(anchor);
    LFRuntime.trackNode(anchor);
  } else {
    anchor.style.left = x - 12 + "px";
    anchor.style.top = y - 12 + "px";
  }
}

function removeCursorAnchor(): void {
  const anchor = document.getElementById(CURSOR_ANCHOR_ID);
  if (anchor && anchor.parentNode) anchor.parentNode.removeChild(anchor);
}

export function hidePanelHost(): void {
  const host = document.getElementById("lf-spoiler-dm-root");
  if (!host) return;
  const r = host.getBoundingClientRect();
  ensureCursorAnchor(Math.round(r.left + r.width / 2), Math.round(r.top + 20));
  if (hidePanelFrame !== null) cancelAnimationFrame(hidePanelFrame);
  savePanelVisibility(false);
  hidePanelFrame = requestAnimationFrame(() => {
    host.style.display = "none";
    hidePanelFrame = null;
  });
}

export function showPanelHost(): void {
  if (hidePanelFrame !== null) {
    cancelAnimationFrame(hidePanelFrame);
    hidePanelFrame = null;
  }
  removeCursorAnchor();
  const host = document.getElementById("lf-spoiler-dm-root");
  if (host) {
    host.style.display = "";
    savePanelVisibility(true);
  }
}
