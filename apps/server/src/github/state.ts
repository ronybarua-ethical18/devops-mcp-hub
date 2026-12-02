// Signs and checks the `state` value of the GitHub install link: it carries the org id, lives 10 minutes and works once.
// The signing key is derived from HUB_MASTER_KEY; used nonces are remembered in memory (one process) until they expire.

import { createHmac, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import type { MasterKey } from "@hub/db";

export const STATE_TTL_SECONDS = 600;
const HKDF_INFO = "hub/github-install-state/v1";
const NONCE_BYTES = 16;

export interface InstallStates {
  issue(orgId: string): string;
  /** The org, or null for a bad, expired or already used state (it is then used up). */
  consume(state: string): string | null;
}

interface Payload {
  o: string;
  n: string;
  e: number;
}

function isPayload(value: unknown): value is Payload {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const { o, n, e } = value as Record<string, unknown>;
  return typeof o === "string" && o !== "" && typeof n === "string" && Number.isInteger(e);
}

export function createInstallStates(
  master: MasterKey,
  now: () => number = Date.now,
): InstallStates {
  const key = Buffer.from(hkdfSync("sha256", master.key, Buffer.alloc(0), HKDF_INFO, 32));
  const sign = (payload: string) => createHmac("sha256", key).update(payload).digest();
  /** Used nonce → its expiry in seconds. */
  const used = new Map<string, number>();
  const nowSeconds = () => Math.floor(now() / 1000);

  function prune(at: number): void {
    for (const [nonce, expires] of used) if (expires < at) used.delete(nonce);
  }

  return {
    issue(orgId) {
      const payload: Payload = {
        o: orgId,
        n: randomBytes(NONCE_BYTES).toString("base64url"),
        e: nowSeconds() + STATE_TTL_SECONDS,
      };
      const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
      return `${encoded}.${sign(encoded).toString("base64url")}`;
    },

    consume(state) {
      const at = nowSeconds();
      prune(at);
      const parts = state.split(".");
      if (parts.length !== 2) return null;
      const [encoded = "", signature = ""] = parts;
      const expected = sign(encoded);
      const given = Buffer.from(signature, "base64url");
      if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

      let payload: unknown;
      try {
        payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
      } catch {
        return null;
      }
      if (!isPayload(payload) || payload.e < at || used.has(payload.n)) return null;
      used.set(payload.n, payload.e);
      return payload.o;
    },
  };
}
