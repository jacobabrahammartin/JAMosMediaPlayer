import { StemMixer } from './mixer.js';
const curves = { linear: x => x, smoothstep: x => x * x * (3 - 2 * x), sine: x => Math.sin(x * Math.PI / 2) };
const clamp = (x) => Math.min(1, Math.max(0, x));
export const envelope = (t, d, f) => Math.min(curves[f.inCurve](clamp(t / (f.inSeconds || Number.EPSILON) + Number(f.inSeconds === 0))), curves[f.outCurve](clamp((d - t) / (f.outSeconds || Number.EPSILON) + Number(f.outSeconds === 0))));
const transitions = { loadstart: 'loading', loadedmetadata: 'ready', playing: 'playing', pause: 'paused', waiting: 'buffering', seeking: 'seeking', seeked: 'paused', ended: 'ended', error: 'failed', dispose: 'disposed' };
//#endregion
//#region Playback engine
export class Engine {
    video;
    overlay;
    config;
    report;
    #state = 'idle';
    #frame = null;
    #epoch = 0;
    #hls;
    #url;
    #ctx;
    #gain;
    #lifetime = new AbortController();
    #volume = 1;
    mixer;
    constructor(video, overlay, config, report, stemReport = () => { }) {
        this.video = video;
        this.overlay = overlay;
        this.config = config;
        this.report = report;
        this.mixer = new StemMixer(video, stemReport);
        const signals = Object.keys(transitions).filter(s => s !== 'dispose');
        signals.forEach(s => video.addEventListener(s, () => this.#dispatch(s), { signal: this.#lifetime.signal }));
        ['timeupdate', 'durationchange', 'ratechange'].forEach(s => video.addEventListener(s, () => this.render(), { signal: this.#lifetime.signal }));
        this.render();
    }
    #dispatch(s) {
        this.#state = s === 'seeked' && !this.video.paused ? 'playing' : transitions[s];
        this.report(this.#state);
        this.render();
        this.#cancel();
        this.#state === 'playing' && this.#schedule();
    }
    #cancel() { this.#epoch++; this.#frame !== null && this.#cancelFrame(this.#frame); this.#frame = null; }
    #cancelFrame(id) { return typeof this.video.cancelVideoFrameCallback === 'function' ? this.video.cancelVideoFrameCallback(id) : cancelAnimationFrame(id); }
    #schedule() { const epoch = this.#epoch; const cb = () => { this.#frame = null; epoch === this.#epoch && this.#state === 'playing' && (this.render(), this.#schedule()); }; this.#frame = typeof this.video.requestVideoFrameCallback === 'function' ? this.video.requestVideoFrameCallback(cb) : requestAnimationFrame(cb); }
    render() { const d = Number.isFinite(this.video.duration) ? this.video.duration : 0; const t = this.video.currentTime; this.overlay.style.background = this.config.visual.color; this.overlay.style.opacity = String(1 - envelope(t, d, this.config.visual)); const gain = envelope(t, d, this.config.audio) * this.config.audio.gain * this.#volume; this.#gain?.gain.setTargetAtTime(gain, this.#ctx?.currentTime ?? 0, 0.008); }
    configure(c) { this.config = c; this.render(); }
    setVolume(v) { this.#volume = clamp(v); this.render(); }
    async play() { this.#ctx ??= new AudioContext(); this.#gain ??= this.#createGain(this.#ctx); await Promise.all([this.#ctx.resume(), this.video.play()]); this.mixer.unlock(); }
    #createGain(ctx) { const gain = ctx.createGain(); this.mixer.connect(ctx, gain); gain.connect(ctx.destination); return gain; }
    load(url, kind = 'hls') {
        this.#cancel();
        this.video.pause();
        this.mixer.reset();
        this.#hls?.destroy();
        this.#hls = undefined;
        this.#url && URL.revokeObjectURL(this.#url);
        this.#url = url.startsWith('blob:') ? url : undefined;
        const Hls = window.Hls;
        const strategy = kind === 'file' || this.video.canPlayType('application/vnd.apple.mpegurl') ? 'native' : Hls?.isSupported() ? 'mse' : 'unsupported';
        const handlers = { native: () => { this.video.src = url; this.video.load(); }, mse: () => { const h = new Hls(); this.#hls = h; h.on(Hls.Events.ERROR, (_e, d) => { d.fatal && this.#dispatch('error'); }); h.loadSource(url); h.attachMedia(this.video); }, unsupported: () => this.#dispatch('error') };
        handlers[strategy]();
    }
    dispose() { this.mixer.dispose(); this.#cancel(); this.video.pause(); this.#hls?.destroy(); this.#lifetime.abort(); this.#url && URL.revokeObjectURL(this.#url); void this.#ctx?.close(); this.#dispatch('dispose'); }
}
//#endregion
