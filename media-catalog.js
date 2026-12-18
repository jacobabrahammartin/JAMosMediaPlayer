/**
 * MP02 catalog contract. Runtime ES modules use JSDoc types to match the
 * existing build-free JAMosMediaPlayer deployment; no additional loader.
 * @typedef {'audio'|'video'} MediaKind
 * @typedef {'shared'|'web'|'xr'|'unassigned'} MediaScope
 * @typedef {{format:'mp3'|'mp4'|'hls',path:string,target?:'audio'|'video',bytes?:number,sha256?:string}} MediaSource
 * @typedef {{id:string,kind:MediaKind,title:string,scope:MediaScope,revision:string,sources:MediaSource[],duration?:number,legacy?:boolean}} MediaEntry
 */
export const CATALOG_PATH = 'media-catalog.json';
export const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MEDIA_KINDS = Object.freeze(['video', 'audio']);
// Explicit sibling Pages storage targets; no untrusted URL or origin in a catalog.
export const STORAGE_TARGETS = Object.freeze({
    audio: Object.freeze({repository: 'JAMosMediaAudio'}),
    video: Object.freeze({repository: 'JAMosMediaVideo'})
});
const scopes = new Set(['shared', 'web', 'xr', 'unassigned']);
const formats = {audio: {mp3: '.mp3'}, video: {mp4: '.mp4', hls: '.m3u8'}};
const assert = (condition, message) => { if (!condition) throw new Error(message); };
export const validId = id => typeof id === 'string' && id.length <= 100 && ID_PATTERN.test(id);
export const safePath = value => typeof value === 'string' && /^[A-Za-z0-9._/-]+$/.test(value) && !value.split('/').some(part => !part || part === '.' || part === '..' || part.startsWith('.git'));
export const keyOf = entry => entry.kind + ':' + entry.id;

export function validateEntry(entry) {
    assert(entry && MEDIA_KINDS.includes(entry.kind) && validId(entry.id), 'Invalid media kind or identifier.');
    assert(typeof entry.title === 'string' && entry.title.trim().length > 0 && entry.title.length <= 150, 'Invalid media title.');
    assert(scopes.has(entry.scope), 'Invalid media scope.');
    assert(typeof entry.revision === 'string' && /^[a-zA-Z0-9-]{1,100}$/.test(entry.revision), 'Invalid publication revision.');
    assert(Array.isArray(entry.sources) && entry.sources.length > 0 && entry.sources.length <= 2, 'Invalid media sources.');
    assert(entry.duration === undefined || (Number.isFinite(entry.duration) && entry.duration > 0), 'Invalid media duration.');
    const prefix = entry.legacy === true ? 'media/' + entry.id + '/' : 'streams/' + entry.kind + '/' + entry.id + '/' + entry.revision + '/';
    assert(entry.legacy !== true || entry.kind === 'video', 'Only existing video presentations use legacy paths.');
    const seen = new Set();
    for (const source of entry.sources) {
        const ext = formats[entry.kind][source?.format];
        assert(source.target === undefined || (source.target === entry.kind && entry.legacy !== true && Object.hasOwn(STORAGE_TARGETS, source.target)), 'Invalid media storage target.');
        assert(ext && safePath(source.path) && source.path.startsWith(prefix) && source.path.endsWith(ext), 'Invalid or cross-scope media source path.');
        assert(!seen.has(source.format), 'Duplicate source format.');
        seen.add(source.format);
        const verified = Number.isSafeInteger(source.bytes) && source.bytes > 0 && typeof source.sha256 === 'string' && /^[a-f0-9]{64}$/.test(source.sha256);
        assert(entry.legacy === true ? (source.bytes === undefined && source.sha256 === undefined || verified) : verified, 'Missing or invalid source integrity metadata.');
    }
    return entry;
}

export function validateCatalog(catalog) {
    assert(catalog?.schemaVersion === 1 && Array.isArray(catalog.entries), 'Invalid media catalog.');
    const keys = new Set();
    for (const entry of catalog.entries) {
        validateEntry(entry);
        const key = keyOf(entry);
        assert(!keys.has(key), 'Duplicate media identifier: ' + key);
        keys.add(key);
    }
    return catalog;
}

export function mergeEntry(catalog, entry) {
    validateCatalog(catalog);
    validateEntry(entry);
    const previous = catalog.entries.find(x => keyOf(x) === keyOf(entry));
    assert(!previous || previous.revision !== entry.revision, 'This publication revision already exists.');
    // Existing IDs keep their position in the catalog; source revision changes atomically.
    const entries = previous
        ? catalog.entries.map(x => keyOf(x) === keyOf(entry) ? entry : x)
        : [...catalog.entries, entry];
    return validateCatalog({...catalog, entries});
}

export function resolveSource(source, base = new URL('./', import.meta.url)) {
    assert(safePath(source?.path), 'Unsafe source path.');
    assert(base instanceof URL && base.pathname.endsWith('/'), 'Invalid control-plane base.');
    const target = source.target;
    assert(target === undefined || Object.hasOwn(STORAGE_TARGETS, target), 'Unknown storage target.');
    const root = target === undefined ? base : new URL('../' + STORAGE_TARGETS[target].repository + '/', base);
    assert(root.origin === base.origin, 'Storage must use the configured Pages origin.');
    assert(target === undefined || source.path.startsWith('streams/' + target + '/'), 'Storage kind/path mismatch.');
    const url = new URL(source.path, root);
    assert(url.origin === root.origin && url.pathname.startsWith(root.pathname), 'Source escapes hosting root.');
    return url.href;
}

export async function loadCatalog(base = new URL('./', import.meta.url), signal) {
    const response = await fetch(new URL(CATALOG_PATH, base), {cache: 'no-store', signal});
    assert(response.ok, 'Media catalog unavailable.');
    return validateCatalog(await response.json());
}

export const findMedia = (catalog, kind, id) => validateCatalog(catalog).entries.find(entry => entry.kind === kind && entry.id === id);
