import {loadCatalog, resolveSource} from './media-catalog.js';

// #region Single media element and lifecycle
const element = id => document.getElementById(id);
const audio = element('audio'), select = element('track'), status = element('status');
const previous = element('previous'), next = element('next'), direct = element('direct');
const lifetime = new AbortController();
const signal = lifetime.signal;
const base = new URL('./', location.href);
let tracks = [], index = -1;
let epoch = 0;
const report = text => { status.textContent = text; };
const update = () => { previous.disabled = index <= 0; next.disabled = index < 0 || index >= tracks.length - 1; };
const clear = () => { ++epoch; audio.pause(); audio.removeAttribute('src'); audio.load(); direct.hidden = true; };
function activate(i, play) {
    if (!Number.isInteger(i) || i < 0 || i >= tracks.length) return;
    clear();
    const current = epoch;
    const track = tracks[i];
    const url = resolveSource(track.sources[0], base);
    index = i;
    select.value = track.id;
    audio.src = url;
    audio.load();
    direct.href = url;
    direct.hidden = false;
    const historyUrl = new URL(location.href);
    historyUrl.searchParams.set('a', track.id);
    history.replaceState(null, '', historyUrl);
    report(track.title);
    update();
    // A click or a valid ended transition may initiate playback; no boot autoplay.
    if (play) void audio.play().catch(() => {
        if (epoch === current) report('Select Play to begin playback.');
    });
}
select.addEventListener('change', () => activate(tracks.findIndex(x => x.id === select.value), false), {signal});
previous.addEventListener('click', () => activate(index - 1, !audio.paused), {signal});
next.addEventListener('click', () => activate(index + 1, !audio.paused), {signal});
audio.addEventListener('ended', () => {
    if (index < tracks.length - 1) activate(index + 1, true);
    else report('Playlist complete.');
}, {signal});
audio.addEventListener('waiting', () => report('Buffering audio…'), {signal});
audio.addEventListener('playing', () => report(tracks[index]?.title ?? 'Playing'), {signal});
audio.addEventListener('error', () => {
    // Discard teardown events; the current source remains available for manual retry.
    if (audio.getAttribute('src')) report('Audio unavailable. Retry playback or choose another track.');
}, {signal});
window.addEventListener('pagehide', event => {
    if (!event.persisted) { lifetime.abort(); clear(); }
}, {signal});
// #endregion

async function start() {
    const catalog = await loadCatalog(base, signal);
    tracks = catalog.entries.filter(entry => entry.kind === 'audio');
    select.replaceChildren(...tracks.map(track => new Option(track.title, track.id)));
    if (!tracks.length) { report('No audio tracks have been published.'); return; }
    select.disabled = false;
    const requested = new URL(location.href).searchParams.get('a');
    const initial = tracks.findIndex(track => track.id === requested);
    if (requested && initial < 0) {
        report('The requested audio track is not published. Select a track.');
        select.selectedIndex = -1;
        return;
    }
    activate(Math.max(0, initial), false);
}
void start().catch(error => report(error instanceof Error ? error.message : 'Unable to load audio playlist.'));
