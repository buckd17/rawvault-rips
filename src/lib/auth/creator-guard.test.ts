import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { shouldBlockCreatorPasswordSignIn, shouldRefuseCreatorLink } from "./creator-guard-match.ts";

const CREATOR = "owner@example.com";

describe("creator takeover guard", () => {
  it("blocks an unverified password sign-in for the creator address", () => {
    assert.equal(shouldBlockCreatorPasswordSignIn(CREATOR, false, true, CREATOR), true);
    assert.equal(shouldBlockCreatorPasswordSignIn(CREATOR, true, true, CREATOR), false);
  });

  it("leaves other addresses and password-less accounts alone", () => {
    assert.equal(shouldBlockCreatorPasswordSignIn("fan@example.com", false, true, CREATOR), false);
    assert.equal(shouldBlockCreatorPasswordSignIn(CREATOR, false, false, CREATOR), false);
    assert.equal(shouldBlockCreatorPasswordSignIn(CREATOR, false, true, ""), false);
  });

  it("refuses to link a social account onto the unverified password row", () => {
    assert.equal(shouldRefuseCreatorLink("grok-google", CREATOR, false, true, CREATOR), true);
    assert.equal(shouldRefuseCreatorLink("grok-x", CREATOR, false, true, CREATOR), true);
    assert.equal(shouldRefuseCreatorLink("credential", CREATOR, false, true, CREATOR), false);
    assert.equal(shouldRefuseCreatorLink("grok-google", CREATOR, true, true, CREATOR), false);
  });
});
