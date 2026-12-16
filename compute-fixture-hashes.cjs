"use strict";

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const fixturePath = path.join(__dirname, "authorization-v1-vectors.sample.json");

function canonicalize(value) {
  if (Array.isArray(value)) {
    return "[" + value.map((item) => canonicalize(item)).join(",") + "]";
  }
  if (value !== null && typeof value === "object") {
    const keys = Object.keys(value).sort();
    return (
      "{" +
      keys
        .map((key) => JSON.stringify(key) + ":" + canonicalize(value[key]))
        .join(",") +
      "}"
    );
  }
  return JSON.stringify(value);
}

function sha256Prefixed(value) {
  const digest = crypto.createHash("sha256").update(canonicalize(value)).digest("hex");
  return "0x" + digest;
}

const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8"));

for (const vector of fixture.vectors) {
  const actionScope = vector.execution_intent.action_scope;
  const issuer = vector.authorization.issuer;
  const base = {
    vector_id: vector.id,
    action_scope: actionScope,
    issuer,
  };
  const canonicalHash = sha256Prefixed(base);
  vector.execution_intent.canonical_hash = canonicalHash;
  if (vector.category === "intent-hash-mismatch") {
    vector.authorization.intent_hash = sha256Prefixed({
      vector_id: vector.id,
      action_scope: actionScope + ":authorized-variant",
      issuer,
    });
  } else {
    vector.authorization.intent_hash = canonicalHash;
  }
}

fs.writeFileSync(fixturePath, JSON.stringify(fixture, null, 2) + "\n");
