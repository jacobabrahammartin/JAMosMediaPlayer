# JAMosMediaPlayer V0.4 — verified publishing workflow

## Initial deployment (one repository, one shared player)
1. On GitHub, create a short-lived fine-grained personal access token for only `jacobabrahammartin/JAMosMediaPlayer`, with repository Contents read/write. Never paste a token in chat, a manifest, source code or an issue.
2. Open `JAMosMediaPlayer-V0.4-Standalone-Publisher.html` in desktop Chrome/Edge or another current browser supporting DecompressionStream('deflate-raw'). If the browser blocks file:// or clipboard, serve the file from localhost with `python -m http.server 8000` in its directory and open the local URL. The publisher needs internet access.
3. Paste token locally and verify repository access. Select Complete platform release ZIP, select `JAMosMediaPlayer-V0.4-GitHub-Pages.zip` without extracting, and validate/publish. The publisher stages Git blobs, creates a tree and commit, then advances main non-forcibly once. The large video is already segmented into 49 HLS files. Do not close the tab during upload. Or manually upload the extracted release through GitHub (keep folder paths intact).
4. In the repository's GitHub Pages settings, set Deploy from a branch → main → / (root) and Save. This is a one-time action.
5. After Pages deploys, select Check hosted presentation. The publisher checks the requested root URL, version, library, manifest, player dependencies, poster, media playlist and segment availability. Copy is disabled on any failed check. Open and play the link before sharing; asset checks are not end-to-end playback tests. Revoke the temporary token when finished.

Intended URLs (not live until deployment):
- Player: https://jacobabrahammartin.github.io/JAMosMediaPlayer/
- Developer publisher: https://jacobabrahammartin.github.io/JAMosMediaPlayer/developer.html
- First video: https://jacobabrahammartin.github.io/JAMosMediaPlayer/?v=polydeck-strata-presentation

## Later videos
For a compatible H.264/AAC MP4 up to 64 MiB, choose Single MP4, set title, unique ID and independent fade durations; publish in one commit. Existing player files are unchanged. For larger videos, use the Python preparation tool on a local checkout and package the resulting directory using `python pack_media.py /path/to/site/media/my-video my-video.zip`, then choose Prepared HLS media ZIP. No token is used by the offline encoder. Original content and existing published IDs are not intentionally overwritten. The public source and media are visible to anyone; the developer page is also public but no credentials are embedded. A truly private developer interface would require a separate authenticated host. Prefer the local publisher for token entry, because public Pages source can change. Do not publish confidential employer materials without permission.

The full-release ZIP is reserved for milestones, not ordinary media publication. It must contain all existing media (except generated publication markers) to avoid dropping entries. GitHub Pages has hosting/bandwidth limits; long 4K sources or growing libraries may need separate storage. No 4K enhancement or actual production stem extraction is introduced in V0.4. Existing V0.3 standalone Studio/player remain compatible for local editing. The HLS player uses pinned external HLS.js for non-native HLS browsers. Browser publishing has not been tested against the live GitHub API; test results use simulated GitHub and Pages responses. The full production ZIP was parsed and CRC-verified in Chromium.

## MP01 — dual media publishing foundation (0.5.0)

The existing video library and public presentation URLs are unchanged. New MP01 media uses an independent, typed-in-JSDoc catalog, `media-catalog.json`, with immutable revisioned paths in `streams/video/` and `streams/audio/`. Existing presentation entries retain their original URLs and remain registered in the catalog. The new simple audio playlist lives at `audio.html`; use `audio.html?a=<id>` for a specific track. A new catalog-backed video opens in the existing custom video player at `?v=<id>`.

### Publish from the browser

Open `developer.html` and verify access using a short-lived repository-scoped token entered locally. Choose **Single MP3** (up to 90 MiB) or **MP01 verified video / audio package ZIP**. Existing MP4 and legacy HLS presentation modes remain available. Media scope is metadata, not a directory migration. The publisher verifies binary Git hashes, validates the prospective Git tree, checks the 950 MB publication budget, and updates main without forcing. Run **Check hosted media** after Pages deploys. Direct-file delivery requires an actual byte-range response before the share link is enabled; HLS checks require complete VOD manifests and available segments. This is an availability check, not a physical-device playback certification.

### Prepare or publish offline (Python 3.11+, ffmpeg and ffprobe)

```bash
python tools/media_pipeline.py prepare song.mp3 song.zip --kind audio --id song --title "Song" --scope shared
python tools/media_pipeline.py prepare video.mp4 video.zip --kind video --id video --title "Project video" --scope web --mode hls --heights 360 720
python tools/media_pipeline.py verify song.zip
```

Import a prepared ZIP in the browser. For larger byte-identical MP3s, a desktop clone with normal Git credential configuration can publish without browser payload limits:

```bash
python tools/media_pipeline.py publish song.zip --repo /path/to/JAMosMediaPlayer --branch main --push
```

Without `--push`, the tool makes a local commit only. The checkout must be clean and on the intended branch. A non-forced push rejects concurrent changes; a failed push leaves a local commit to review. Original audio is copied verbatim, never transcoded automatically. Original MP4 mode accepts H.264; use explicit HLS mode for compatibility and selectable variants. No master is deleted or replaced. Repository and artifact limits remain finite; separate storage targets may be introduced in a later pass. Old immutable revisions remain until an explicit, verified retirement pass.

### Tests

```bash
node --test tests/catalog.test.mjs tests/publisher.test.mjs
python -m unittest discover -s tests -p 'test_*.py'
```

MP01 is a foundation, not the JamOS Web/XR resolver integration. No system sounds, image assets, project metadata, local fallbacks, proxy behavior or JamOS application files have been migrated.

Browser package import is capped at 250 MiB uncompressed, 500 entries and 90 MiB per file; use the desktop Git publisher for a larger validated package. The Python Git publisher packages under the same site budget, preserves original bytes and supports up to 5,000 ZIP entries.
