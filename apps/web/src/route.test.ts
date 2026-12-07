import assert from "node:assert/strict";
import { test } from "node:test";
import { parse } from "./route";

test("deep links keep symbols that start with M and strip the token's m prefix", () => {
  assert.deepEqual(parse("/trade/MSFT"), { page: "trade", symbol: "MSFT" });
  assert.deepEqual(parse("/trade/msft"), { page: "trade", symbol: "MSFT" });
  assert.deepEqual(parse("/trade/mMSFT"), { page: "trade", symbol: "MSFT" });
  assert.deepEqual(parse("/trade/mNVDA"), { page: "trade", symbol: "NVDA" });
  assert.deepEqual(parse("/trade/NVDA"), { page: "trade", symbol: "NVDA" });
  assert.deepEqual(parse("/trade/XYZ"), { page: "notfound" });
});
