// 弹幕屏蔽层:DOM 层拦截。
// 实测:B站新版番剧播放器(video-page-v2)把弹幕渲染成 DOM 元素
//   · 滚动弹幕容器: .bpx-player-row-dm-wrap 等
//   · 每条弹幕:     div.bili-danmaku-x-dm,textContent 即弹幕文本
// 因播放器会复用弹幕节点(仅改 textContent),MutationObserver 的 childList 不可靠,
// 采用"轻量轮询扫描 + MutationObserver 加速"方式:
//   · 直接隐藏(hide):给外层弹幕节点打 data-lf-dm-hidden="1",通过 CSS visibility/opacity 隐藏整条弹幕
//     (含高赞 👍、+1 图标、SVG 与伪元素),同时保留节点布局与动画生命周期以兼容节点复用;
//   · 替换文本(replace):将文本节点改写为指定占位文本(如 <已屏蔽>),保留节点/样式/动画。

import { store } from "./state";

const HIDDEN_ATTR = "data-lf-dm-hidden";
const HIDDEN_STYLE_ID = "lf-dm-hidden-style";
const HIDDEN_CSS = `
[${HIDDEN_ATTR}="1"],
[${HIDDEN_ATTR}="1"] *,
[${HIDDEN_ATTR}="1"]::before,
[${HIDDEN_ATTR}="1"]::after,
[${HIDDEN_ATTR}="1"] *::before,
[${HIDDEN_ATTR}="1"] *::after {
  visibility: hidden !important;
  opacity: 0 !important;
  pointer-events: none !important;
  user-select: none !important;
}
`;

type MaskPolicy = { mode: "hide" } | { mode: "replace"; text: string };

/** 读取当前屏蔽策略: 直接隐藏或替换为指定非空文本。 */
function getMaskPolicy(): MaskPolicy {
  const profile = store.getResolvedProfile();
  if (profile.replaceMode === "hide" || profile.replaceText === "") {
    return { mode: "hide" };
  }
  return { mode: "replace", text: profile.replaceText };
}

function ensureHiddenStyle(): void {
  if (typeof document === "undefined") return;
  if (document.getElementById(HIDDEN_STYLE_ID)) return;
  const root = document.head || document.documentElement;
  if (!root) return;
  const style = document.createElement("style");
  style.id = HIDDEN_STYLE_ID;
  style.textContent = HIDDEN_CSS;
  root.appendChild(style);
}

function removeHiddenStyle(): void {
  if (typeof document === "undefined") return;
  const style = document.getElementById(HIDDEN_STYLE_ID);
  if (style && style.parentNode) style.parentNode.removeChild(style);
}

const WRAP_SELECTORS = [
  ".bpx-player-row-dm-wrap",
  ".bpx-player-adv-dm-wrap",
  ".bpx-player-render-dm-wrap",
];
const ITEM_SELECTOR = ".bili-danmaku-x-dm, .bili-danmaku-x-dm-scroll, .bili-danmaku-x-dm-bottom";

// 外层弹幕节点集合:用于直接隐藏模式下统一恢复或清理复用节点。
const hiddenNodes = new Set<Element>();
// 被替换文本的节点 -> 原文与外层弹幕节点。用于还原或切换回隐藏模式。
const replacedNodes = new Map<
  Element,
  { dmNode: Element; original: string; replacement: string }
>();

/** 判断某条弹幕文本是否应屏蔽(有风险=true 才屏蔽) */
function shouldMask(text: string): boolean {
  return store.shouldHide(text.trim());
}

/** 将内部子节点(如 .bili-danmaku-x-high-text)解析回外层弹幕节点 */
function resolveDanmakuNode(node: Element): Element {
  if (typeof node.closest === "function") {
    const outer = node.closest(ITEM_SELECTOR);
    if (outer) return outer;
  }
  return node;
}

/** 判断节点是否为"高级/顶部固定"弹幕(文本包在子元素里,外层还有 +1 / 👍 图标等) */
function pickTextTarget(node: Element): Element {
  // 顶部/高级/高赞弹幕:纯文本在 .bili-danmaku-x-high-text 子元素里,外层 textContent 会拼上 +1 / 👍 等图标文本,
  // 导致按纯文本匹配失败。
  const ht = node.querySelector(".bili-danmaku-x-high-text");
  if (ht) return ht;
  return node;
}

function hideDanmakuNode(dmNode: Element): void {
  ensureHiddenStyle();
  if (dmNode.getAttribute(HIDDEN_ATTR) !== "1") {
    dmNode.setAttribute(HIDDEN_ATTR, "1");
  }
  hiddenNodes.add(dmNode);
}

function unhideDanmakuNode(dmNode: Element): void {
  if (dmNode.getAttribute(HIDDEN_ATTR) === "1") {
    dmNode.removeAttribute(HIDDEN_ATTR);
  }
  hiddenNodes.delete(dmNode);
}

/** 处理一个弹幕节点:按当前策略隐藏整条弹幕或改写其文本 */
export function processDanmakuNode(node: Element, cachedPolicy?: MaskPolicy): void {
  const dmNode = resolveDanmakuNode(node);
  const target = pickTextTarget(dmNode);
  const policy = cachedPolicy ?? getMaskPolicy();
  const known = replacedNodes.get(target);

  if (known) {
    // B 站会复用节点；文本已被播放器换掉时，不得恢复上一次弹幕。
    if (target.textContent !== known.replacement) {
      replacedNodes.delete(target);
    } else if (!shouldMask(known.original)) {
      target.textContent = known.original;
      replacedNodes.delete(target);
      unhideDanmakuNode(dmNode);
      return;
    } else if (policy.mode === "hide") {
      target.textContent = known.original;
      replacedNodes.delete(target);
      hideDanmakuNode(dmNode);
      return;
    } else {
      unhideDanmakuNode(dmNode);
      if (policy.text !== known.replacement) {
        known.replacement = policy.text;
        target.textContent = policy.text;
      }
      return;
    }
  }

  const original = target.textContent || "";
  if (original.trim() && shouldMask(original)) {
    if (policy.mode === "hide") {
      hideDanmakuNode(dmNode);
    } else {
      unhideDanmakuNode(dmNode);
      replacedNodes.set(target, { dmNode, original, replacement: policy.text });
      target.textContent = policy.text;
    }
  } else {
    unhideDanmakuNode(dmNode);
  }
}

/** 只还原仍属于本插件的改写与隐藏标记，避免污染播放器已复用的节点。 */
export function restoreAllMasked(): void {
  for (const [target, saved] of replacedNodes) {
    if (target.isConnected && target.textContent === saved.replacement) {
      target.textContent = saved.original;
    }
  }
  replacedNodes.clear();

  for (const dmNode of hiddenNodes) {
    if (dmNode.getAttribute(HIDDEN_ATTR) === "1") {
      dmNode.removeAttribute(HIDDEN_ATTR);
    }
  }
  hiddenNodes.clear();
}

/** 双向同步：提高阈值会恢复原文/取消隐藏，降低阈值会屏蔽当前可见弹幕。 */
export function applyAllMasked(): void {
  const state = store.get();
  const hasActiveMasks = state.interceptEnabled && state.filteredDm.length > 0;
  if (!hasActiveMasks && hiddenNodes.size === 0 && replacedNodes.size === 0) {
    return;
  }
  const policy = getMaskPolicy();
  if (hasActiveMasks && policy.mode === "hide") {
    ensureHiddenStyle();
  }
  for (const [target, saved] of Array.from(replacedNodes.entries())) {
    if (!target.isConnected) {
      replacedNodes.delete(target);
      if (!saved.dmNode.isConnected) hiddenNodes.delete(saved.dmNode);
    } else {
      processDanmakuNode(saved.dmNode, policy);
    }
  }
  for (const dmNode of Array.from(hiddenNodes)) {
    if (!dmNode.isConnected) hiddenNodes.delete(dmNode);
    else processDanmakuNode(dmNode, policy);
  }
  if (!hasActiveMasks) return;
  for (const node of collectDmNodes()) processDanmakuNode(node, policy);
}

/** 从容器收集所有弹幕条目节点 */
function collectDmNodes(): Element[] {
  const nodes: Element[] = [];
  for (const sel of WRAP_SELECTORS) {
    const containers = document.querySelectorAll(sel);
    for (const c of containers) {
      for (const el of c.querySelectorAll(ITEM_SELECTOR)) nodes.push(el);
      // 兜底:容器直接叶子文本子元素
      for (const el of Array.from(c.children)) {
        if (el.children.length === 0 && el.textContent) nodes.push(el);
      }
    }
  }
  return nodes;
}

/**
 * 注册 DOM 弹幕屏蔽。轮询扫描 + observer 加速。
 * 返回取消函数(清状态,停止轮询与 observer)。
 */
export function registerInterceptor(): () => void {
  let active = true;
  let timer: any = null;
  const observers: MutationObserver[] = [];

  const sweep = () => {
    if (!active) return;
    applyAllMasked();
  };

  let lastItems = store.get().analysisItems;
  let lastFiltered = store.get().filteredDm;
  let lastEnabled = store.get().interceptEnabled;
  let lastProfile = store.getResolvedProfile();
  let lastReplaceMode = lastProfile.replaceMode;
  let lastReplaceText = lastProfile.replaceText;
  let lastThreshold = lastProfile.hideThreshold;
  const unsubscribe = store.subscribe(state => {
    const profile = store.getResolvedProfile();
    if (
      state.analysisItems !== lastItems ||
      state.filteredDm !== lastFiltered ||
      state.interceptEnabled !== lastEnabled ||
      profile.replaceMode !== lastReplaceMode ||
      profile.replaceText !== lastReplaceText ||
      profile.hideThreshold !== lastThreshold
    ) {
      lastItems = state.analysisItems;
      lastFiltered = state.filteredDm;
      lastEnabled = state.interceptEnabled;
      lastReplaceMode = profile.replaceMode;
      lastReplaceText = profile.replaceText;
      lastThreshold = profile.hideThreshold;
      sweep();
    }
  });

  // 观察器:新增节点与文本变更即时处理
  const attach = () => {
    for (const sel of WRAP_SELECTORS) {
      for (const container of document.querySelectorAll(sel)) {
        const obs = new MutationObserver((mutations) => {
          if (!active) return;
          const state = store.get();
          const hasActiveMasks = state.interceptEnabled && state.filteredDm.length > 0;
          if (!hasActiveMasks && hiddenNodes.size === 0 && replacedNodes.size === 0) {
            return;
          }
          const policy = getMaskPolicy();
          for (const m of mutations) {
            if (m.type === "characterData") {
              if (m.target.parentElement) processDanmakuNode(m.target.parentElement, policy);
              continue;
            }
            for (const added of m.addedNodes) {
              if (added instanceof Element) {
                processDanmakuNode(added, policy);
                if (typeof added.querySelectorAll === "function") {
                  for (const child of added.querySelectorAll(ITEM_SELECTOR)) {
                    processDanmakuNode(child, policy);
                  }
                }
              } else if (m.target instanceof Element) {
                processDanmakuNode(m.target, policy);
              }
            }
          }
        });
        obs.observe(container, { childList: true, subtree: true, characterData: true });
        observers.push(obs);
      }
    }
  };

  ensureHiddenStyle();
  // 轮询扫描(应对节点复用改文本、以及容器在 SPA 中重建)
  timer = setInterval(sweep, 300);
  sweep();
  attach();

  return () => {
    active = false;
    unsubscribe();
    restoreAllMasked();
    removeHiddenStyle();
    if (timer) clearInterval(timer);
    for (const o of observers) o.disconnect();
    observers.length = 0;
  };
}
