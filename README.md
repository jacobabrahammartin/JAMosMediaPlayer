# JAMosMediaPlayer

A reusable public video presentation player powered by the JAMos Media Engine. One repository hosts the player and independently addressable media assets.

## Release structure

- Shared player: `index.html` and its JavaScript/CSS modules.
- Per-video manifest: `media/<video-id>/presentation.json`.
- Media: HLS playlists, segments, poster images and optional synchronized audio stems in the same directory.
- Library: `library.json`.

First planned release: Polydeck STRATA Presentation.

Share URL after GitHub Pages deployment: https://jacobabrahammartin.github.io/JAMosMediaPlayer/?v=polydeck-strata-presentation

Developer Studio and unpublished source media are maintained separately. Only tested public releases belong here.

**Status:** repository initialized; player and media deployment pending.
