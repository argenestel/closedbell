/** Posts the current marks once, now (the server's loop does this on its own schedule). */
import { tickOracle } from "../src/oracle/marks.js";

console.log(await tickOracle(new Date(), process.argv.includes("--force")));
process.exit(0);
