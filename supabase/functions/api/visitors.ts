import { uuid } from "../_shared/contracts.ts";
import type { Config } from "./config.ts";
import { forbidden } from "./errors.ts";

const maxAge = 30 * 24 * 60 * 60;
const encoder = new TextEncoder();

export function createVisitors(config: Config, now = Date.now) {
  const secure = config.publicWebOrigin.startsWith("https:");
  const cookieName = secure ? "__Host-honey_visitor" : "honey_visitor";
  const secret = new Uint8Array(config.visitorSecret);
  const key = crypto.subtle.importKey(
    "raw",
    secret,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );

  function hex(bytes: ArrayBuffer): string {
    return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
  }

  async function sign(value: string): Promise<string> {
    return hex(await crypto.subtle.sign("HMAC", await key, encoder.encode(value)));
  }

  async function read(request: Request): Promise<string | null> {
    const raw = request.headers.get("cookie")?.split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
    if (!raw) return null;
    const [id, until, signature, extra] = raw.split(".");
    if (
      extra !== undefined || !uuid.safeParse(id).success ||
      !/^\d{1,12}$/.test(until ?? "") || !/^[0-9a-f]{64}$/.test(signature ?? "") ||
      Number(until) <= Math.floor(now() / 1000)
    ) return null;
    const bytes = Uint8Array.from(signature.match(/../g)!, (octet) => Number.parseInt(octet, 16));
    const verified = await crypto.subtle.verify(
      "HMAC",
      await key,
      bytes,
      encoder.encode(`visitor:v1:${id}.${until}`),
    );
    return verified ? id : null;
  }

  return {
    async getOrCreate(request: Request): Promise<{ id: string; cookie?: string }> {
      const existing = await read(request);
      if (existing) return { id: existing };
      const id = crypto.randomUUID();
      const unsigned = `${id}.${Math.floor(now() / 1000) + maxAge}`;
      const signature = await sign(`visitor:v1:${unsigned}`);
      const keyword = secure ? "; Secure" : "";
      return {
        id,
        cookie:
          `${cookieName}=${unsigned}.${signature}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${keyword}`,
      };
    },
    async require(request: Request): Promise<string> {
      const id = await read(request);
      if (!id) throw forbidden();
      return id;
    },
    digest(scope: string, value: string): Promise<string> {
      return sign(`limit:v1:${scope}:${value}`);
    },
  };
}
