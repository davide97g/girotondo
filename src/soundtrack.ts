import { TRACKS, type Track } from "./tracks";

const AUDIO_URL = "https://cassette.davideghiotto.it/api/shared/songs/";
const LOAD_TIMEOUT = 12_000;

function upperBound(beats: number[], time: number) {
  let lo = 0, hi = beats.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (beats[mid] <= time) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export class Soundtrack {
  private audio = new Audio();
  private track!: Track;
  private active = false;
  private failed = false;
  private lastTime = 0;
  private lastProgress = 0;
  // Orologio liscio: audio.currentTime sul telefono avanza a scatti (anche ogni 100-250 ms), e il gioco andava
  // a strappi, peggio nei livelli veloci. clock avanza col tempo dei frame e si riaggancia piano alla musica
  // solo quando currentTime cambia davvero. È "srotolato": non torna a zero quando il brano riparte.
  private clock = 0;
  private drift = 0;
  private loops = 0;
  private run = 0;

  constructor(muted: boolean) {
    this.audio.loop = true;
    this.audio.preload = "auto";
    this.setMuted(muted);
    this.prepareNext();
    this.audio.addEventListener("error", () => { if (this.active) this.fail(); });
    document.addEventListener("visibilitychange", () => {
      if (!this.active || this.failed) return;
      if (document.hidden) this.audio.pause();
      else this.play();
    });
  }

  get title() { return this.track.title; }
  get status() {
    if (this.failed) return "silent";
    return this.audio.paused || this.audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA
      ? "waiting" : "playing";
  }

  start() {
    this.active = true;
    this.failed = false;
    this.lastTime = 0;
    this.clock = 0;
    this.drift = 0;
    this.loops = 0;
    this.play();
  }

  stop() {
    this.active = false;
    this.run++;
    this.audio.pause();
    this.prepareNext();
  }

  setMuted(muted: boolean) { this.audio.muted = muted; }

  tick(dt: number): { time: number; elapsed: number } | null {
    if (this.failed) return null;
    const time = this.audio.currentTime;
    const now = performance.now();
    const wrapped = time < this.lastTime;
    const delta = wrapped
      ? this.audio.duration - this.lastTime + time
      : time - this.lastTime;
    this.lastTime = time;
    if (wrapped && Number.isFinite(this.audio.duration)) this.loops++;
    const raw = time + this.loops * (Number.isFinite(this.audio.duration) ? this.audio.duration : 0);
    if (delta > 0 || document.hidden) this.lastProgress = now;
    if (now - this.lastProgress > LOAD_TIMEOUT) {
      this.fail();
      return null;
    }
    // Finché la musica non suona davvero (in caricamento, o bloccata come nell'app installata su iPhone) il gioco
    // non resta fermo ad aspettarla: va con l'orologio normale (null) e si riaggancia ai battiti appena parte.
    if (document.hidden || this.status === "waiting") {
      this.clock = raw; this.drift = 0;
      return document.hidden ? { time: raw, elapsed: 0 } : null;
    }
    const before = this.clock;
    this.clock += dt * this.audio.playbackRate;
    if (delta > 0) {
      // currentTime appena aggiornato: è il momento in cui dice il vero. Lo scarto si recupera piano
      // (al massimo ±50% di velocità), così il tempo del gioco non torna mai indietro.
      this.drift = raw - this.clock;
      if (Math.abs(this.drift) > 0.3) { this.clock = raw; this.drift = 0; }
    }
    const fix = Math.max(-dt * 0.5, Math.min(dt * 0.5, this.drift * Math.min(1, dt * 3)));
    this.clock += fix;
    this.drift -= fix;
    const elapsed = Math.max(0, Math.min(this.clock - before, 0.25));
    return { time: this.clock, elapsed };
  }

  pulseAt(time: number) {
    const position = this.position(time);
    const index = upperBound(this.track.beats, position);
    if (index === 0) return 0;
    return Math.max(0, 1 - (position - this.track.beats[index - 1]) / 0.19);
  }

  nearestSubdivision(time: number): number | null {
    const position = this.position(time);
    const index = upperBound(this.track.beats, position);
    if (index === 0 || index === this.track.beats.length) return null;
    const before = this.track.beats[index - 1], after = this.track.beats[index];
    const halfBeat = (after - before) / 2;
    const nearest = before + Math.round((position - before) / halfBeat) * halfBeat;
    return time + nearest - position;
  }

  private prepareNext() {
    const choices = TRACKS.filter((track) => track !== this.track);
    this.track = choices[Math.floor(Math.random() * choices.length)];
    this.audio.src = AUDIO_URL + this.track.token + "/audio";
  }

  private play() {
    const run = ++this.run;
    this.lastProgress = performance.now();
    void this.audio.play().catch(() => {
      if (run === this.run && !document.hidden) this.fail();
    });
  }

  private fail() {
    this.failed = true;
    this.audio.pause();
  }

  private position(time: number) {
    const duration = this.audio.duration;
    return Number.isFinite(duration) && duration > 0 ? ((time % duration) + duration) % duration : time;
  }
}
