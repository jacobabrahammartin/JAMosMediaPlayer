import { Engine } from './engine.js';
import { PeekMenu } from './menu.js';
export const el = (id) => document.getElementById(id);
export const format = (v) => `${Math.floor(v / 60)}:${String(Math.floor(v % 60)).padStart(2, '0')}`;
export function bindPlayer(config) {
    const video = el('video'), panel = el('menu'), grip = el('grip'), status = el('status'), play = el('play'), seek = el('seek'), volume = el('volume'), mix = el('mix'), stemStatus = el('stemStatus');
    const root = el('player'), framing = el('framing');
    //#region Aspect-preserving framing
    const publishAspect = () => video.videoWidth > 0 && video.videoHeight > 0 && root.style.setProperty('--media-ratio', String(video.videoWidth / video.videoHeight));
    const setFraming = (mode) => { root.dataset.framing = mode; framing.textContent = mode === 'fit' ? 'Fit' : 'Fill'; framing.setAttribute('aria-pressed', String(mode === 'fill')); };
    setFraming('fit');
    const menu = new PeekMenu(panel, grip, el('surface'));
    const life = new AbortController();
    const signal = life.signal;
    video.addEventListener('loadedmetadata', publishAspect, { signal });
    video.addEventListener('resize', publishAspect, { signal });
    framing.addEventListener('click', () => setFraming(root.dataset.framing === 'fit' ? 'fill' : 'fit'), { signal });
    //#endregion
    const engine = new Engine(video, el('fade'), config, state => { menu.transport(state); play.textContent = state === 'playing' ? 'Pause' : 'Play'; status.textContent = { failed: 'Playback unavailable. Check the media source.', buffering: 'Buffering…' }[state] ?? ''; }, state => { mix.disabled = state !== 'ready'; mix.value = engine.mixer.selected; stemStatus.textContent = { missing: 'Original mix · separate stems not loaded', loading: 'Preparing audio layers…', ready: 'Independent audio layers ready', failed: 'Audio layers unavailable or duration mismatch' }[state] ?? ''; });
    play.addEventListener('click', () => video.paused || video.ended ? engine.play().catch(() => { status.textContent = 'Playback could not start. Try again.'; }) : video.pause(), { signal });
    seek.addEventListener('input', () => { video.currentTime = Number(seek.value); }, { signal });
    volume.addEventListener('input', () => engine.setVolume(Number(volume.value)), { signal });
    mix.addEventListener('change', () => engine.mixer.mode(mix.value), { signal });
    const update = () => { seek.max = String(Number.isFinite(video.duration) ? video.duration : 0); seek.value = String(video.currentTime); el('time').textContent = `${format(video.currentTime)} / ${format(Number(seek.max))}`; };
    ['timeupdate', 'loadedmetadata', 'durationchange', 'seeked'].forEach(e => video.addEventListener(e, update, { signal }));
    el('fullscreen').addEventListener('click', () => { const action = document.fullscreenElement ? document.exitFullscreen?.() : root.requestFullscreen?.(); action?.catch(() => { status.textContent = 'Full-screen permission unavailable.'; }); action === undefined && (status.textContent = 'This browser does not support custom fullscreen. Use the browser’s own full-screen mode.'); }, { signal });
    document.addEventListener('fullscreenchange', () => { el('fullscreen').textContent = document.fullscreenElement ? 'Exit full screen' : 'Full screen'; }, { signal });
    panel.addEventListener('pointerup', e => { const target = e.target; target.matches('button') && target.blur(); }, { signal });
    window.addEventListener('pagehide', e => { !e.persisted && (menu.dispose(), engine.dispose(), life.abort()); }, { signal });
    return { engine, menu, video, status };
}
