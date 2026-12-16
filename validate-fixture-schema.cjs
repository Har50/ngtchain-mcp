"use strict";

const fs = require("node:fs");
const path = require("node:path");

const root = __dirname;
const schema = JSON.parse(
  fs.readFileSync(path.join(root, "authorization-v1-vectors.schema.json"), "utf8"),
);
const sample = JSON.parse(
  fs.readFileSync(path.join(root, "authorization-v1-vectors.sample.json"), "utf8"),
);

const errors = [];
const idPattern = /^[a-z0-9-]+$/;
const hexPattern = /^0x[a-fA-F0-9]{64}$/;
const categories = schema.$defs.testVector.properties.category.enum;
const denyCodes = ["AUTH_ID_REPLAYED", "INTENT_HASH_MISMATCH", "AUTH_EXPIRED", "INVALID_SIGNATURE"];

function fail(message) {
  errors.push(message);
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function checkNoExtras(value, allowed, where) {
  if (!isPlainObject(value)) {
    fail(where + " must be an object");
    return;
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail(where + " has additional property " + key);
  }
}

function requireKeys(value, keys, where) {
  if (!isPlainObject(value)) return;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(value, key)) fail(where + " missing " + key);
  }
}

function checkString(value, where, { minLength = 1, pattern } = {}) {
  if (typeof value !== "string") {
    fail(where + " must be a string");
    return;
  }
  if (value.length < minLength) fail(where + " is shorter than " + minLength);
  if (pattern && !pattern.test(value)) fail(where + " does not match " + pattern);
}

function checkInteger(value, where) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    fail(where + " must be an integer >= 0");
  }
}

function checkUniqueStrings(list, where) {
  if (!Array.isArray(list)) {
    fail(where + " must be an array");
    return;
  }
  const seen = new Set();
  for (let i = 0; i < list.length; i++) {
    checkString(list[i], where + "[" + i + "]");
    if (typeof list[i] === "string") {
      if (seen.has(list[i])) fail(where + " duplicate " + list[i]);
      seen.add(list[i]);
    }
  }
}

checkNoExtras(sample, ["schema_version", "governance_refs", "vectors"], "fixture");
requireKeys(sample, ["schema_version", "vectors"], "fixture");

if (sample.schema_version !== "authorization-v1-vectors/1.0") {
  fail("schema_version must be authorization-v1-vectors/1.0");
}

if (Object.prototype.hasOwnProperty.call(sample, "governance_refs")) {
  checkUniqueStrings(sample.governance_refs, "governance_refs");
}

if (!Array.isArray(sample.vectors)) {
  fail("vectors must be an array");
} else if (sample.vectors.length < 4) {
  fail("vectors must contain at least 4 items");
}

const vectors = Array.isArray(sample.vectors) ? sample.vectors : [];
for (let i = 0; i < vectors.length; i++) {
  const vector = vectors[i];
  const where = "vectors[" + i + "]";
  checkNoExtras(
    vector,
    ["id", "category", "prior_state", "authorization", "execution_intent", "expected"],
    where,
  );
  requireKeys(
    vector,
    ["id", "category", "prior_state", "authorization", "execution_intent", "expected"],
    where,
  );
  if (!isPlainObject(vector)) continue;

  checkString(vector.id, where + ".id", { pattern: idPattern });
  if (!categories.includes(vector.category)) {
    fail(where + ".category is not an allowed category");
  }

  const prior = vector.prior_state;
  checkNoExtras(prior, ["consumed_auth_ids", "now_unix_sec"], where + ".prior_state");
  requireKeys(prior, ["consumed_auth_ids", "now_unix_sec"], where + ".prior_state");
  if (isPlainObject(prior)) {
    checkUniqueStrings(prior.consumed_auth_ids, where + ".prior_state.consumed_auth_ids");
    checkInteger(prior.now_unix_sec, where + ".prior_state.now_unix_sec");
  }

  const auth = vector.authorization;
  checkNoExtras(
    auth,
    ["version", "auth_id", "intent_hash", "expires_at_unix_sec", "issuer", "signature"],
    where + ".authorization",
  );
  requireKeys(
    auth,
    ["version", "auth_id", "intent_hash", "expires_at_unix_sec", "issuer", "signature"],
    where + ".authorization",
  );
  if (isPlainObject(auth)) {
    if (auth.version !== "AuthorizationV1") fail(where + ".authorization.version must be AuthorizationV1");
    checkString(auth.auth_id, where + ".authorization.auth_id");
    checkString(auth.intent_hash, where + ".authorization.intent_hash", { pattern: hexPattern });
    checkInteger(auth.expires_at_unix_sec, where + ".authorization.expires_at_unix_sec");
    checkString(auth.issuer, where + ".authorization.issuer");
    checkString(auth.signature, where + ".authorization.signature");
  }

  const intent = vector.execution_intent;
  checkNoExtras(intent, ["canonical_hash", "action_scope"], where + ".execution_intent");
  requireKeys(intent, ["canonical_hash", "action_scope"], where + ".execution_intent");
  if (isPlainObject(intent)) {
    checkString(intent.canonical_hash, where + ".execution_intent.canonical_hash", { pattern: hexPattern });
    checkString(intent.action_scope, where + ".execution_intent.action_scope");
  }

  const expected = vector.expected;
  checkNoExtras(expected, ["decision", "deny_code", "auth_id_consumed_after"], where + ".expected");
  requireKeys(expected, ["decision", "deny_code", "auth_id_consumed_after"], where + ".expected");
  if (!isPlainObject(expected)) continue;

  if (expected.decision !== "ALLOW" && expected.decision !== "DENY") {
    fail(where + ".expected.decision must be ALLOW or DENY");
  }
  if (expected.deny_code !== null && !denyCodes.includes(expected.deny_code)) {
    fail(where + ".expected.deny_code is not an allowed deny code");
  }
  if (typeof expected.auth_id_consumed_after !== "boolean") {
    fail(where + ".expected.auth_id_consumed_after must be boolean");
  }
  if (expected.decision === "ALLOW" && expected.deny_code !== null) {
    fail(where + " ALLOW requires deny_code null");
  }
  if (expected.decision === "DENY" && (expected.deny_code === null || !denyCodes.includes(expected.deny_code))) {
    fail(where + " DENY requires a deny_code");
  }
}

function report() {
  if (errors.length > 0) {
    for (const error of errors) console.error(error);
    console.error("schema check failed: " + errors.length);
    return 1;
  }
  console.log("schema check passed: " + vectors.length + " vectors");
  return 0;
}

if (require.main === module) {
  process.exit(report());
}

module.exports = { report };
