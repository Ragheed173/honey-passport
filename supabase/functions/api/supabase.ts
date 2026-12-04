import { evidenceMaxBytes, evidenceTtlSeconds, uuid } from "../_shared/contracts.ts";
import type { EvidenceMime } from "../_shared/contracts.ts";
import { readBytes } from "./bytes.ts";
import type { Config } from "./config.ts";
import {
  ApiError,
  conflict,
  databaseError,
  forbidden,
  unauthenticated,
  unavailable,
} from "./errors.ts";

const bucket = "honey-evidence";

function apiHeaders(apiKey: string, jwt?: string): Headers {
  const headers = new Headers({ apikey: apiKey });
  const token = jwt ?? (apiKey.startsWith("eyJ") ? apiKey : undefined);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return headers;
}

type Rest = (path: string, init?: RequestInit) => Promise<Response>;

function createRest(origin: string, headers: Headers, doFetch: typeof fetch): Rest {
  return async (path, init = {}) => {
    const requestHeaders = new Headers(headers);
    new Headers(init.headers).forEach((value, name) => requestHeaders.set(name, value));
    try {
      return await doFetch(origin + path, {
        ...init,
        headers: requestHeaders,
        signal: AbortSignal.timeout(15_000),
        redirect: "error",
      });
    } catch {
      throw unavailable();
    }
  };
}

function jsonPost(payload: object): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  };
}

async function json<T>(response: Response): Promise<T> {
  try {
    return await response.json() as T;
  } catch {
    throw unavailable();
  }
}

export interface Session {
  rpc<T>(name: string, payload?: object): Promise<T>;
  upload(path: string, type: EvidenceMime, bytes: Uint8Array<ArrayBuffer>, bucketName?: "honey-evidence" | "honey-portraits"): Promise<void>;
}

function createSession(rest: Rest): Session {
  const objectKey = (path: string) => path.split("/").map(encodeURIComponent).join("/");
  return {
    async rpc<T>(name: string, payload = {}) {
      const response = await rest(`/rest/v1/rpc/${name}`, jsonPost(payload));
      if (!response.ok) throw databaseError(await json(response));
      return await json<T>(response);
    },
    async upload(path, type, bytes, bucketName = bucket) {
      const endpoint = `/storage/v1/object/${bucketName}/${objectKey(path)}`;
      const response = await rest(endpoint, {
        method: "POST",
        headers: { "Content-Type": type, "x-upsert": "false", "Cache-Control": "no-store" },
        body: bytes,
      });
      if (response.ok) {
        await response.body?.cancel();
        return;
      }
      const problem = await json<{ statusCode?: string | number; error?: string }>(response);
      const status = Number(problem.statusCode ?? response.status);
      if (
        status === 409 || problem.error === "Duplicate" || problem.error === "ResourceAlreadyExists"
      ) {
        const original = await rest(endpoint);
        if (!original.ok) throw unavailable();
        const existing = await readBytes(original, evidenceMaxBytes);
        if (
          existing.byteLength !== bytes.byteLength ||
          !existing.every((octet, index) => octet === bytes[index])
        ) throw conflict();
        return;
      }
      if (status === 401 || status === 403) throw forbidden();
      if (status === 413) {
        throw new ApiError(413, "body_too_large", "The file exceeds the upload limit.");
      }
      if (status === 415) {
        throw new ApiError(415, "unsupported_evidence", "The file type is unsupported.");
      }
      throw unavailable();
    },
  };
}

export interface LimitCheck {
  scope: string;
  key_hash: string;
  max_hits: number;
  seconds: number;
}

export function createSupabase(config: Config, doFetch = fetch) {
  const serviceRest = createRest(config.supabaseUrl, apiHeaders(config.serviceKey), doFetch);
  const { rpc } = createSession(serviceRest);
  return {
    publicRpc: rpc,
    async staff(request: Request): Promise<Session> {
      const token = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/i.exec(
        request.headers.get("authorization") ?? "",
      )?.[1];
      if (!token || token.length > 8192) throw unauthenticated();
      const rest = createRest(
        config.supabaseUrl,
        apiHeaders(config.publishableKey, token),
        doFetch,
      );
      const response = await rest("/auth/v1/user");
      if (response.status === 401 || response.status === 403 || response.status === 400) {
        throw unauthenticated();
      }
      if (!response.ok) throw unavailable();
      const user = await json<{ id: string; role: string; is_anonymous?: boolean }>(response);
      if (!uuid.safeParse(user.id).success || user.role !== "authenticated" || user.is_anonymous) {
        throw unauthenticated();
      }
      return createSession(rest);
    },
    checkLimits(checks: LimitCheck[]): Promise<number> {
      return rpc("honey_check_api_limits", { p_checks: checks });
    },
    async signEvidence(paths: string[], bucketName: "honey-evidence" | "honey-portraits" = bucket,
      ttl = evidenceTtlSeconds): Promise<Map<string, string>> {
      const results = new Map<string, string>();
      const distinct = [...new Set(paths)];
      for (let offset = 0; offset < distinct.length; offset += 100) {
        const group = distinct.slice(offset, offset + 100);
        const response = await serviceRest(
          `/storage/v1/object/sign/${bucketName}`,
          jsonPost({ paths: group, expiresIn: ttl }),
        );
        if (!response.ok) throw unavailable();
        const signed = await json<Array<{ path: string; signedURL: string | null }>>(response);
        for (const entry of signed) {
          if (!entry.signedURL || !group.includes(entry.path)) continue;
          const url = new URL(entry.signedURL, config.publicStorageOrigin);
          if (url.pathname.startsWith("/object/sign/")) url.pathname = "/storage/v1" + url.pathname;
          if (
            url.origin !== config.publicStorageOrigin ||
            !url.pathname.startsWith(`/storage/v1/object/sign/${bucketName}/`) ||
            !url.searchParams.has("token")
          ) {
            throw unavailable();
          }
          results.set(entry.path, url.href);
        }
      }
      return results;
    },
  };
}

export type Supabase = ReturnType<typeof createSupabase>;
