import type {
  ErrorPayload,
  ExtensionRequest,
  HttpResponsePayload,
  SerializableRequestInit,
} from "./messages";

export type HttpResponse = {
  status: number;
  statusText: string;
  ok: boolean;
  headers: Record<string, string>;
  text(): Promise<string>;
};

export type HttpRequester = (url: string, init?: RequestInit) => Promise<HttpResponse>;

let customRequester: HttpRequester | null = null;

/** 供测试或独立脚本注入自定义 HTTP 实现；传 null 恢复默认扩展后台转发。 */
export function setHttpRequester(requester: HttpRequester | null): void {
  customRequester = requester;
}

function makeRequestId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function toSerializableInit(init: RequestInit): SerializableRequestInit {
  const headers = Object.fromEntries(new Headers(init.headers).entries());
  const body = typeof init.body === "string" ? init.body : undefined;
  return {
    method: init.method,
    headers,
    body,
    credentials: init.credentials,
    cache: init.cache,
    redirect: init.redirect,
    referrerPolicy: init.referrerPolicy,
  };
}

function makeRemoteError(payload: ErrorPayload): Error {
  const error = new Error(payload.errorMessage);
  error.name = payload.errorName || "Error";
  return error;
}

async function sendMessage<T>(message: ExtensionRequest): Promise<T> {
  return chrome.runtime.sendMessage(message) as Promise<T>;
}

export async function extensionHttpRequest(
  url: string,
  init: RequestInit = {},
): Promise<HttpResponse> {
  if (customRequester) {
    return customRequester(url, init);
  }
  const requestId = makeRequestId();
  const signal = init.signal;
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

  const abortRemote = () => {
    void sendMessage({ type: "lf-http-abort", requestId }).catch(() => undefined);
  };
  signal?.addEventListener("abort", abortRemote, { once: true });

  try {
    const payload = await sendMessage<HttpResponsePayload | ErrorPayload>({
      type: "lf-http-request",
      requestId,
      url,
      init: toSerializableInit(init),
    });
    if (!payload.ok) throw makeRemoteError(payload);
    return {
      status: payload.status,
      statusText: payload.statusText,
      ok: payload.status >= 200 && payload.status < 300,
      headers: payload.headers,
      async text() {
        return payload.body;
      },
    };
  } finally {
    signal?.removeEventListener("abort", abortRemote);
  }
}
