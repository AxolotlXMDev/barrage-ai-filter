import { formatDuration } from "./chart";
import type { ResolvedProfile } from "./types";

export type PromptVideoContext = {
  title?: string;
  upName?: string;
  desc?: string;
  tags?: string[];
  part?: string;
  duration?: number;
};

export type PromptVariableMeta = {
  key: string;
  token: string;
  label: string;
};

export const PROMPT_VARIABLES: PromptVariableMeta[] = [
  { key: "video_name", token: "${video_name}", label: "视频标题" },
  { key: "up_name", token: "${up_name}", label: "UP主" },
  { key: "video_desc", token: "${video_desc}", label: "视频简介" },
  { key: "video_tags", token: "${video_tags}", label: "标签/分区" },
  { key: "video_part", token: "${video_part}", label: "分P/剧集" },
  { key: "video_duration", token: "${video_duration}", label: "视频时长" },
];

const MAX_DESC_LENGTH = 300;

function cleanVideoTitle(title: string | undefined): string {
  if (typeof title !== "string") return "";
  return title
    .trim()
    .replace(/(?:_哔哩哔哩_bilibili|_番剧_bilibili|-哔哩哔哩)\s*$/i, "")
    .trim();
}

function cleanVideoDesc(desc: string | undefined): string {
  if (typeof desc !== "string") return "";
  const trimmed = desc.trim();
  if (!trimmed) return "";
  if (trimmed.length <= MAX_DESC_LENGTH) return trimmed;
  return `${trimmed.slice(0, MAX_DESC_LENGTH)}…`;
}

function formatTags(tags: string[] | undefined): string {
  if (!Array.isArray(tags) || !tags.length) return "";
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out.join("、");
}

function resolveVariableMap(ctx?: PromptVideoContext): Record<string, string> {
  const videoName = cleanVideoTitle(ctx?.title);
  const upName = typeof ctx?.upName === "string" ? ctx.upName.trim() : "";
  const videoDesc = cleanVideoDesc(ctx?.desc);
  const videoTags = formatTags(ctx?.tags);
  const videoPart = typeof ctx?.part === "string" ? ctx.part.trim() : "";
  const videoDuration =
    typeof ctx?.duration === "number" && Number.isFinite(ctx.duration) && ctx.duration > 0
      ? formatDuration(ctx.duration)
      : "";

  return {
    video_name: videoName,
    vedio_name: videoName,
    up_name: upName,
    video_desc: videoDesc,
    video_tags: videoTags,
    video_part: videoPart,
    video_duration: videoDuration,
  };
}

export function getPromptVariablePreview(
  key: string,
  ctx?: PromptVideoContext,
): string {
  const map = resolveVariableMap(ctx);
  return map[key.toLowerCase()] ?? "";
}

export function renderPromptTemplate(
  template: string,
  ctx?: PromptVideoContext,
): string {
  if (!template) return "";
  const map = resolveVariableMap(ctx);
  return template.replace(/\$\{\s*([a-zA-Z0-9_]+)\s*\}/g, (match, name: string) => {
    const normalized = name.toLowerCase();
    return Object.prototype.hasOwnProperty.call(map, normalized) ? map[normalized] : match;
  });
}

export function applyPromptVariables(
  profile: ResolvedProfile,
  ctx?: PromptVideoContext,
): ResolvedProfile {
  return {
    ...profile,
    systemPrompt: renderPromptTemplate(profile.systemPrompt, ctx),
    question: renderPromptTemplate(profile.question, ctx),
  };
}
