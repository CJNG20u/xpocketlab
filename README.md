<p align="center">
  <img src="public/pwa-512x512.png" alt="xPocketLab" width="128" height="128" />
</p>

<h1 align="center">xPocketLab</h1>

<p align="center">
  Your whole streaming lab, in your pocket. A self-hosted streaming app for iPhone and Android. It uses Stremio add-ons, fixes incompatible audio with FFmpeg on your server,
  and syncs profiles, library and watch progress across all your devices.
</p>

---

## Why xPocketLab?

- **Plays on iPhone and Android.** MKV files and AC3 / EAC3 / DTS audio are remuxed on the server (video is copied, only the audio becomes AAC), so they play in the browser's own player with almost no CPU use. iPhones get HLS, Android gets fragmented MP4.
- **Your Stremio add-ons.** Install any add-on by its `manifest.json` URL. All add-on requests go through the server, so mobile browsers never block them with CORS errors.
- **Subtitles that just work.** SRT, VTT, ASS and SSA from OpenSubtitles or any subtitle add-on (gzipped or Latin-1 encoded too) are converted to clean WebVTT. You can also load a subtitle file from your phone.
- **One library, every device.** Profiles, add-ons, library and exact watch positions are stored in `./data/state.json`. Start on your phone, continue on your tablet.
- **Feels native.** Installs to the Home Screen with launch screens and lock-screen controls. Double-tap to seek, auto-play next episode, playback speed, picture-in-picture, and an *Open in external player* button (Outplayer / Infuse / VLC on iOS, any app on Android).

## How to install

Requires Docker with the Compose plugin.

```bash
sudo git clone https://github.com/CJNG20u/xpocketlab.git /opt/xpocketlab
cd /opt/xpocketlab
cp .env.example .env
docker compose up -d
```

Open `http://<server-ip>:3000`, then add it to your Home Screen:

- **iPhone / iPad:** Safari → Share → *Add to Home Screen*
- **Android:** Chrome → ⋮ → *Install app*

Installing as an app needs HTTPS (any reverse proxy or Cloudflare Tunnel works).

**Update**

```bash
cd /opt/xpocketlab
git pull
docker compose pull && docker compose up -d
```

Without a published image, `docker compose up -d --build` builds it locally.

### Configuration (`.env`)

| Variable | Default | What it does |
| --- | --- | --- |
| `HOST_PORT` | `3000` | Port on the host |
| `ALLOW_PRIVATE_NETWORKS` | `false` | Allow add-ons and streams on LAN / localhost addresses |
| `MAX_TRANSCODES` | `4` | Simultaneous FFmpeg jobs |
| `AUDIO_BITRATE` | `192k` | AAC bitrate for converted audio |
| `AUDIO_CHANNELS` | `2` | Downmix to stereo (`0` keeps the original channel count) |
| `HLS_IDLE_TIMEOUT` | `60` | Seconds before an unused iOS session is cleaned up |
| `ALLOW_VIDEO_TRANSCODE` | `false` | Re-encode video codecs that browsers can't decode (uses real CPU) |
| `PROXY_TIMEOUT_MS` | `15000` | Timeout for add-on and subtitle requests |

> The API has no login of its own. If the app is reachable from the internet, put authentication (mTLS, Cloudflare Access, an auth proxy) in front of it.

### API

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | `{ "status": "ok" }` |
| `GET /api/proxy?url=` | Stremio add-on proxy (manifest, catalog, meta, stream, subtitles) |
| `GET /api/remux?url=&t=&audio=` | Fragmented MP4 remux (video copy, audio → AAC) |
| `GET /api/hls/index.m3u8?url=&t=&audio=` | Same as HLS, for Safari |
| `GET /api/probe?url=` | Codecs, audio tracks and duration (ffprobe) |
| `GET /api/stream?url=` | Byte-range passthrough for direct streams |
| `GET /api/subtitles?url=&shift=` | Subtitle → WebVTT |
| `GET/PUT/POST/PATCH/DELETE /api/state/...` | Profiles, add-ons, settings, library, watch progress |

### Development

```bash
npm install
npm run dev     # API + Vite with hot reload on http://localhost:3000 (data in ./data)
npm run build && npm run preview
```

FFmpeg must be installed locally for compatibility mode.

## How to uninstall

```bash
cd /opt/xpocketlab
docker compose down --rmi all
cd / && sudo rm -rf /opt/xpocketlab
```

This deletes `./data` (profiles, library and watch history). Copy `data/state.json` somewhere else first if you want to keep it.
