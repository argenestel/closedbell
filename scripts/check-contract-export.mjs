// The desk deploys and calls ClosedBellMarks from the ABI and bytecode exported into the agent. Fail if that
// export has drifted from what `forge build` produces from contracts/src, so a contract change can't ship
// without the agent picking it up.
import { readFileSync } from "node:fs";

const built = JSON.parse(readFileSync("contracts/out/ClosedBellMarks.sol/ClosedBellMarks.json", "utf8"));
const used = JSON.parse(readFileSync("apps/agent/src/oracle/ClosedBellMarks.json", "utf8"));
const problems = [];
if (JSON.stringify(built.abi) !== JSON.stringify(used.abi)) problems.push("ABI differs");
if (built.bytecode.object !== used.bytecode) problems.push("bytecode differs");
if (problems.length) {
  console.error(`apps/agent/src/oracle/ClosedBellMarks.json is out of date (${problems.join(", ")}). Re-export it from contracts/out after forge build.`);
  process.exit(1);
}
console.log("ClosedBellMarks export matches the compiled contract");
