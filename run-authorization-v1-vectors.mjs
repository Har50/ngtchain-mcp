import fs from "node:fs";
import path from "node:path";
import { report as validateFixtureSchema } from "./validate-fixture-schema.cjs";

const root = path.dirname(new URL(import.meta.url).pathname);
const fixturePath = path.join(root, "authorization-v1-vectors.sample.json");

if (validateFixtureSchema() !== 0) process.exit(1);

const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8"));

function evaluate(vector) {
  const consumed = new Set(vector.prior_state.consumed_auth_ids);
  const auth = vector.authorization;
  const already = consumed.has(auth.auth_id);
  const signature = typeof auth.signature === "string" ? auth.signature : "";
  const blank = signature.trim() === "";
  const invalidPrefix = signature.startsWith("sig_expired_or_invalid");

  let decision = "ALLOW";
  let denyCode = null;
  let consumedAfter = already;

  // deny-expired-or-bad-signature is past expires and also uses the invalid prefix.
  // Expiry wins so that vector's expected AUTH_EXPIRED is what the stub returns.
  if (blank) {
    decision = "DENY";
    denyCode = "INVALID_SIGNATURE";
  } else if (vector.prior_state.now_unix_sec >= auth.expires_at_unix_sec) {
    decision = "DENY";
    denyCode = "AUTH_EXPIRED";
  } else if (invalidPrefix) {
    decision = "DENY";
    denyCode = "INVALID_SIGNATURE";
  } else if (auth.intent_hash !== vector.execution_intent.canonical_hash) {
    decision = "DENY";
    denyCode = "INTENT_HASH_MISMATCH";
  } else if (already) {
    decision = "DENY";
    denyCode = "AUTH_ID_REPLAYED";
    consumedAfter = true;
  } else {
    decision = "ALLOW";
    denyCode = null;
    consumedAfter = true;
  }

  return {
    decision,
    deny_code: denyCode,
    auth_id_consumed_after: consumedAfter,
  };
}

let passed = 0;
let failed = 0;
for (const vector of fixture.vectors) {
  const actual = evaluate(vector);
  const expected = vector.expected;
  const ok =
    actual.decision === expected.decision &&
    actual.deny_code === expected.deny_code &&
    actual.auth_id_consumed_after === expected.auth_id_consumed_after;
  if (ok) {
    passed += 1;
    console.log("PASS " + vector.id);
  } else {
    failed += 1;
    console.error(
      "FAIL " +
        vector.id +
        " expected " +
        JSON.stringify(expected) +
        " actual " +
        JSON.stringify(actual),
    );
  }
}

console.log("authorization-v1 vectors: " + passed + " passed, " + failed + " failed");
if (failed > 0) process.exit(1);
