const matrix = { original: [1, 0, 0], voice: [0, 1, 0], background: [0, 0, 1], both: [0, 1, 1] };
//#endregion
//#region Media-clock synchronized audio
export class StemMixer {
    video;
    report;
    voice = new Audio();
    background = new Audio();
    #mode = 'original';
    #availability = 'missing';
    #generation = 0;
    #playEpoch = 0;
    #transport = 'held';
    #nodes = [];
    #ctx;
    #urls = [];
    #lifetime = new AbortController();
    constructor(video, report) {
        this.video = video;
        this.report = report;
        [this.voice, this.background].forEach(a => { a.preload = 'auto'; a.crossOrigin = 'anonymous'; });
        const signal = this.#lifetime.signal;
        ['pause', 'waiting', 'seeking', 'ended', 'emptied'].forEach(e => video.addEventListener(e, () => { this.#transport = 'held'; this.pause(); }, { signal }));
        ['playing', 'seeked'].forEach(e => video.addEventListener(e, () => { this.#transport = video.paused ? 'held' : 'running'; this.sync(true); }, { signal }));
        video.addEventListener('ratechange', () => this.sync(true), { signal });
        video.addEventListener('timeupdate', () => this.sync(), { signal });
    }
    connect(ctx, output) { this.#ctx = ctx; this.#nodes = [this.video, this.voice, this.background].map((a, i) => { const g = ctx.createGain(); g.gain.value = matrix[this.#mode][i]; ctx.createMediaElementSource(a).connect(g); g.connect(output); return g; }); this.#publish(); }
    #publish() { const values = matrix[this.#mode]; this.#nodes.forEach((n, i) => { n.gain.setTargetAtTime(values[i], this.#ctx?.currentTime ?? 0, .012); }); this.report(this.#availability); }
    mode(mode) { ++this.#playEpoch; this.#mode = this.#availability === 'ready' ? mode : 'original'; this.#publish(); this.sync(true); }
    get selected() { return this.#mode; }
    get availability() { return this.#availability; }
    async load(stems) {
        const generation = ++this.#generation;
        this.pause();
        this.#mode = 'original';
        this.#availability = 'loading';
        this.#publish();
        this.#urls.forEach(u => URL.revokeObjectURL(u));
        this.#urls = [stems.voice, stems.background].filter(u => u.startsWith('blob:'));
        const prepare = (a, url) => new Promise((resolve, reject) => { const cleanup = () => { clearTimeout(timer); a.removeEventListener('loadedmetadata', ok); a.removeEventListener('error', fail); }; const ok = () => { cleanup(); resolve(); }; const fail = () => { cleanup(); reject(Error('Stem unavailable')); }; const timer = setTimeout(fail, 15000); a.addEventListener('loadedmetadata', ok, { once: true }); a.addEventListener('error', fail, { once: true }); a.src = url; a.load(); });
        try {
            await Promise.all([prepare(this.voice, stems.voice), prepare(this.background, stems.background)]);
            generation === this.#generation && (this.#availability = [this.voice, this.background].every(a => Number.isFinite(a.duration) && (!Number.isFinite(this.video.duration) || Math.abs(a.duration - this.video.duration) < 2)) ? 'ready' : 'failed', this.#publish());
        }
        catch {
            generation === this.#generation && (this.#availability = 'failed', this.#publish());
        }
    }
    reset() { ++this.#generation; this.pause(); this.#mode = 'original'; this.#availability = 'missing'; this.#urls.forEach(u => URL.revokeObjectURL(u)); this.#urls = []; [this.voice, this.background].forEach(a => { a.removeAttribute('src'); a.load(); }); this.#publish(); }
    pause() { ++this.#playEpoch; [this.voice, this.background].forEach(a => a.pause()); }
    sync(force = false) { const epoch = this.#playEpoch; this.#availability === 'ready' && [this.voice, this.background].forEach(a => { const t = Math.min(this.video.currentTime, Math.max(0, a.duration - .001)); (force || Math.abs(a.currentTime - t) > .15) && (a.currentTime = t); a.playbackRate !== this.video.playbackRate && (a.playbackRate = this.video.playbackRate); this.#transport === 'held' || this.video.paused || this.video.seeking || this.video.readyState < 3 || this.#mode === 'original' ? a.pause() : a.paused && void a.play().catch(error => { epoch === this.#playEpoch && this.#transport === 'running' && !this.video.paused && error?.name !== 'AbortError' && (this.#mode = 'original', this.#publish(), this.pause()); }); }); }
    unlock() { this.sync(true); }
    dispose() { this.reset(); this.#lifetime.abort(); }
}
//#endregion
