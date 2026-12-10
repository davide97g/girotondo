// Girotondo — arena polare che gira: una pallina orbita al centro, anelli spezzati arrivano da fuori.
// Sinistra/destra (frecce, o tieni premuta una metà dello schermo). Sopravvivi.

import { Soundtrack } from "./soundtrack";
import { showInstall } from "./install";
import { board, displayName, player, setNick, submit, type Board } from "./scores";

const cv = document.getElementById("c") as HTMLCanvasElement;
const ctx = cv.getContext("2d")!;
const TAU = Math.PI * 2;

const isTouch = matchMedia("(pointer: coarse)").matches || location.search.includes("touch");

// Risoluzione: sul telefono 1.5x basta (forme piatte) e costa la metà dei pixel di 2x.
// Se i frame restano lenti scende ancora, fino a 1x (vedi adaptQuality).
let W = 0, H = 0, DPR = 1;
let dprCap = isTouch ? 1.5 : 2;
function resize() {
  DPR = Math.min(dprCap, devicePixelRatio || 1);
  W = cv.clientWidth; H = cv.clientHeight;
  cv.width = Math.round(W * DPR); cv.height = Math.round(H * DPR);
}
addEventListener("resize", resize);
resize();

// ---------- livelli ----------
type Level = { name: string; sides: number; speed: number; spin: number; gap: number; hues: [number, number] };
const LEVELS: Level[] = [
  { name: "GIROTONDO", sides: 6, speed: 1.0, spin: 1.2, gap: 0.62, hues: [330, 280] },
  { name: "CASCA IL MONDO", sides: 6, speed: 1.2, spin: 1.7, gap: 0.55, hues: [190, 230] },
  { name: "CASCA LA TERRA", sides: 5, speed: 1.4, spin: 2.2, gap: 0.5, hues: [40, 10] },
  { name: "TUTTI GIÙ PER TERRA", sides: 6, speed: 1.65, spin: 2.8, gap: 0.46, hues: [120, 160] },
];
const STAGES = [
  { t: 0, label: "PUNTO" },
  { t: 10, label: "LINEA" },
  { t: 20, label: "TRIANGOLO" },
  { t: 30, label: "QUADRATO" },
  { t: 45, label: "PENTAGONO" },
  { t: 60, label: "ESAGONO" },
];

// ---------- audio ----------
let ac: AudioContext | null = null;
let master: GainNode | null = null;
let muted = localStorage.getItem("giro.mute") === "1";
const soundtrack = new Soundtrack(muted);
function audioInit() {
  if (!ac) {
    // @ts-ignore iOS
    if (navigator.audioSession) navigator.audioSession.type = "playback";
    ac = new AudioContext();
    master = ac.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ac.destination);
    const b = ac.createBuffer(1, 1, 22050), s = ac.createBufferSource();
    s.buffer = b; s.connect(ac.destination); s.start();
  }
  if (ac.state !== "running") void ac.resume().catch(() => {});
}
function tone(f: number, t: number, d: number, type: OscillatorType, v: number, slide = 0) {
  if (!ac || !master) return;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type; o.frequency.setValueAtTime(f, t);
  if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + d);
  g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  o.connect(g).connect(master); o.start(t); o.stop(t + d + 0.02);
}
function noise(t: number, d: number, v: number) {
  if (!ac || !master) return;
  const n = ac.createBuffer(1, ac.sampleRate * d, ac.sampleRate), data = n.getChannelData(0);
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
  const s = ac.createBufferSource(), g = ac.createGain(), f = ac.createBiquadFilter();
  f.type = "highpass"; f.frequency.value = 6000;
  s.buffer = n; g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
  s.connect(f).connect(g).connect(master); s.start(t);
}
const sfxDie = () => ac && (tone(300, ac.currentTime, 0.7, "sawtooth", 0.4, 40), noise(ac.currentTime, 0.5, 0.4));
const sfxStage = () => ac && [0, 0.08, 0.16].forEach((d, i) => tone(660 * (1 + i * 0.26), ac!.currentTime + d, 0.2, "triangle", 0.25));

// ---------- stato ----------
type Wall = { r: number; side: number; th: number };
let state: "menu" | "play" | "dead" = "menu";
let lvl = 0;
let t = 0, deadT = 0;
let walls: Wall[] = [];
let ang = 0;              // angolo del giocatore, nel riferimento dell'arena: gira con lei, si sposta solo coi comandi
let rot = 0, rotDir = 1;  // rotazione del mondo
let spawnR = 0, pulse = 0, flip = 0, stageIdx = 0, flash = 0, zoomKick = 0;
let sides = 6, sidesF = 6;
const best: number[] = JSON.parse(localStorage.getItem("giro.best") || "[0,0,0,0]");

const PLAYER_R = 0.17;   // in unità di raggio
const CORE_R = 0.12;
const RAMP_SECONDS = 90;
const MAX_RAMP = 0.6;

// Integrale della velocità dei muri. Lo stesso modello governa arrivo e movimento.
function travelAt(time: number, level: Level) {
  const rampTime = Math.min(time, RAMP_SECONDS * MAX_RAMP);
  return 0.55 * level.speed * (rampTime + rampTime ** 2 / (2 * RAMP_SECONDS)
    + (time - rampTime) * (1 + MAX_RAMP));
}

function arrivalTime(distance: number, level: Level) {
  const start = travelAt(t, level);
  let lo = t, hi = t + distance / (0.55 * level.speed);
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    if (travelAt(mid, level) - start < distance) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

function reset() {
  const L = LEVELS[lvl];
  walls = []; t = 0; ang = -Math.PI / 2; rot = 0; rotDir = 1;
  sides = sidesF = L.sides; spawnR = 1.2; stageIdx = 0; flip = 4 + Math.random() * 4;
  pulse = 0;
}

// pattern: lista di (side offset, distanza) — un anello con buchi
function spawnPattern(musicTime: number | null) {
  const L = LEVELS[lvl], n = sides;
  const kind = Math.floor(Math.random() * (t > 15 ? 5 : 3));
  const base = Math.floor(Math.random() * n);
  const th = 0.05;
  if (musicTime !== null) {
    // Allinea l'arrivo del primo anello del pattern, lasciando intatte le distanze interne.
    const arrival = arrivalTime(spawnR - PLAYER_R, L);
    const beat = soundtrack.nearestSubdivision(musicTime + arrival - t);
    if (beat !== null) spawnR = PLAYER_R + travelAt(t + beat - musicTime, L) - travelAt(t, L);
  }
  let r = spawnR;
  const ring = (holes: number[]) => {
    for (let s = 0; s < n; s++) if (!holes.includes((s - base + n * 9) % n)) walls.push({ r, side: s, th });
  };
  if (kind === 0) { ring([0]); spawnR += L.gap; }
  else if (kind === 1) { ring([0, Math.floor(n / 2)]); spawnR += L.gap; }
  else if (kind === 2) { // alternati
    for (let k = 0; k < 3; k++) {
      for (let s = k % 2; s < n; s += 2) walls.push({ r, side: (s + base) % n, th });
      r += L.gap * 0.55;
    }
    spawnR = r + L.gap * 0.4;
  } else if (kind === 3) { // spirale
    for (let k = 0; k < n + 2; k++) { walls.push({ r, side: (base + k) % n, th: 0.12 }); r += 0.11; }
    spawnR = r + L.gap * 0.6;
  } else { // tunnel a zig-zag
    for (let k = 0; k < 4; k++) {
      ring([k % 2 ? 0 : Math.floor(n / 2), (k % 2 ? 0 : Math.floor(n / 2)) + 1]);
      r += L.gap * 0.7;
    }
    spawnR = r + L.gap * 0.3;
  }
}

// ---------- nick + classifica ----------
// Punteggio in classifica: somma dei record dei 4 livelli, in centesimi (premia chi li gioca tutti).
const nickForm = document.getElementById("nick") as HTMLFormElement;
const nickInput = nickForm.querySelector("input")!;
nickInput.value = player().nick || "";
nickForm.addEventListener("submit", (e) => {
  e.preventDefault();
  setNick(nickInput.value);
  nickInput.blur();
  refreshBoard();
});
nickForm.addEventListener("pointerdown", (e) => e.stopPropagation());
const typing = () => document.activeElement === nickInput;
let lb: Board | null = null;
let lbRank: number | null = null;
const total = () => Math.round(best.reduce((a, b) => a + b, 0) * 100);
async function refreshBoard() { lb = await board(10); }
refreshBoard();
function showNick(on: boolean) {
  showInstall(on);
  levelsBtn.hidden = state !== "dead";
  if (!on && typing()) nickInput.blur();
  nickForm.hidden = !on;
}

// ---------- input ----------
// Si gira solo con le frecce (desktop) o tenendo premuto il dito (telefono). Il mouse fa solo partire.
const keys = new Set<string>();
let touchDir = 0;
const ignored = new Set<number>(); // dita che hanno fatto partire la partita: non sterzano finché non si alzano
let startTs = -1e9; // istante del tocco che ha fatto partire la partita
function releaseAll() { keys.clear(); touchDir = 0; }
addEventListener("blur", releaseAll);
document.addEventListener("visibilitychange", () => document.hidden && releaseAll());
document.addEventListener("fullscreenchange", releaseAll);
document.addEventListener("webkitfullscreenchange", releaseAll);
addEventListener("keydown", (e) => {
  if (typing()) return;
  // con Cmd premuto il Mac non manda i keyup: niente tasti "incastrati"
  if (e.metaKey || e.ctrlKey || e.altKey) { keys.clear(); return; }
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") { keys.add(e.key); e.preventDefault(); }
  if (e.key === " " || e.key === "Enter") action();
  if (state !== "play" && (e.key === "ArrowUp" || e.key === "w")) lvl = (lvl + 1) % LEVELS.length;
  if (state !== "play" && (e.key === "ArrowDown" || e.key === "s")) lvl = (lvl + LEVELS.length - 1) % LEVELS.length;
  if (e.key === "Escape" && state !== "menu") toMenu();
  if (e.key === "m") toggleMute();
});
addEventListener("keyup", (e) => { keys.delete(e.key); if (e.key === "Meta") keys.clear(); });
// schermo intero alla partenza (dentro il gesto). iPhone non ha la Fullscreen API per le pagine:
// lì serve "Aggiungi alla schermata Home" (meta apple-mobile-web-app-capable).
function goFullscreen() {
  const d = document as Document & { webkitFullscreenElement?: Element };
  if (d.fullscreenElement || d.webkitFullscreenElement) return;
  const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  try {
    if (el.requestFullscreen) el.requestFullscreen({ navigationUI: "hide" }).catch(() => {});
    else el.webkitRequestFullscreen?.();
  } catch {
    /* non supportato */
  }
}
function action() {
  if (state !== "menu" && (state !== "dead" || deadT <= 0.4)) return false;
  audioInit();
  if (nickInput.value.trim() !== (player().nick || "")) setNick(nickInput.value);
  releaseAll();
  reset(); state = "play"; soundtrack.start(); showNick(false); goFullscreen();
  return true;
}
// Torna alla home (scelta del livello). Da fine partita col bottone "livelli", o con Esc.
function toMenu() {
  if (state === "play") soundtrack.stop();
  state = "menu"; releaseAll(); reset(); showNick(true);
}
const levelsBtn = document.getElementById("levels")!;
levelsBtn.addEventListener("pointerdown", (e) => { e.stopPropagation(); e.preventDefault(); audioInit(); toMenu(); });
levelsBtn.addEventListener("touchstart", (e) => e.stopPropagation(), { passive: true });
function dirInput() {
  if (state !== "play") return 0;
  let d = touchDir;
  if (keys.has("ArrowLeft")) d -= 1;
  if (keys.has("ArrowRight")) d += 1;
  return Math.sign(d);
}
// Menu e fine partita: un tocco/click parte, in alto (sul titolo) cambia livello. Non sterza.
cv.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  audioInit();
  if (state === "play") return;
  if (state === "menu" && e.offsetY < H * 0.25) { lvl = (lvl + (e.offsetX > W / 2 ? 1 : LEVELS.length - 1)) % LEVELS.length; return; }
  if (action()) startTs = e.timeStamp;
});
// Sterzo col dito: ricalcolato a ogni evento dalle dita davvero appoggiate sul canvas (targetTouches),
// così un touchend perso non lascia la freccia a girare da sola.
function readTouches(e: TouchEvent) {
  e.preventDefault();
  // il dito che fa partire (pointerdown e touchstart arrivano insieme, in un ordine che cambia col browser)
  if (e.type === "touchstart" && (state !== "play" || Math.abs(e.timeStamp - startTs) < 150))
    for (const t of Array.from(e.changedTouches)) ignored.add(t.identifier);
  const live = new Set<number>();
  const half = cv.getBoundingClientRect().left + cv.clientWidth / 2;
  let d = 0;
  for (const t of Array.from(e.targetTouches)) {
    live.add(t.identifier);
    if (!ignored.has(t.identifier)) d += t.clientX < half ? -1 : 1;
  }
  for (const id of ignored) if (!live.has(id)) ignored.delete(id);
  touchDir = state === "play" ? Math.sign(d) : 0;
}
for (const ev of ["touchstart", "touchmove", "touchend", "touchcancel"] as const) cv.addEventListener(ev, readTouches, { passive: false });
cv.addEventListener("contextmenu", (e) => e.preventDefault());
function toggleMute() {
  muted = !muted; localStorage.setItem("giro.mute", muted ? "1" : "0");
  soundtrack.setMuted(muted);
  if (master) master.gain.value = muted ? 0 : 0.5;
  muteBtn.textContent = muted ? "×" : "♪";
}
const muteBtn = document.getElementById("mute")!;
muteBtn.textContent = muted ? "×" : "♪";
muteBtn.addEventListener("pointerdown", (e) => { e.stopPropagation(); audioInit(); toggleMute(); });

// ---------- geometria ----------
const sideAng = (i: number, n: number) => (i / n) * TAU;
function sideOf(a: number, n: number) {
  const x = ((a % TAU) + TAU) % TAU;
  return Math.floor(x / (TAU / n)) % n;
}

// ---------- update ----------
function update(dt: number, musicTime: number | null) {
  pulse = Math.max(0, pulse - dt * 4);
  flash = Math.max(0, flash - dt * 2);
  zoomKick = Math.max(0, zoomKick - dt * 3);
  sidesF += (sides - sidesF) * Math.min(1, dt * 6);
  const L = LEVELS[lvl];

  if (state === "play") {
    const before = t;
    t += dt;
    if (musicTime !== null) pulse = soundtrack.pulseAt(musicTime);
    const ramp = 1 + Math.min(t / RAMP_SECONDS, MAX_RAMP);
    // stadi
    while (stageIdx + 1 < STAGES.length && t >= STAGES[stageIdx + 1].t) { stageIdx++; flash = 1; zoomKick = 1; sfxStage(); }
    // cambio di poligono ogni tanto
    if (t > 20 && Math.random() < dt * 0.04) { sides = sides === 6 ? (Math.random() < 0.5 ? 5 : 4) : 6; walls = []; spawnR = 1.1; zoomKick = 1; }
    // rotazione con inversioni
    flip -= dt;
    if (flip < 0) { rotDir *= -1; flip = 3 + Math.random() * 5; zoomKick = 0.5; }
    rot += rotDir * L.spin * ramp * dt * (0.8 + 0.4 * Math.sin(t * 0.7));
    // giocatore
    const d = dirInput();
    const prev = ang;
    ang += d * 9.5 * dt;
    // muri
    const distance = travelAt(t, L) - travelAt(before, L);
    spawnR -= distance;
    for (const w of walls) w.r -= distance;
    let k = 0;
    for (const w of walls) if (w.r + w.th > CORE_R) walls[k++] = w;
    walls.length = k;
    while (spawnR < 1.6) spawnPattern(musicTime);
    // collisione: muro sul lato dove sta il giocatore
    const n = sides;
    const pr = PLAYER_R;
    const mySide = sideOf(ang, n);
    for (const w of walls) {
      if (w.side >= n) continue;
      if (pr > w.r - 0.008 && pr < w.r + w.th + 0.01) {
        if (w.side === mySide) {
          // urto laterale: torna indietro invece di morire, se prima eri fuori
          const prevSide = sideOf(prev, n);
          if (prevSide !== mySide) { ang = prev; continue; }
          die(); return;
        }
      }
    }
  } else {
    rot += dt * 0.25;
    if (state === "dead") deadT += dt;
  }
}
function die() {
  state = "dead"; deadT = 0; flash = 1; soundtrack.stop(); sfxDie();
  if (t > best[lvl]) { best[lvl] = t; localStorage.setItem("giro.best", JSON.stringify(best)); }
  lbRank = null;
  showNick(true);
  submit(total(), lvl + 1, Math.round(t * 100)).then((r) => { lbRank = r; refreshBoard(); });
}

// ---------- draw ----------
function poly(cx: number, cy: number, r: number, n: number, a0: number) {
  ctx.beginPath();
  for (let i = 0; i <= Math.ceil(n); i++) {
    const a = a0 + sideAng(i, n);
    i ? ctx.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r) : ctx.moveTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  ctx.closePath();
}
const cosA = new Float64Array(16), sinA = new Float64Array(16);
function draw() {
  const L = LEVELS[lvl];
  const hue = L.hues[0] + (L.hues[1] - L.hues[0]) * (0.5 + 0.5 * Math.sin(t * 0.5)) + stageIdx * 12;
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  const R = Math.hypot(W, H) * 0.62;
  const cx = W / 2, cy = H / 2 + (state === "menu" ? H * 0.06 : 0);
  // camera: inclinazione "3D" + zoom col beat
  const scale = Math.min(W, H) * (0.9 + pulse * 0.04 + zoomKick * 0.08);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, 0.82 + 0.08 * Math.sin(t * 0.9));
  ctx.rotate(rot);
  const n = sidesF;
  // spicchi di sfondo
  const dark = `hsl(${hue},45%,9%)`, dark2 = `hsl(${hue},45%,14%)`;
  ctx.fillStyle = dark; ctx.fillRect(-R * 2, -R * 2, R * 4, R * 4);
  for (let i = 0; i < Math.ceil(n); i++) {
    ctx.fillStyle = i % 2 ? dark : dark2;
    ctx.beginPath(); ctx.moveTo(0, 0);
    ctx.lineTo(Math.cos(sideAng(i, n)) * R * 2, Math.sin(sideAng(i, n)) * R * 2);
    ctx.lineTo(Math.cos(sideAng(i + 1, n)) * R * 2, Math.sin(sideAng(i + 1, n)) * R * 2);
    ctx.fill();
  }
  // muri (trapezi)
  // Tutti i muri in un solo tracciato, un solo fill. Niente shadowBlur (sul telefono è la cosa più lenta del
  // canvas): l'alone è un contorno largo e trasparente sullo stesso tracciato.
  const wallCol = `hsl(${hue},90%,${62 + pulse * 15}%)`;
  const nn = Math.ceil(n);
  for (let i = 0; i <= nn; i++) { cosA[i] = Math.cos(sideAng(i, n)); sinA[i] = Math.sin(sideAng(i, n)); }
  ctx.beginPath();
  for (const w of walls) {
    if (w.side >= nn) continue;
    const r0 = Math.max(CORE_R, w.r) * scale, r1 = (w.r + w.th) * scale;
    if (r1 <= r0 || r0 > R) continue;
    const c0 = cosA[w.side], s0 = sinA[w.side], c1 = cosA[w.side + 1], s1 = sinA[w.side + 1];
    ctx.moveTo(c0 * r0, s0 * r0);
    ctx.lineTo(c1 * r0, s1 * r0);
    ctx.lineTo(c1 * r1, s1 * r1);
    ctx.lineTo(c0 * r1, s0 * r1);
    ctx.closePath();
  }
  ctx.strokeStyle = wallCol; ctx.lineJoin = "round";
  ctx.globalAlpha = 0.28; ctx.lineWidth = 10; ctx.stroke();
  ctx.globalAlpha = 1; ctx.fillStyle = wallCol; ctx.fill();
  // nucleo
  poly(0, 0, CORE_R * scale * (1 + pulse * 0.15), n, 0);
  ctx.fillStyle = dark; ctx.fill();
  ctx.lineWidth = 4; ctx.strokeStyle = wallCol; ctx.stroke();
  // giocatore: freccia che punta verso l'esterno, ferma rispetto all'arena
  if (state !== "menu") {
    const pr = PLAYER_R * scale, sz = Math.max(9, scale * 0.028);
    ctx.save();
    ctx.rotate(ang);
    ctx.translate(pr, 0);
    ctx.beginPath();
    ctx.moveTo(sz, 0);
    ctx.lineTo(-sz * 0.6, -sz * 0.75);
    ctx.lineTo(-sz * 0.25, 0);
    ctx.lineTo(-sz * 0.6, sz * 0.75);
    ctx.closePath();
    const pc = state === "dead" ? "#fff" : `hsl(${hue + 180},100%,85%)`;
    ctx.strokeStyle = pc; ctx.globalAlpha = 0.35; ctx.lineWidth = 6; ctx.stroke();
    ctx.globalAlpha = 1; ctx.fillStyle = pc; ctx.fill();
    ctx.restore();
  }
  ctx.restore();
  // flash
  if (flash > 0) { ctx.fillStyle = `rgba(255,255,255,${flash * 0.35})`; ctx.fillRect(0, 0, W, H); }
  hud(hue);
}
function text(s: string, x: number, y: number, size: number, align: CanvasTextAlign = "center", w = 800) {
  ctx.font = `${w} ${size}px "Bricolage Grotesque", system-ui, sans-serif`;
  ctx.textAlign = align; ctx.fillText(s, x, y);
}
function hud(hue: number) {
  ctx.textBaseline = "top";
  const s = Math.min(W, H);
  if (state === "play" || state === "dead") {
    ctx.fillStyle = "#000a"; ctx.fillRect(0, 0, W, 58);
    ctx.fillStyle = "#fff";
    if (state === "play") text(STAGES[stageIdx].label, 14, 12, 26, "left");
    text(t.toFixed(2), W - 64, 10, 32, "right");
    ctx.fillStyle = "#fff8";
    text(`record ${best[lvl].toFixed(2)}`, W - 64, 42, 12, "right", 600);
  }
  if (state === "play") {
    const status = soundtrack.status;
    ctx.fillStyle = "#fffa";
    text(status === "waiting" ? "Caricamento musica…" : status === "silent" ? "Musica non disponibile" : soundtrack.title,
      W / 2, H - 31, 14, "center", 600);
  }
  if (state === "dead") {
    ctx.fillStyle = "#000c"; ctx.fillRect(0, 58, W, H - 58);
    let y = 58 + s * 0.04;
    ctx.fillStyle = `hsl(${hue},90%,70%)`;
    text("TUTTI GIÙ!", W / 2, y, s * 0.08); y += s * 0.095;
    ctx.fillStyle = "#fff";
    text(`${t.toFixed(2)} s · ${STAGES[stageIdx].label}${t >= best[lvl] && t > 0 ? " · nuovo record" : ""}`, W / 2, y, s * 0.04, "center", 600); y += s * 0.055;
    ctx.fillStyle = "#fffa";
    text(`in classifica: ${(total() / 100).toFixed(2)} s (somma dei record dei 4 livelli)`, W / 2, y, s * 0.026, "center", 600); y += s * 0.06;
    y = podium(hue, y, Math.min(W * 0.9, 460));
    ctx.fillStyle = "#fffa";
    text(isTouch ? "tocca per riprovare · ◀ livelli in alto per cambiare" : "spazio per riprovare · esc o ◀ livelli per cambiare", W / 2, Math.min(y + s * 0.02, H * 0.78), s * 0.028, "center", 600);
  }
  if (state === "menu") {
    const L = LEVELS[lvl];
    ctx.fillStyle = "#fff";
    text("GIROTONDO", W / 2, H * 0.05, s * 0.1);
    ctx.fillStyle = `hsl(${hue},90%,72%)`;
    text(`◀  ${L.name}  ▶`, W / 2, H * 0.05 + s * 0.12, s * 0.042);
    ctx.fillStyle = "#fffb";
    text(`livello ${lvl + 1}/${LEVELS.length} · record ${best[lvl].toFixed(2)} s`, W / 2, H * 0.05 + s * 0.175, s * 0.028, "center", 600);
    miniBoard(hue, H * 0.05 + s * 0.24, Math.min(W * 0.86, 360));
    ctx.fillStyle = "#fff";
    text(isTouch ? "tocca per giocare" : "SPAZIO per giocare", W / 2, H * 0.7, s * 0.042);
    ctx.fillStyle = "#fff9";
    text(isTouch ? "tieni premuto a sinistra o a destra per girare · tocca il titolo per cambiare livello" : "← → per girare · ↑ ↓ cambia livello · M audio", W / 2, H * 0.7 + s * 0.06, s * 0.024, "center", 600);
  }
}
const MEDAL = ["#f5c542", "#c9d1d9", "#d08a4a"];
const trunc = (n: string, max: number) => {
  if (ctx.measureText(n).width <= max) return n;
  while (n.length > 1 && ctx.measureText(n + "…").width > max) n = n.slice(0, -1);
  return n + "…";
};
const secs = (c: number) => (c / 100).toFixed(2);
function row(r: { rank: number; tag: string; name: string | null; score: number; me?: boolean }, x: number, y: number, w: number, h: number, hue: number) {
  if (r.me) { ctx.fillStyle = `hsla(${hue},90%,60%,0.3)`; ctx.fillRect(x, y, w, h); }
  ctx.fillStyle = r.rank <= 3 ? MEDAL[r.rank - 1] : "#fffb";
  const fs = h * 0.6;
  text(`${r.rank}°`, x + 8, y + h * 0.2, fs, "left");
  ctx.fillStyle = "#fff";
  ctx.font = `600 ${fs}px "Bricolage Grotesque", system-ui, sans-serif`;
  const name = trunc(displayName(r), w * 0.5);
  text(name, x + fs * 2.4, y + h * 0.2, fs, "left", 600);
  if (r.me) {
    const nx = x + fs * 2.4 + ctx.measureText(name).width + 8;
    ctx.fillStyle = `hsl(${hue},90%,70%)`;
    ctx.fillRect(nx, y + h * 0.2, fs * 1.6, fs * 1.05);
    ctx.fillStyle = "#000";
    text("TU", nx + fs * 0.8, y + h * 0.22, fs * 0.8, "center");
  }
  ctx.fillStyle = "#fff";
  text(secs(r.score), x + w - 8, y + h * 0.2, fs, "right");
}
function miniBoard(hue: number, y: number, w: number) {
  if (!lb || !lb.rows.length) return;
  const x = (W - w) / 2, h = Math.max(20, Math.min(W, H) * 0.04);
  const rows = lb.rows.slice(0, 5);
  ctx.fillStyle = "#000a"; ctx.fillRect(x - 6, y - 6, w + 12, rows.length * h + 12);
  rows.forEach((r, i) => row(r, x, y + i * h, w, h, hue));
}
function podium(hue: number, y: number, w: number) {
  if (!lb) { ctx.fillStyle = "#fff8"; text("classifica non raggiungibile", W / 2, y, 14, "center", 600); return y + 30; }
  const x = (W - w) / 2, s = Math.min(W, H);
  const top = lb.rows.slice(0, 3);
  const colW = w / 3, baseY = y + s * 0.2;
  const order = [1, 0, 2], heights = [s * 0.09, s * 0.06, s * 0.04];
  for (const i of order) {
    const r = top[i];
    if (!r) continue;
    const cx = x + colW * (i === 1 ? 0 : i === 0 ? 1 : 2) + colW / 2;
    const ph = heights[i];
    ctx.fillStyle = MEDAL[i];
    ctx.fillRect(cx - colW * 0.42, baseY - ph, colW * 0.84, ph);
    ctx.fillStyle = "#000";
    text(`${i + 1}`, cx, baseY - ph + 4, ph * 0.6);
    ctx.fillStyle = r.me ? `hsl(${hue},90%,72%)` : "#fff";
    const fs = Math.max(12, s * 0.026);
    ctx.font = `600 ${fs}px "Bricolage Grotesque", system-ui, sans-serif`;
    text(trunc(displayName(r) + (r.me ? " · TU" : ""), colW * 0.95), cx, baseY - ph - fs * 2.5, fs, "center", 600);
    text(secs(r.score), cx, baseY - ph - fs * 1.3, fs, "center", 800);
    if (i === 0) { ctx.fillStyle = MEDAL[0]; text("♛", cx, baseY - ph - fs * 4.2, fs * 1.4); }
  }
  let yy = baseY + 10;
  const h = Math.max(20, s * 0.038);
  const rest = lb.rows.slice(3, 6);
  rest.forEach((r) => { row(r, x, yy, w, h, hue); yy += h; });
  const me = lb.me;
  if (me && me.rank && me.rank > 6) {
    ctx.fillStyle = "#fff8"; text("···", W / 2, yy, h * 0.6); yy += h * 0.8;
    row({ rank: me.rank, tag: me.tag, name: me.name, score: me.score, me: true }, x, yy, w, h, hue); yy += h;
  }
  if (me && me.rank) {
    const above = lb.rows.find((r) => r.rank === me.rank! - 1);
    ctx.fillStyle = "#fffc";
    const msg = me.rank === 1 ? "Sei in testa!" : above ? `+${secs(above.score - me.score + 1)} s e superi "${displayName(above)}" (${above.rank}°)` : "";
    if (msg) { text(msg, W / 2, yy + 6, Math.max(12, s * 0.026), "center", 600); yy += h; }
  }
  return yy + 6;
}

// ---------- loop ----------
let last = performance.now();
// Qualità adattiva: se in partita i frame stanno sopra ~22 ms (meno di 45 fps) per un secondo, abbassa la risoluzione.
let slowAcc = 0, slowN = 0;
function adaptQuality(dt: number) {
  if (state !== "play" || document.hidden || dprCap <= 1) { slowAcc = slowN = 0; return; }
  slowAcc += dt; slowN++;
  if (slowAcc < 1) return;
  const avg = slowAcc / slowN;
  slowAcc = slowN = 0;
  if (avg > 0.022) { dprCap = Math.max(1, dprCap - 0.25); resize(); }
}
function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  const tick = state === "play" ? soundtrack.tick(dt) : null;
  adaptQuality(dt);
  if (!tick) {
    update(dt, null);
  } else {
    let remaining = tick.elapsed;
    while (remaining > 0 && state === "play") {
      const step = Math.min(0.02, remaining);
      remaining -= step;
      update(step, tick.time - remaining);
    }
  }
  draw();
  requestAnimationFrame(frame);
}
reset();
showNick(true);
requestAnimationFrame(frame);

// service worker minimo: serve solo perché Chrome offra "Aggiungi alla Home"; non mette niente in cache
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
