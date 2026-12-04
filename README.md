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
