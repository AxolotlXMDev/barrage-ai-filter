// B站弹幕数据获取与视频元信息服务。
// 数据源为 https://api.bilibili.com/x/v2/dm/web/seg.so?type=1&oid=<cid>&pid=<aid>&segment_index=N
// 接口返回 protobuf (DmSegMobileReply)，由内容脚本同源获取并解析。

import { parseSegments } from "./proto";

export type DmItem = {
  text: string;
  progress: number;
  mode: number;
};

/** 组装弹幕段 URL(番剧 pid=aid,类型 type=1 为普通弹幕池) */
export function segUrl(cid: number, aid: number, segmentIndex: number): string {
  return `https://api.bilibili.com/x/v2/dm/web/seg.so?type=1&oid=${cid}&pid=${aid}&segment_index=${segmentIndex}`;
}

/**
 * 拉取并解析一段弹幕(页面内自取)。
 * 使用内容脚本原生 fetch，同源请求会携带 B 站 cookie。
 */
export async function fetchSegment(
  cid: number,
  aid: number,
  segmentIndex: number,
  opts: { signal?: AbortSignal } = {},
): Promise<{ elems: DmItem[]; raw: Uint8Array }> {
  const url = segUrl(cid, aid, segmentIndex);
  // cache: "no-store" 强制从源取最新,避免命中浏览器缓存返回 HTTP 304
  // (resp.ok 对 304 为 false,会被当成失败而提前中断整段拉取)。
  const params: RequestInit = { credentials: "include", signal: opts.signal, cache: "no-store" };
  const resp = await fetch(url, params);
  if (!resp.ok) {
    // 304 = 缓存命中且未变化,内容仍可由浏览器返回,不视为失败
    if (resp.status !== 304) {
      throw new Error(`弹幕段 ${segmentIndex} 请求失败: ${resp.status}`);
    }
  }
  const buf = new Uint8Array(await resp.arrayBuffer());
  const parsed = parseSegments(buf);
  const elems = parsed.elems.map((e) => ({
    text: e.content,
    progress: e.progress,
    mode: 1,
  }));
  return { elems, raw: buf };
}

export type ViewMetadata = {
  danmakuCount?: string;
  title?: string;
  upName?: string;
  desc?: string;
  tname?: string;
};

/**
 * 通过 x/web-interface/view 接口取当前视频的补充元信息（弹幕数、标题、UP主、简介、分区）。
 */
export async function fetchViewMetadata(aid: number): Promise<ViewMetadata | null> {
  if (!aid) return null;
  try {
    const resp = await fetch(`https://api.bilibili.com/x/web-interface/view?aid=${aid}`, {
      credentials: "include",
      cache: "no-store",
    });
    if (!resp.ok) return null;
    const j: any = await resp.json();
    const d = j?.data;
    if (!d || typeof d !== "object") return null;
    const n = d?.stat?.danmaku;
    return {
      danmakuCount: typeof n === "number" ? formatCount(n) : undefined,
      title: typeof d.title === "string" ? d.title : undefined,
      upName: typeof d?.owner?.name === "string" ? d.owner.name : undefined,
      desc: typeof d.desc === "string" ? d.desc : undefined,
      tname: typeof d.tname === "string" ? d.tname : undefined,
    };
  } catch {
    return null;
  }
}

/** 数字格式化为带千分位/万的中文展示 */
export function formatCount(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1)}万`;
  return n.toLocaleString("en-US");
}
