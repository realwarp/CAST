// Dev helper: screenshot a Flute scene preview. node shot.mjs <scene> <out.png>
import { chromium } from "playwright";
const [scene, out] = process.argv.slice(2);
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
p.on("pageerror", (e) => console.log("pageerror", e.message));
await p.goto(`http://localhost:5190/?flute-preview=1&flute-scene=${scene}`);
await p.waitForTimeout(4000);
await p.screenshot({ path: out });
await b.close();
