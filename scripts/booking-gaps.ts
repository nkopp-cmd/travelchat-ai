// Push UA2: stdin = JSON array of {name, category}; stdout = {total, gaps} from lib/booking/gaps (run with tsx).
// The business-metrics probe calls this so the count uses the same rules as the live spot page.
import { readFileSync } from "node:fs";
import { bookingGaps } from "../lib/booking/gaps";

process.stdout.write(`${JSON.stringify(bookingGaps(JSON.parse(readFileSync(0, "utf8"))))}\n`);
