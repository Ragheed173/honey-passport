import type { Config } from "./config.ts";

const encoder = new TextEncoder();
const octet = "(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)";
const ipv4 = new RegExp(`^${octet}(?:\\.${octet}){3}$`);

/**
 * Reduces an address to the unit a client can cheaply rotate through: the whole
 * IPv4 address, or the /64 prefix of an IPv6 address.
 */
export function normalizeAddress(value: string): string | null {
  if (ipv4.test(value)) return value;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(value);
  if (mapped) return ipv4.test(mapped[1]) ? mapped[1] : null;
  if (!value.includes(":") || !/^[0-9a-f:]{2,39}$/i.test(value)) return null;
  const [head, tail, extra] = value.split("::");
  if (extra !== undefined) return null;
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  if (tail === undefined ? left.length !== 8 : left.length + right.length > 7) return null;
  const groups = tail === undefined
    ? left
    : [...left, ...Array(8 - left.length - right.length).fill("0"), ...right];
  if (!groups.every((group) => /^[0-9a-f]{1,4}$/i.test(group))) return null;
  return groups.slice(0, 4).map((group) => Number.parseInt(group, 16).toString(16)).join(":") +
    "::/64";
}

/**
 * Identifies the network client of a request, but only when the first-party proxy
 * vouches for it. The proxy signs the address it observed with a secret shared
 * with this function, so a caller that reaches the gateway directly cannot name
 * another client's address, or escape the shared `direct` bucket.
 */
export function createClients(config: Config) {
  const verifier = config.proxySecret
    ? crypto.subtle.importKey("raw", new Uint8Array(config.proxySecret), { name: "HMAC", hash: "SHA-256" }, false, [
      "verify",
    ])
    : undefined;
  return {
    enabled: verifier !== undefined,
    /** Returns a stable client label, `direct` for unverified callers, or null when disabled. */
    async key(request: Request): Promise<string | null> {
      if (!verifier) return null;
      const claimed = request.headers.get("x-honey-client-ip") ?? "";
      const signature = request.headers.get("x-honey-client-sig") ?? "";
      const address = normalizeAddress(claimed);
      if (!address || !/^[0-9a-f]{64}$/.test(signature)) return "direct";
      const bytes = Uint8Array.from(
        signature.match(/../g)!,
        (pair) => Number.parseInt(pair, 16),
      );
      const verified = await crypto.subtle.verify(
        "HMAC",
        await verifier,
        bytes,
        encoder.encode(`client-ip:v1:${claimed}`),
      );
      return verified ? address : "direct";
    },
  };
}
