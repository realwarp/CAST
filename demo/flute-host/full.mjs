import { chromium } from "playwright";
const id = process.argv[2];
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1400, height: 800 } });
await p.goto(`http://127.0.0.1:4390/deliveries/${id}`);
await p.waitForTimeout(2500);
await p.screenshot({ path: "scratch/shots/full.png", fullPage: true });
const heads = await p.evaluate(() => [...document.querySelectorAll("h1,h2,h3")].map(h => [h.tagName, h.textContent.trim().slice(0,50), Math.round(h.getBoundingClientRect().top + scrollY)]));
console.log(JSON.stringify(heads), await p.evaluate(()=>document.body.scrollHeight));
await b.close();

