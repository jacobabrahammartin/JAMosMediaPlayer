import { bindPlayer, el } from './ui.js';
import { loadCatalog, findMedia, resolveSource } from './media-catalog.js';
//#region Media address resolution
const queryId = new URL(location.href).searchParams.get('v');
const getLibrary = async () => {
    const response = await fetch('./library.json');
    requireValue(response.ok, 'Media library unavailable.');
    const config = await response.json();
    requireValue(Array.isArray(config.videos), 'Invalid media library.');
    return config;
};
const requireValue = (condition, message) => {
    condition || (() => { throw new Error(message); })();
};
const resolveLocal = (path, base) => {
    const target = new URL(path, base);
    requireValue(target.origin === base.origin && target.pathname.startsWith(base.pathname), 'Invalid media path.');
    return target.href;
};
const loadPresentation = async () => {
    const library = await getLibrary();
    const id = queryId ?? library.defaultVideo;
    requireValue(typeof id === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) && id.length <= 100, 'Invalid video identifier.');
    // Legacy IDs keep their authored presentation, fades, poster, and stems.
    // New MP01 publications are catalog-backed without creating a second video player.
    if (!library.videos.some(video => video.id === id)) {
        const catalog = await loadCatalog();
        const item = findMedia(catalog, 'video', id);
        requireValue(item, 'This video is not published. Check the shared link.');
        const source = item.sources.find(value => value.format === 'hls' &&
            (document.createElement('video').canPlayType('application/vnd.apple.mpegurl') || window.Hls?.isSupported()))
            ?? item.sources.find(value => value.format === 'mp4');
        requireValue(source, 'No compatible video source is available.');
        return {schemaVersion: 1, title: item.title, media: resolveSource(source), poster: '',
            visual: {inSeconds:0,outSeconds:0,inCurve:'smoothstep',outCurve:'smoothstep',color:'#000000'},
            audio: {inSeconds:0,outSeconds:0,inCurve:'smoothstep',outCurve:'smoothstep',gain:1}};
    }
    const base = new URL(`./media/${id}/`, location.href);
    const response = await fetch(new URL('presentation.json', base));
    requireValue(response.ok, 'This presentation is unavailable. Check the shared link.');
    const raw = await response.json();
    requireValue(raw.schemaVersion === 1 && typeof raw.title === 'string' && typeof raw.media === 'string' && typeof raw.poster === 'string' && raw.visual && raw.audio, 'Invalid presentation manifest.');
    return { ...raw, media: resolveLocal(raw.media, base), poster: resolveLocal(raw.poster, base),
        stems: raw.stems && { voice: resolveLocal(raw.stems.voice, base), background: resolveLocal(raw.stems.background, base) } };
};
//#endregion
//#region Public playback bootstrap
const start = async () => {
    const config = await loadPresentation();
    document.title = config.title;
    el('title').textContent = config.title;
    const { engine, video } = bindPlayer(config);
    video.setAttribute('aria-label', config.title);
    if (config.poster) video.poster = config.poster;
    engine.load(config.media, new URL(config.media).pathname.endsWith('.m3u8') ? 'hls' : 'file');
    config.stems && void engine.mixer.load(config.stems).then(() => engine.mixer.mode(config.mixMode ?? 'original'));
};
const showFailure = (error) => {
    el('status').textContent = error instanceof Error ? error.message : 'Unable to load presentation.';
    el('title').textContent = 'Presentation unavailable';
    document.title = 'Presentation unavailable | JAMOS Media Player';
};
void start().catch(showFailure);
//#endregion
