// Copertina (630x500) e screenshot (960x720) per itch. Serve `bun run dev` su :5393.
// node itch/shots.mjs   (usa il Chrome di sistema, headless)
import { chromium } from "/Users/davideghiotto/personal/projects/videogames/germoglio/node_modules/playwright/index.mjs";
const OUT = new URL(".", import.meta.url).pathname;
const b = await chromium.launch({ channel: "chrome", headless: true });
async function page(w, h) {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  await p.route("**/api/**", (r) => r.abort());
  await p.goto("http://localhost:5393/");
  await p.waitForTimeout(500);
  await p.evaluate(() => { document.getElementById("mute").style.display = "none"; });
  return p;
}
async function play(p, level, ms) {
  for (let i = 0; i < level; i++) await p.keyboard.press("ArrowUp");
  await p.keyboard.press("Space");
  await p.waitForTimeout(ms);
}
// copertina: partita in corso + titolo sopra
{
  const p = await page(630, 500);
  await play(p, 1, 1500);
  await p.evaluate(() => {
    const d = document.createElement("div");
    d.textContent = "GIROTONDO";
    d.style.cssText = "position:fixed;left:0;right:0;bottom:26px;text-align:center;font:800 76px 'Bricolage Grotesque',sans-serif;color:#fff;text-shadow:0 4px 0 #0008,0 0 30px #0008;letter-spacing:1px";
    document.body.append(d);
  });
  await p.screenshot({ path: OUT + "cover.png" });
}
const shots = [["01-menu", 0, 0], ["02-girotondo", 0, 1400], ["03-casca-la-terra", 2, 1500], ["04-tutti-giu", 3, 1600]];
for (const [name, lvl, ms] of shots) {
  const p = await page(960, 720);
  if (ms) await play(p, lvl, ms);
  else await p.evaluate(() => { document.getElementById("nick").hidden = true; });
  await p.screenshot({ path: `${OUT}out/screenshots/${name}.png` });
}
await b.close();
