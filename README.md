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

## MP02 — independent media storage and migration (0.6.0)

The original player and publisher are retained. Open **[Dedicated media storage](storage.html)** from the existing developer workspace.

### One-time initialization and automated transfer

The new manager creates only the two named, **public storage-only** repositories
`JAMosMediaAudio` and `JAMosMediaVideo` under the same owner. A short-lived
GitHub token is entered locally in the live publisher. For fine-grained tokens,
the relevant rights are Administration/repository creation, Contents,
Workflows, Actions, and Pages write; the token must be permitted to create and
access the new repositories, and update the central catalog. A classic
`repo` and `workflow` token is an alternative. Revoke temporary tokens after use.
No token is saved in source, GitHub Actions, browser storage, or public requests.

1. Select **Initialize & migrate both libraries**. The manager creates or
   resumes only matching storage repositories, installs a manifest, a pinned
   source inventory and GitHub Actions workflow, and enables workflow-based
   Pages. It refuses nonempty unmarked repositories and existing incompatible
   Pages settings. It dispatches the two migration jobs.
2. GitHub Actions fetches the 36 current MP3/MP4 files directly from the pinned
   JamOS source commit, validates exact Git SHA-1 object identity, file length,
   and known SHA-256 hashes, checks codec/duration and a short decode using
   ffprobe/ffmpeg, retains immutable copies in its own repository, and deploys
   a dedicated Pages artifact. The phone does not download or upload the
   entire media collection. Each target has an independent 950 MB budget.
3. Wait for both jobs to succeed, then select **Verify & register hosted assets**.
   Both manifest inventories and both first/last byte ranges for every file
   must verify before the central catalog is committed. The catalog does not
   advertise unverified migration assets. The existing Start pilot is promoted
   only upon a matching SHA-256; its prior direct URL remains present.
4. Select **Refresh public links** after the central Pages deployment. Every
   registered item has a distinct direct stream address and individual player
   URL. The list includes the original local path and consumer scope, forming
   the integration contract for MP03.

The pinned inventory contains 23 videos (760,114,133 bytes) and 13 audio files
(152,108,975 bytes). The four absent, referenced audio tracks remain pending
until their original files are available. Main-section videos and the existing
music playlist are shared; subsection videos remain Web-scoped because the
current XR subsection uses a separate proxy contract. XR Gateway background
music remains XR-only. The dual-use boot tone is hosted for its music use but
must also stay bundled for startup. System sound effects, proxies, icons,
box art, artwork, all source JamOS files and existing deployments remain
unchanged. No source deletion or Web/XR resolver change happens in MP02.

Individual media IDs and player links are stable; direct stream addresses
include immutable content revisions. Revisions remain available unless retired
in a future approved cleanup. The original progressive files are preserved
byte-for-byte; HLS packaging for future variants remains available in the
MP01 tools. Long absent tracks and future new media intake to the dedicated
targets are follow-up work. Catalog registration verifies delivery and seek
range responses, not headset playback or complete network download hashes.
The storage runner validates SHA-256 before deployment.

### MP02 tests

```sh
node --test tests/catalog.test.mjs tests/storage.test.mjs tests/publisher.test.mjs
python -m unittest discover -s tests -p 'test_*.py'
```

Tests cover the pinned inventory, unique direct/player URLs, manifest and
scope validation, traversal rejection, compatibility with the old catalog,
two actual byte-range responses (mock HTTP), bootstrap and registration
transactions (mock GitHub), media copy and artifact staging (real ffmpeg and
byte fingerprints), corruption rejection, repeat migration, and the actual
MP01 audio source fingerprint. Live provisioning requires the user's GitHub
token in the publisher and is not yet exercised by these offline tests.
