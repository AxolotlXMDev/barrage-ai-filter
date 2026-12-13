import type { VideoAnalysisRecord, VideoCacheSummary } from "../core/types";

export type MainWorldOperation =
  | "control-playback"
  | "seek"
  | "read-episode-info"
  | "read-playback-time";

export type ExtensionRequest =
  | {
      type: "lf-http-request";
      requestId: string;
      url: string;
      init: SerializableRequestInit;
    }
  | {
      type: "lf-http-abort";
      requestId: string;
    }
  | {
      type: "lf-main-world";
      operation: MainWorldOperation;
      args: unknown[];
    }
  | {
      type: "video-cache-get";
      cid: number;
    }
  | {
      type: "video-cache-put";
      record: VideoAnalysisRecord;
    }
  | {
      type: "video-cache-bulk-put";
      records: VideoAnalysisRecord[];
    }
  | {
      type: "video-cache-delete";
      cid: number;
    }
  | {
      type: "video-cache-list";
    }
  | {
      type: "video-cache-export-all";
    }
  | {
      type: "video-cache-clear";
    };

export type SerializableRequestInit = {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  credentials?: RequestCredentials;
  cache?: RequestCache;
  redirect?: RequestRedirect;
  referrerPolicy?: ReferrerPolicy;
};

export type HttpResponsePayload = {
  ok: true;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
};

export type ErrorPayload = {
  ok: false;
  errorName: string;
  errorMessage: string;
};

export type VideoCacheGetPayload = {
  ok: true;
  record: VideoAnalysisRecord | null;
};

export type VideoCacheListPayload = {
  ok: true;
  summaries: VideoCacheSummary[];
};

export type VideoCacheExportAllPayload = {
  ok: true;
  records: VideoAnalysisRecord[];
};

export type VideoCacheClearPayload = {
  ok: true;
  count: number;
};

export type { VideoAnalysisRecord, VideoCacheSummary };
