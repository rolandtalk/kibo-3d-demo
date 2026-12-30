# Kibo-RPC 7th Int-Ball2 3D 飛行模擬展示

永慶高中 大數據分析課程 — 太空站機器人飛行模擬（KIBO-RPC 315 場模擬紀錄分析）互動式 3D 網頁展示。

- **Live URL:** https://kibo.usdollar.win
- **Host:** `ropitwo` (Cloudflare Tunnel · `127.0.0.1:18796`)
- **Repository:** https://github.com/rolandtalk/kibo-3d-demo
- **Chat ID:** `dabcdc6f-4e97-4412-b0fd-d2e665a93d5b`
- **Inspired by:** 永慶高中 高二義 第四組
- **Original KIBO-RPC Site:** https://jaxa.krpc.jp/download
- **Poster PDF:** [`assets/docs/yongqing-kibo-poster.pdf`](assets/docs/yongqing-kibo-poster.pdf)

## Features
- Official Kibo-RPC 7th ROS coordinate system, `SafeArea` bounds (`0.2–7.0m × -0.8–0.85m × 0–1.68m`), and all 12 AR markers (`assets/area_config.json` + `assets/textures/ARmarker1.png`–`ARmarker12.png`).
- Concentric scoring rings (`0.1m`, `0.2m`, `0.3m`) and cutaway Kibo cabin with Airlock hatch & Bay 0 docking station.
- Stylized Int-Ball2 free-flyer with 6-DOF look-at scanning orientation and scenario presets matching the poster:
  - **第 253 場** — `10 / 10` checkpoints, `139s`
  - **第 61 場** — `4 / 10` checkpoints, `127s`
  - **第 301 場** & **第 308 場** — KNN prediction `< 5s` error scenarios
- Built-in **備註與部署資訊** modal panel button in the main UI.

> Note: Flight trajectories are illustrative routes reconstructed to match the poster's checkpoint counts and durations; AR marker poses, textures, and `SafeArea` geometry come directly from the official `krpc7th-simulator.tar.gz`.

## Local Run
```bash
python3 -m http.server 8088
```
Open `http://localhost:8088`.
