export interface Config {
  supabaseUrl: string;
  publishableKey: string;
  serviceKey: string;
  publicWebOrigin: string;
  publicStorageOrigin: string;
  visitorSecret: Uint8Array;
  /** Shared with the first-party proxy. Without it, per-client limits are disabled. */
  proxySecret?: Uint8Array;
  /** OpenAI-compatible chat endpoint for the passport assistant. Absent means the assistant is off. */
  assistant?: { apiKey: string; baseUrl: string; model: string };
}

type Env = (name: string) => string | undefined;

function key(env: Env, legacy: string, modern: string): string {
  const direct = env(legacy);
  if (direct) return direct;
  const named: Record<string, string> = JSON.parse(env(modern) ?? "{}");
  if (!named.default) throw new Error(`Missing ${legacy} or the default ${modern} key.`);
  return named.default;
}

function publicOrigin(value: string): string {
  const url = new URL(value);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
    url.pathname !== "/" || url.search || url.hash || url.username || url.password
  ) {
    throw new Error("Public origins must use HTTPS or local loopback HTTP and have no path.");
  }
  return url.origin;
}

export function readConfig(env: Env): Config {
  const supabaseUrl = env("SUPABASE_URL");
  const web = env("HONEY_WEB_ORIGIN");
  const secret = env("HONEY_VISITOR_SECRET");
  if (!supabaseUrl || !web || !secret || !/^[0-9a-f]{64}$/i.test(secret)) {
    throw new Error(
      "Configure SUPABASE_URL, HONEY_WEB_ORIGIN and a 32-byte hex HONEY_VISITOR_SECRET.",
    );
  }
  const proxy = env("HONEY_PROXY_SECRET");
  if (proxy && !/^[0-9a-f]{64}$/i.test(proxy)) {
    throw new Error("HONEY_PROXY_SECRET must be 32 bytes encoded as 64 hex characters.");
  }
  if (!proxy) {
    console.error(JSON.stringify({ event: "proxy_secret_missing", status: 0, operation: "config" }));
  }
  const assistantKey = env("HONEY_AI_API_KEY");
  return {
    assistant: assistantKey ? {
      apiKey: assistantKey,
      baseUrl: (env("HONEY_AI_BASE_URL") ?? "https://generativelanguage.googleapis.com/v1beta/openai").replace(/\/+$/, ""),
      model: env("HONEY_AI_MODEL") ?? "gemini-2.0-flash",
    } : undefined,
    proxySecret: proxy ? hexBytes(proxy) : undefined,
    supabaseUrl: new URL(supabaseUrl).origin,
    publishableKey: key(env, "SUPABASE_ANON_KEY", "SUPABASE_PUBLISHABLE_KEYS"),
    serviceKey: key(env, "SUPABASE_SERVICE_ROLE_KEY", "SUPABASE_SECRET_KEYS"),
    publicWebOrigin: publicOrigin(web),
    publicStorageOrigin: publicOrigin(env("HONEY_STORAGE_ORIGIN") ?? supabaseUrl),
    visitorSecret: hexBytes(secret),
  };
}

function hexBytes(value: string): Uint8Array {
  return Uint8Array.from(value.match(/../g)!, (octet) => Number.parseInt(octet, 16));
}
