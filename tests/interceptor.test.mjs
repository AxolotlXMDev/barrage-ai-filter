import assert from "node:assert/strict";
import test from "node:test";
import { createDefaultProfile } from "../src/core/profiles.ts";

class FakeElement {
  constructor(tagName = "div") {
    this.tagName = tagName.toUpperCase();
    this.id = "";
    this.className = "";
    this.attributes = new Map();
    this.children = [];
    this.parentElement = null;
    this.parentNode = null;
    this._textContent = "";
    this.isConnected = false;
  }

  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return this.children.map((c) => c.textContent).join("");
  }

  set textContent(value) {
    this.children = [];
    this._textContent = String(value ?? "");
  }

  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }

  getAttribute(name) {
    return this.attributes.has(name) ? this.attributes.get(name) : null;
  }

  removeAttribute(name) {
    this.attributes.delete(name);
  }

  appendChild(child) {
    child.parentElement = this;
    child.parentNode = this;
    child.setConnected(this.isConnected);
    this.children.push(child);
    return child;
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentElement = null;
      child.parentNode = null;
      child.setConnected(false);
    }
    return child;
  }

  setConnected(connected) {
    this.isConnected = connected;
    for (const child of this.children) {
      child.setConnected(connected);
    }
  }

  matchesSelector(selector) {
    const parts = selector
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const classes = this.className.split(/\s+/).filter(Boolean);
    return parts.some((part) => {
      if (part.startsWith(".")) return classes.includes(part.slice(1));
      if (part.startsWith("#")) return this.id === part.slice(1);
      return this.tagName === part.toUpperCase();
    });
  }

  closest(selector) {
    let cur = this;
    while (cur) {
      if (cur.matchesSelector(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }

  querySelector(selector) {
    for (const child of this.children) {
      if (child.matchesSelector(selector)) return child;
      const nested = child.querySelector(selector);
      if (nested) return nested;
    }
    return null;
  }

  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (child.matchesSelector(selector)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
}

function setupFakeDocument() {
  const root = new FakeElement("html");
  root.setConnected(true);
  const head = new FakeElement("head");
  const body = new FakeElement("body");
  root.appendChild(head);
  root.appendChild(body);

  const wrap = new FakeElement("div");
  wrap.className = "bpx-player-row-dm-wrap";
  body.appendChild(wrap);

  const doc = {
    head,
    body,
    documentElement: root,
    createElement(tag) {
      return new FakeElement(tag);
    },
    getElementById(id) {
      return root.querySelector(`#${id}`);
    },
    querySelectorAll(selector) {
      return root.querySelectorAll(selector);
    },
  };

  globalThis.document = doc;
  globalThis.Element = FakeElement;

  return { doc, head, body, wrap };
}

function createHighLikeDanmaku(text, iconText = "👍") {
  const dm = new FakeElement("div");
  dm.className = "bili-danmaku-x-dm";
  const icon = new FakeElement("span");
  icon.className = "bili-danmaku-x-high-icon";
  icon.textContent = iconText;
  const textEl = new FakeElement("span");
  textEl.className = "bili-danmaku-x-high-text";
  textEl.textContent = text;
  dm.appendChild(icon);
  dm.appendChild(textEl);
  return { dm, icon, textEl };
}

const { wrap } = setupFakeDocument();
const { store } = await import("../src/services/state.ts");
const { applyAllMasked, processDanmakuNode, restoreAllMasked } = await import(
  "../src/services/interceptor.ts"
);

function resetState(replaceMode, replaceText = "<已屏蔽>") {
  restoreAllMasked();
  wrap.children = [];
  const profile = createDefaultProfile();
  profile.replaceMode = replaceMode;
  profile.replaceText = replaceText;
  store.patch({
    profiles: [profile],
    activeProfileId: profile.id,
    interceptEnabled: true,
    analysisItems: [
      { text: "剧透：主角最后死了", time: 10, source: "ai", probability: 0.95 },
      { text: "哈哈哈哈", time: 12, source: "ai", probability: 0.05 },
    ],
  });
}

test("hide mode hides outer high-like danmaku node without emptying text or leaving 👍 visible", () => {
  resetState("hide");
  const { dm, icon, textEl } = createHighLikeDanmaku("剧透：主角最后死了");
  wrap.appendChild(dm);

  applyAllMasked();

  assert.equal(dm.getAttribute("data-lf-dm-hidden"), "1");
  assert.equal(icon.textContent, "👍");
  assert.equal(textEl.textContent, "剧透：主角最后死了");
  const styleEl = document.getElementById("lf-dm-hidden-style");
  assert.ok(styleEl);
  assert.match(styleEl.textContent, /data-lf-dm-hidden="1"/);
  assert.match(styleEl.textContent, /visibility:\s*hidden\s*!important/);
});

test("recycled danmaku node removes data-lf-dm-hidden when reused for non-blocked text", () => {
  resetState("hide");
  const { dm, textEl } = createHighLikeDanmaku("剧透：主角最后死了");
  wrap.appendChild(dm);

  applyAllMasked();
  assert.equal(dm.getAttribute("data-lf-dm-hidden"), "1");

  textEl.textContent = "哈哈哈哈";
  applyAllMasked();
  assert.equal(dm.getAttribute("data-lf-dm-hidden"), null);
});

test("switching between hide mode and replace mode preserves original text and toggles state cleanly", () => {
  resetState("hide");
  const { dm, textEl } = createHighLikeDanmaku("剧透：主角最后死了");
  wrap.appendChild(dm);

  applyAllMasked();
  assert.equal(dm.getAttribute("data-lf-dm-hidden"), "1");
  assert.equal(textEl.textContent, "剧透：主角最后死了");

  // Switch to replace mode
  const replaceProfile = { ...store.getDefaultProfile(), replaceMode: "replace", replaceText: "<已屏蔽>" };
  store.patch({ profiles: [replaceProfile] });
  applyAllMasked();
  assert.equal(dm.getAttribute("data-lf-dm-hidden"), null);
  assert.equal(textEl.textContent, "<已屏蔽>");

  // Switch back to hide mode
  const hideProfile = { ...store.getDefaultProfile(), replaceMode: "hide", replaceText: "" };
  store.patch({ profiles: [hideProfile] });
  applyAllMasked();
  assert.equal(dm.getAttribute("data-lf-dm-hidden"), "1");
  assert.equal(textEl.textContent, "剧透：主角最后死了");
});

test("restoreAllMasked and interceptEnabled=false unhide hidden nodes and restore replaced text", () => {
  resetState("hide");
  const { dm, textEl } = createHighLikeDanmaku("剧透：主角最后死了");
  wrap.appendChild(dm);

  applyAllMasked();
  assert.equal(dm.getAttribute("data-lf-dm-hidden"), "1");

  store.patch({ interceptEnabled: false });
  applyAllMasked();
  assert.equal(dm.getAttribute("data-lf-dm-hidden"), null);

  // Re-enable in replace mode then call restoreAllMasked
  const replaceProfile = { ...store.getDefaultProfile(), replaceMode: "replace", replaceText: "<已屏蔽>" };
  store.patch({ profiles: [replaceProfile], interceptEnabled: true });
  applyAllMasked();
  assert.equal(textEl.textContent, "<已屏蔽>");

  restoreAllMasked();
  assert.equal(textEl.textContent, "剧透：主角最后死了");
  assert.equal(dm.getAttribute("data-lf-dm-hidden"), null);
});

test("passing inner .bili-danmaku-x-high-text to processDanmakuNode hides outer .bili-danmaku-x-dm", () => {
  resetState("hide");
  const { dm, textEl } = createHighLikeDanmaku("剧透：主角最后死了");
  wrap.appendChild(dm);

  processDanmakuNode(textEl);

  assert.equal(dm.getAttribute("data-lf-dm-hidden"), "1");
  assert.equal(textEl.getAttribute("data-lf-dm-hidden"), null);
  assert.equal(textEl.textContent, "剧透：主角最后死了");
});
