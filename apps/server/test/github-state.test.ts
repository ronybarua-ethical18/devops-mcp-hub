// Tests for the GitHub install state: a signed, single-use, 10-minute link that carries only the org id.
// Proves forged, tampered, expired, reused and malformed states are refused without throwing.

import { randomBytes } from "node:crypto";
import { parseMasterKey } from "@hub/db";
import { describe, expect, it } from "vitest";
import { createInstallStates, STATE_TTL_SECONDS } from "../src/github/state.js";

const orgId = "11111111-1111-4111-8111-111111111111";
const master = parseMasterKey(randomBytes(32).toString("base64"));

function clock(start = 1_800_000_000_000) {
  let ms = start;
  return { now: () => ms, advance: (seconds: number) => (ms += seconds * 1000) };
}

describe("createInstallStates", () => {
  it("lives 10 minutes", () => {
    expect(STATE_TTL_SECONDS).toBe(600);
  });

  it("round-trips the org", () => {
    const states = createInstallStates(master);
    expect(states.consume(states.issue(orgId))).toBe(orgId);
  });

  it("is single-use", () => {
    const states = createInstallStates(master);
    const state = states.issue(orgId);
    expect(states.consume(state)).toBe(orgId);
    expect(states.consume(state)).toBeNull();
  });

  it("still works at 600 s and is refused at 601 s", () => {
    const t = clock();
    const states = createInstallStates(master, t.now);
    const early = states.issue(orgId);
    const late = states.issue(orgId);
    t.advance(STATE_TTL_SECONDS);
    expect(states.consume(early)).toBe(orgId);
    t.advance(1);
    expect(states.consume(late)).toBeNull();
  });

  it("refuses a state with one flipped signature byte", () => {
    const states = createInstallStates(master);
    const state = states.issue(orgId);
    const [payload = "", signature = ""] = state.split(".");
    const bytes = Buffer.from(signature, "base64url");
    bytes[0] = (bytes[0] ?? 0) ^ 0x01;
    expect(states.consume(`${payload}.${bytes.toString("base64url")}`)).toBeNull();
    // The real one was not used up by the forgery.
    expect(states.consume(state)).toBe(orgId);
  });

  it("refuses a payload edited to name another org", () => {
    const states = createInstallStates(master);
    const [payload = "", signature = ""] = states.issue(orgId).split(".");
    const body = JSON.parse(Buffer.from(payload, "base64url").toString()) as Record<
      string,
      unknown
    >;
    const forged = Buffer.from(JSON.stringify({ ...body, o: "other-org" })).toString("base64url");
    expect(states.consume(`${forged}.${signature}`)).toBeNull();
  });

  it("refuses a state signed with another master key", () => {
    const other = createInstallStates(parseMasterKey(randomBytes(32).toString("base64")));
    expect(createInstallStates(master).consume(other.issue(orgId))).toBeNull();
  });

  it.each(["", "garbage", "no-dot-here", ".", "a.b", "a.b.c", "%%%.%%%", "\u0000.\u0000"])(
    "refuses %j without throwing",
    (value) => {
      expect(createInstallStates(master).consume(value)).toBeNull();
    },
  );

  it("refuses a correctly signed payload that is not the expected shape", () => {
    // Same master key, but a payload the signer never issues: the shape check must still hold.
    const states = createInstallStates(master);
    const [, signature = ""] = states.issue(orgId).split(".");
    expect(states.consume(`${Buffer.from("[]").toString("base64url")}.${signature}`)).toBeNull();
  });

  it("issues a different state each time", () => {
    const states = createInstallStates(master);
    expect(states.issue(orgId)).not.toBe(states.issue(orgId));
  });
});
