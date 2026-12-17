import type { ErrorPayload, ExtensionRequest, MainWorldOperation } from "./messages";

export type RawEpisodeInfo = {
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
};

export type RawPlaybackTime = {
  currentTime?: number;
  duration?: number;
};

async function invokeMainWorld<T>(
  operation: MainWorldOperation,
  args: unknown[] = [],
): Promise<T> {
  const message: ExtensionRequest = {
    type: "lf-main-world",
    operation,
    args,
  };
  const payload = (await chrome.runtime.sendMessage(message)) as
    | { ok: true; result: T }
    | ErrorPayload;
  if (!payload.ok) {
    const error = new Error(payload.errorMessage);
    error.name = payload.errorName || "Error";
    throw error;
  }
  return payload.result;
}

export async function bridgeReadEpisodeInfo(): Promise<RawEpisodeInfo | null> {
  return invokeMainWorld<RawEpisodeInfo | null>("read-episode-info");
}

export async function bridgeControlPlayback(action: "pause" | "play"): Promise<void> {
  await invokeMainWorld("control-playback", [action]);
}

export async function bridgeSeekTo(seconds: number): Promise<void> {
  await invokeMainWorld("seek", [seconds]);
}

export async function bridgeReadPlaybackTime(): Promise<RawPlaybackTime | null> {
  return invokeMainWorld<RawPlaybackTime | null>("read-playback-time");
}
