# LuminASCII

Turn any photo into a **crystal-clear, living HD ASCII portrait** rendered in real time on HTML5 `<canvas>` — with breathing, wind-swept hair strands, blinking eyes that follow your cursor, interactive ripples, and a live studio control panel.

Built with plain HTML, CSS, and JavaScript. **Zero dependencies, zero build step, and 100% local processing** (your photo never leaves your browser).

## Highlights & Improvements

- **High-Clarity Photographic Output**: Uses a 70-character perceptual density ramp, O(1) integral-image unsharp masking, micro-edge sharpening, true-color preservation, and an adjustable **Photo Clarity Blend** so facial features stay sharp and recognizable.
- **High-Efficiency Canvas Engine**: Replaces per-cell object allocations and heavy CSS blur filters with flat Structure-of-Arrays (`Float32Array` / `Uint8Array`), cached offscreen backdrop & vignette layers, color quantization, and fast dual-pass hardware bilinear bloom.
- **Adaptive Background Removal**: Automatically samples image border colors for clean cutouts on light, dark, or colored backdrops, while preserving delicate flyaway hair strands (`- / | \ ~`).
- **Interactive Studio & Split Compare**: Real-time sliders for character density, clarity blend, sharpness, bloom, color modes (`True Color`, `Vibrant`, `Mono`, `Matrix`, `Amber`), and a draggable **Original vs. ASCII** comparison divider.

## Project Structure

```text
luminascii/
├── index.html             # App entry point and studio UI layout
├── README.md              # Documentation
├── LICENSE                # MIT License
├── .gitignore             # Keeps personal photos & my-portrait.js private
├── css/
│   └── style.css          # Responsive dark/paper glassmorphic UI
├── js/
│   ├── config.js          # Default face/eye/wind coordinates (safe to commit)
│   └── engine.js          # HD ASCII renderer, physics, calibration & controls
└── tools/
    └── embed-photo.js     # Zero-dependency Node.js CLI to embed a local photo
```

## Quick Start

1. Clone or download this repository.
2. Open `index.html` in any modern browser (Chrome, Edge, Firefox, or Safari).
3. Click **Upload Photo** or drag and drop any portrait onto the page.
4. Press **`C`** and click the **left eye**, **right eye**, and **bottom of the chin** to enable blinking and cursor eye-tracking.

## Make a Portrait Permanent (Optional)

To have `index.html` open directly to your portrait without re-uploading it (requires Node.js, no packages):

```bash
node tools/embed-photo.js path/to/your-photo.jpg
```

This creates `js/my-portrait.js`, which is ignored by `.gitignore` so your photo is never accidentally pushed to GitHub. After calibrating with **`C`**, paste the copied `window.LUMINASCII_SETTINGS` block into `js/my-portrait.js`.

## Keyboard Shortcuts

| Key | Action |
|---|---|
| `C` | 3-click calibration (left eye, right eye, chin) |
| `V` | Toggle Original vs. ASCII split comparison |
| `H` | Show / hide the Studio control drawer |
| `T` | Switch between Dark and Paper themes |
| `D` | Toggle debug geometry overlay |
| `R` | Replay the decoding intro reveal |
| `S` | Save current frame as a PNG |
| `E` | Copy `LUMINASCII_SETTINGS` to clipboard |

## Deploying to GitHub Pages

1. Push this repository to GitHub (`js/my-portrait.js` stays excluded by default).
2. Go to **Settings → Pages**, select the `main` branch and `/ (root)` folder, and save.
3. Anyone visiting your page can drag and drop their own photo locally in the browser.

## License

[MIT](LICENSE)
