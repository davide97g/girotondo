// Classifica online: niente login, solo un nick (anche nessuno).
// L'id segreto vive in localStorage ("vg-player", condiviso da tutti i giochi della sfida):
// ai giochi dopo il nick è già pronto, e rinominarsi si porta dietro tutti i punteggi.
// In classifica compare il nick; chi non l'ha messo è "Pallina #TAG" (tag di 4 caratteri), mai l'id.
const GAME = "girotondo";
const API =
  location.hostname === "videogiochi.davideghiotto.it"
    ? "/api"
    : location.hostname === "localhost"
      ? "http://localhost:8790/api" // bun ../../videogiochi/scores/server.ts
      : "https://videogiochi.davideghiotto.it/api";
const KEY = "vg-player";
const PENDING = `vg-pending-${GAME}`;

export type Player = { id: string; nick: string | null };
export type Row = { rank: number; tag: string; name: string | null; score: number; floor: number; me?: boolean };
export type Board = {
  rows: Row[];
  total: number;
  me: { tag: string; name: string | null; score: number; rank: number | null } | null;
};

// Nome da mostrare: il nick, altrimenti "Pallina #TAG".
export const displayName = (r: { tag: string; name: string | null }) => r.name || `Pallina #${r.tag}`;

function uuid(): string {
  if (crypto.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

let mem: Player | null = null;
export function player(): Player {
  if (mem) return mem;
  try {
    const p = JSON.parse(localStorage.getItem(KEY) || "null");
    if (p && typeof p.id === "string") return (mem = { id: p.id, nick: p.nick || null });
  } catch {
    /* storage bloccato: giocatore di sessione */
  }
  mem = { id: uuid(), nick: null };
  save();
  return mem;
}
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify(mem));
  } catch {
    /* pazienza */
  }
}

export function cleanNick(s: string): string {
  return s.replace(/\s+/g, " ").trim().slice(0, 16);
}

export function setNick(nick: string) {
  const p = player();
  const n = cleanNick(nick) || null;
  if (n === p.nick) return;
  p.nick = n;
  save();
  fetch(`${API}/players/${p.id}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ nick: n }),
  }).catch(() => {});
}

// ---- Biglietto della partita (dal 10/12/2026) ----
// Il server apre la partita e tiene l'ora (POST /runs, al caricamento e dopo ogni punteggio); mentre si gioca il
// gioco manda il punteggio ogni 10 s (liveScore); se il server lo chiede, un token Cloudflare Turnstile invisibile.
// Tutto in sottofondo e mai bloccante: senza rete si gioca lo stesso.
let run: string | null = null;
let lastRun: { id: string; t: number } | null = null;
let live: (() => number) | null = null;
/** Il punteggio della partita in corso, letto ogni 10 s mentre la pagina è visibile. */
export function liveScore(fn: () => number) {
  live = fn;
}
function post(path: string, b: unknown) {
  return fetch(`${API}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) });
}
async function openRun() {
  run = null;
  try {
    const r = await post("/runs", { player: player().id, game: GAME, live: !!live });
    if (!r.ok) return;
    const b = (await r.json()) as { run: string; ts: string | null };
    run = b.run;
    if (b.ts)
      void turnstile(b.ts).then((token) => {
        if (token) post(`/runs/${b.run}/ts`, { token }).catch(() => {});
      });
  } catch {
    /* offline: la partita va lo stesso */
  }
}
// Il biglietto per un punteggio: quello aperto, o lo stesso di pochi secondi fa (pista + totale, giorno + sempre).
function takeRun(): string | null {
  if (run) {
    lastRun = { id: run, t: Date.now() };
    void openRun();
    return lastRun.id;
  }
  return lastRun && Date.now() - lastRun.t < 8000 ? lastRun.id : null;
}
function ping() {
  if (!run || !live || document.hidden) return;
  let s = 0;
  try {
    s = Math.max(0, Math.floor(Number(live()) || 0));
  } catch {
    return;
  }
  post(`/runs/${run}/ping`, { score: s }).catch(() => {});
}
let tsApi: Promise<any> | null = null;
function turnstile(sitekey: string): Promise<string | null> {
  tsApi ??= new Promise((ok) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = () => ok((window as any).turnstile ?? null);
    s.onerror = () => ok(null);
    document.head.appendChild(s);
  });
  return tsApi.then(
    (t) =>
      t &&
      new Promise<string | null>((ok) => {
        const el = document.createElement("div");
        el.style.cssText = "position:fixed;right:8px;bottom:8px;z-index:2147483647";
        document.body.appendChild(el);
        let done = false;
        let id: string | undefined;
        const end = (v: string | null) => {
          if (done) return;
          done = true;
          ok(v);
          setTimeout(() => {
            try {
              if (id) t.remove(id);
            } catch {
              /* niente */
            }
            el.remove();
          }, 0);
        };
        try {
          id = t.render(el, {
            sitekey,
            appearance: "interaction-only",
            callback: (v: string) => end(v),
            "error-callback": () => end(null),
            "timeout-callback": () => end(null),
          });
        } catch {
          end(null);
        }
        setTimeout(() => end(null), 20_000);
      }),
  );
}
setTimeout(openRun, 0); // dopo il main: liveScore è già registrato
setInterval(ping, 10_000);
document.addEventListener("visibilitychange", ping);
// ---- fine biglietto ----

type Pending = { score: number; floor: number; combo: number };
// Manda il punteggio; se la rete manca tiene il migliore in sospeso e riprova alla prossima.
export async function submit(score: number, floor: number, combo: number): Promise<number | null> {
  const p = player();
  let send: Pending = { score, floor, combo };
  try {
    const old = JSON.parse(localStorage.getItem(PENDING) || "null") as Pending | null;
    if (old && old.score > send.score) send = old;
  } catch {
    /* niente */
  }
  try {
    const r = await fetch(`${API}/scores`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ player: p.id, game: GAME, nick: p.nick, ...send , run: takeRun() }),
    });
    if (!r.ok) throw new Error(String(r.status));
    try {
      localStorage.removeItem(PENDING);
    } catch {
      /* niente */
    }
    return ((await r.json()) as { rank: number | null }).rank;
  } catch {
    try {
      localStorage.setItem(PENDING, JSON.stringify(send));
    } catch {
      /* niente */
    }
    return null;
  }
}

export async function board(limit = 5): Promise<Board | null> {
  try {
    const r = await fetch(`${API}/leaderboard/${GAME}?limit=${limit}&player=${player().id}`);
    if (!r.ok) return null;
    const b = (await r.json()) as Board;
    for (const row of b.rows) row.me = !!b.me && row.tag === b.me.tag;
    return b;
  } catch {
    return null;
  }
}
