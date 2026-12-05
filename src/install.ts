// "Aggiungi alla schermata Home": dall'icona il gioco parte a schermo intero.
// Android/Chrome: bottone che apre subito il prompt (beforeinstallprompt).
// iPhone (Safari e Chrome, stesso motore): nessuna API, solo il suggerimento con i passaggi.
// Si vede solo sui telefoni, nei menu, finché non lo chiudi o il gioco è già installato.

type BIP = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

const KEY = "vg-install-dismissed";
const mobile = matchMedia("(pointer: coarse)").matches || location.search.includes("touch");
const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const installed = () =>
  matchMedia("(display-mode: standalone)").matches ||
  matchMedia("(display-mode: fullscreen)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

let deferred: BIP | null = null;
let wanted = false;
const box = document.createElement("div");
box.className = "install";
box.hidden = true;
document.body.append(box);
box.addEventListener("pointerdown", (e) => e.stopPropagation());

function dismissed() {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

function render() {
  const show = wanted && mobile && !installed() && !dismissed() && (deferred !== null || ios || location.search.includes("install"));
  box.hidden = !show;
  if (!show) return;
  box.replaceChildren();
  const close = document.createElement("button");
  close.className = "install__x";
  close.textContent = "×";
  close.setAttribute("aria-label", "chiudi");
  close.onclick = () => {
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      /* niente */
    }
    render();
  };
  if (deferred) {
    const b = document.createElement("button");
    b.className = "install__go";
    b.textContent = "Installa · gioca a schermo intero";
    b.onclick = async () => {
      const d = deferred;
      if (!d) return;
      deferred = null;
      await d.prompt();
      await d.userChoice.catch(() => null);
      render();
    };
    box.append(b, close);
  } else {
    const p = document.createElement("p");
    p.className = "install__tip";
    p.innerHTML = ios
      ? 'Schermo intero: tocca <b>Condividi</b> <span aria-hidden="true">⬆︎</span> e poi <b>Aggiungi alla schermata Home</b>'
      : "Schermo intero: menu del browser <b>⋮</b> e poi <b>Aggiungi a schermata Home</b>";
    box.append(p, close);
  }
}

addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferred = e as BIP;
  render();
});
addEventListener("appinstalled", () => {
  deferred = null;
  render();
});

/** Mostra il bottone/suggerimento nei menu, lo nasconde in partita. */
export function showInstall(on: boolean) {
  wanted = on;
  render();
}
