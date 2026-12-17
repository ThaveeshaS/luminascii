(() => {
      "use strict";

      // ---------- Portrait Configuration (from js/config.js or js/my-portrait.js) ----------
      const DEFAULT_SETTINGS = window.LUMINASCII_SETTINGS || {
        eyes: [],
        face: { x: 0.5, y: 0.36, w: 0.19, h: 0.22 },
        wind: { x: 1, y: -0.18 },
        body: []
      };

      // ---------- Character Ramps (Light -> Dense, perceptual density order) ----------
      const RAMPS = {
        hd: " .'`^\",:;Il!i><~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$",
        classic: "  .:-~=+*?!7%8@0",
        blocks: " ░▒▓█",
        minimal: " .:-=+*#%@"
      };
      const BG_RAMP = " .,:;~-";
      const SCRAMBLE = "!<>-_\\/[]{}=+*^?#%@$&01";
      const FONT = "'JetBrains Mono', 'SF Mono', 'Courier New', ui-monospace, Menlo, monospace";
      const CHAR_ASPECT = 0.58;
      const REVEAL_SECONDS = 1.6;

      const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

      // ---------- Safe Storage ----------
      const storage = {
        get(k, fallback) {
          try { return localStorage.getItem(k) || fallback; } catch { return fallback; }
        },
        set(k, v) {
          try { localStorage.setItem(k, v); } catch {}
        }
      };

      // ---------- Runtime State ----------
      const state = {
        charSize: 6.8,
        clarityBlend: 0.30,
        sharpness: 1.4,
        bloom: 0.20,
        rampKey: "hd",
        colorMode: "true",      // true | vibrant | mono | matrix | amber
        bgMode: "auto",         // auto | light | dark | none
        bgThresh: 34,
        motionScale: reduceMotion ? 0.25 : 1.0,
        theme: storage.get("ascii-hd-theme", "dark"),
        debug: false,
        compare: false,
        compareX: 0.5
      };

      let settings = cloneSettings(DEFAULT_SETTINGS);
      let image = null;
      let startTime = performance.now();
      let isVisible = true;
      let rafId = null;

      // Grid & Layout
      let cols = 0, rows = 0, cellW = 0, cellH = 0, offsetX = 0, offsetY = 0;
      let stage = { x: 0, y: 0, w: 0, h: 0 };
      let mouseRadius = 180;

      // Structure-of-Arrays (SoA) for zero-GC 60fps rendering
      let cellCount = 0;
      let cCol, cRow, cLum, cFade, cHair, cBody, cDelay, cSeed, cSPhase, cSSpeed, cSAmp, cR, cG, cB;
      let cCh = [];       // precomputed character string
      let cColor = [];    // precomputed CSS color string
      let cWisp = [];     // flyaway char or ""
      let cEyeIdx;        // -1 or index into eyeCells
      let gridIdx;        // Int32Array(rows * cols) -> cell index or -1
      let eyes = [];
      let eyeCellData = []; // { u, v, lidIdx }

      // Cached Offscreen Canvases (Efficiency!)
      const canvas = document.getElementById("portrait");
      const ctx = canvas.getContext("2d", { alpha: false });
      const maskedPhotoCanvas = document.createElement("canvas");
      const maskedPhotoCtx = maskedPhotoCanvas.getContext("2d");
      const bloomSmall = document.createElement("canvas");
      const bloomSmallCtx = bloomSmall.getContext("2d");
      const bloomTiny = document.createElement("canvas");
      const bloomTinyCtx = bloomTiny.getContext("2d");
      const vignetteCanvas = document.createElement("canvas");
      const vignetteCtx = vignetteCanvas.getContext("2d");
      const bgCanvas = document.createElement("canvas");
      const bgCtx = bgCanvas.getContext("2d");
      let frameTick = 0;
      let grainPattern = null;

      // Backdrop grid
      let bg = { cols: 0, rows: 0, w: 0, h: 0, skip: null };

      // Interactive pointer, gaze, ripples, dust
      const mouse = { x: 0, y: 0, sx: 0, sy: 0, active: false, presence: 0 };
      const gaze = { x: 0, y: 0 };
      const ripples = [];
      const dust = Array.from({ length: 75 }, () => ({
        x: Math.random(), y: Math.random(), s: 0.25 + Math.random() * 0.85, p: Math.random() * 6.283
      }));

      // Calibration state
      let calib = null;
      const CALIB_STEPS = [
        "the centre of the eye on the <b>left</b> of the screen",
        "the centre of the eye on the <b>right</b> of the screen",
        "the <b>bottom of the chin</b>"
      ];

      // FPS counter
      let fpsFrames = 0, fpsLast = performance.now(), fpsValue = 60;

      // ---------- Helpers ----------
      function cloneSettings(s) {
        return JSON.parse(JSON.stringify(s));
      }
      const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
      const smooth = (a, b, x) => {
        const t = clamp((x - a) / (b - a), 0, 1);
        return t * t * (3 - 2 * t);
      };
      const easeOut = (x) => 1 - Math.pow(1 - clamp(x, 0, 1), 3);
      const hash = (a, b, c = 0) => {
        const s = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453;
        return s - Math.floor(s);
      };
      function pointInPoly(x, y, poly) {
        let inside = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
          const xi = poly[i][0], yi = poly[i][1], xj = poly[j][0], yj = poly[j][1];
          if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
        }
        return inside;
      }

      // ---------- Cached Grain & Vignette ----------
      function buildGrain() {
        const gCan = document.createElement("canvas");
        gCan.width = gCan.height = 144;
        const gCtx = gCan.getContext("2d");
        const img = gCtx.createImageData(144, 144);
        const d = img.data;
        for (let i = 0; i < d.length; i += 4) {
          const v = (Math.random() * 255) | 0;
          d[i] = d[i + 1] = d[i + 2] = v;
          d[i + 3] = 255;
        }
        gCtx.putImageData(img, 0, 0);
        grainPattern = ctx.createPattern(gCan, "repeat");
      }

      function buildVignette(W, H) {
        vignetteCanvas.width = Math.max(1, W);
        vignetteCanvas.height = Math.max(1, H);
        bgCanvas.width = Math.max(1, W);
        bgCanvas.height = Math.max(1, H);
        vignetteCtx.clearRect(0, 0, W, H);
        const dark = state.theme === "dark";
        const cx = W * 0.5, cy = H * 0.5;
        const vig = vignetteCtx.createRadialGradient(cx, cy, Math.min(W, H) * 0.36, cx, cy, Math.max(W, H) * 0.72);
        vig.addColorStop(0, "rgba(0,0,0,0)");
        vig.addColorStop(1, dark ? "rgba(0,0,0,0.62)" : "rgba(0,0,0,0.20)");
        vignetteCtx.fillStyle = vig;
        vignetteCtx.fillRect(0, 0, W, H);
      }

      // ---------- Build Portrait Grid (O(N) Integral Image + Smart BG Removal) ----------
      function build() {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const W = window.innerWidth, H = window.innerHeight;
        canvas.width = Math.max(1, Math.round(W * dpr));
        canvas.height = Math.max(1, Math.round(H * dpr));
        canvas.style.width = W + "px";
        canvas.style.height = H + "px";
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        stage = { x: 0, y: 0, w: W, h: H };
        buildVignette(W, H);
        if (!image) return;

        const imgAspect = image.width / image.height;
        // Frame portrait cleanly inside viewport with breathing room for topbar
        const isMobile = W <= 680;
        const portraitH = W >= H
          ? Math.min(H * (isMobile ? 0.96 : 1.04), (W * (isMobile ? 0.96 : 0.88)) / imgAspect)
          : Math.min(H * (isMobile ? 0.82 : 0.86), (W * (isMobile ? 0.98 : 0.94)) / imgAspect);
        rows = clamp(Math.round(portraitH / state.charSize), 48, 210);
        cols = Math.max(24, Math.round((rows * imgAspect) / CHAR_ASPECT));
        cellH = portraitH / rows;
        cellW = cellH * CHAR_ASPECT;
        offsetX = (W - cols * cellW) * 0.5;
        offsetY = W >= H ? Math.max(24, (H - rows * cellH) * 0.45) : (H - rows * cellH) * 0.5;
        mouseRadius = Math.max(100, H * 0.16);

        // Downsample photo to 1 pixel per character cell
        const off = document.createElement("canvas");
        off.width = cols;
        off.height = rows;
        const octx = off.getContext("2d", { willReadFrequently: true });
        octx.imageSmoothingEnabled = true;
        octx.imageSmoothingQuality = "high";
        octx.drawImage(image, 0, 0, cols, rows);
        const px = octx.getImageData(0, 0, cols, rows).data;

        const N = cols * rows;
        const lumArr = new Float32Array(N);
        for (let i = 0; i < N; i++) {
          const j = i * 4;
          lumArr[i] = (0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2]) / 255;
        }

        // O(N) Summed-Area Table (Integral Image) for fast local contrast / unsharp mask
        const satW = cols + 1;
        const sat = new Float64Array(satW * (rows + 1));
        for (let r = 0; r < rows; r++) {
          let rowSum = 0;
          const base = (r + 1) * satW;
          const prev = r * satW;
          for (let c = 0; c < cols; c++) {
            rowSum += lumArr[r * cols + c];
            sat[base + c + 1] = sat[prev + c + 1] + rowSum;
          }
        }
        const localMean = (c, r) => {
          const x0 = Math.max(0, c - 3), x1 = Math.min(cols - 1, c + 3);
          const y0 = Math.max(0, r - 2), y1 = Math.min(rows - 1, r + 2);
          const sum = sat[(y1 + 1) * satW + (x1 + 1)]
                    - sat[y0 * satW + (x1 + 1)]
                    - sat[(y1 + 1) * satW + x0]
                    + sat[y0 * satW + x0];
          return sum / ((x1 - x0 + 1) * (y1 - y0 + 1));
        };

        // Smart Adaptive Background Mask (Flood Fill from Border)
        const bgMask = new Uint8Array(N);
        if (state.bgMode !== "none") {
          let refR = 245, refG = 245, refB = 245;
          if (state.bgMode === "auto") {
            // Sample top/left/right border pixels to detect backdrop color
            const samplesR = [], samplesG = [], samplesB = [];
            for (let c = 0; c < cols; c += 2) {
              const j = c * 4;
              if (px[j + 3] > 200) { samplesR.push(px[j]); samplesG.push(px[j + 1]); samplesB.push(px[j + 2]); }
            }
            for (let r = 0; r < Math.floor(rows * 0.65); r += 2) {
              const jl = (r * cols) * 4;
              const jr = (r * cols + cols - 1) * 4;
              if (px[jl + 3] > 200) { samplesR.push(px[jl]); samplesG.push(px[jl + 1]); samplesB.push(px[jl + 2]); }
              if (px[jr + 3] > 200) { samplesR.push(px[jr]); samplesG.push(px[jr + 1]); samplesB.push(px[jr + 2]); }
            }
            if (samplesR.length) {
              samplesR.sort((a, b) => a - b);
              samplesG.sort((a, b) => a - b);
              samplesB.sort((a, b) => a - b);
              const mid = (samplesR.length / 2) | 0;
              refR = samplesR[mid]; refG = samplesG[mid]; refB = samplesB[mid];
            }
          } else if (state.bgMode === "dark") {
            refR = 12; refG = 12; refB = 14;
          }

          const thresh2 = state.bgThresh * state.bgThresh * 2.2;
          const isBg = (c, r) => {
            const j = (r * cols + c) * 4;
            if (px[j + 3] < 190) return true;
            if (state.bgMode === "light") {
              const satC = Math.max(px[j], px[j + 1], px[j + 2]) - Math.min(px[j], px[j + 1], px[j + 2]);
              return lumArr[r * cols + c] > (1 - state.bgThresh / 140) && satC < state.bgThresh * 1.1;
            }
            const dr = px[j] - refR, dg = px[j + 1] - refG, db = px[j + 2] - refB;
            return (dr * dr + dg * dg + db * db) <= thresh2;
          };

          const stack = new Int32Array(N * 2);
          let sp = 0;
          const push = (c, r) => { stack[sp++] = c; stack[sp++] = r; };
          for (let c = 0; c < cols; c++) { push(c, 0); push(c, rows - 1); }
          for (let r = 0; r < rows; r++) { push(0, r); push(cols - 1, r); }

          while (sp > 0) {
            const r = stack[--sp], c = stack[--sp];
            if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
            const idx = r * cols + c;
            if (bgMask[idx] || !isBg(c, r)) continue;
            bgMask[idx] = 1;
            if (c + 1 < cols) push(c + 1, r);
            if (c - 1 >= 0) push(c - 1, r);
            if (r + 1 < rows) push(c, r + 1);
            if (r - 1 >= 0) push(c, r - 1);
          }
        }

        const bgAt = (c, r) => (c < 0 || r < 0 || c >= cols || r >= rows ? false : bgMask[r * cols + c] === 1);

        // Compute BFS Edge Feather Distance Field
        const FEATHER = Math.max(3, Math.round(42 / cellH));
        const dist = new Float32Array(N).fill(FEATHER);
        const queue = new Int32Array(N);
        let qHead = 0, qTail = 0;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const i = r * cols + c;
            if (bgMask[i]) {
              dist[i] = 0;
              queue[qTail++] = i;
            } else {
              const edge = Math.min(c + 1, cols - c, r + 1, rows - r);
              if (edge < FEATHER) {
                dist[i] = edge;
                queue[qTail++] = i;
              }
            }
          }
        }
        while (qHead < qTail) {
          const i = queue[qHead++];
          const d = dist[i] + 1;
          if (d >= FEATHER) continue;
          const c = i % cols, r = (i / cols) | 0;
          if (c > 0 && dist[i - 1] > d) { dist[i - 1] = d; queue[qTail++] = i - 1; }
          if (c < cols - 1 && dist[i + 1] > d) { dist[i + 1] = d; queue[qTail++] = i + 1; }
          if (r > 0 && dist[i - cols] > d) { dist[i - cols] = d; queue[qTail++] = i - cols; }
          if (r < rows - 1 && dist[i + cols] > d) { dist[i + cols] = d; queue[qTail++] = i + cols; }
        }

        // Build Crisp Masked Photo Underlay for Photo Clarity Blend
        buildMaskedPhoto(bgMask, dist, FEATHER);

        // Collect primary portrait cells
        const face = settings.face || { x: 0.5, y: 0.36, w: 0.19, h: 0.22 };
        const fcx = face.x * cols, fcy = face.y * rows;
        const bodyPolys = settings.body || [];

        const temp = [];
        gridIdx = new Int32Array(N).fill(-1);

        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const idx = r * cols + c;
            if (bgAt(c, r)) continue;
            // Trim single-pixel halo on hard background borders
            if (state.bgMode !== "none" && (bgAt(c - 1, r) && bgAt(c + 1, r))) continue;

            const j = idx * 4;
            const R = px[j], G = px[j + 1], B = px[j + 2];
            const base = lumArr[idx];
            const detail = base - localMean(c, r);
            // Sobel-like micro-edge sharpening for eyes/brows/lips
            const gx = (c > 0 && c < cols - 1) ? lumArr[idx + 1] - lumArr[idx - 1] : 0;
            const gy = (r > 0 && r < rows - 1) ? lumArr[idx + cols] - lumArr[idx - cols] : 0;
            const edgeBoost = Math.hypot(gx, gy) * 0.22 * state.sharpness;
            const lum = clamp(base + detail * state.sharpness + (base > 0.5 ? edgeBoost : -edgeBoost), 0, 1);

            const fd = Math.hypot((c - fcx) / (face.w * cols), (r - fcy) / (face.h * rows));
            const onBody = bodyPolys.some((poly) => pointInPoly(c / cols, r / rows, poly));
            const isHair = fd > 0.98 && base < 0.36 && !onBody
              ? clamp((fd - 0.98) * 1.4, 0, 1) * smooth(fcy - face.h * rows, rows * 0.72, r)
              : 0;

            const f = smooth(0, FEATHER, dist[idx]);
            const strand = Math.floor((c + Math.sin(r * 0.08) * 2.5) / 1.5);
            const windSide = smooth(face.x - 0.05, face.x + 0.3, c / cols);
            const loose = f < 0.9;
            const activeHair = isHair > 0 && (hash(strand, 4) > 0.72 || (loose && hash(strand, 5) > 0.38));

            const cellIndex = temp.length;
            gridIdx[idx] = cellIndex;
            temp.push({
              c, r, R, G, B, lum,
              fade: state.bgMode === "none" ? 1 : f,
              hair: isHair,
              body: r / rows,
              delay: 0.25 + clamp(fd / 3.1, 0, 1) * (REVEAL_SECONDS - 1.0) + hash(c, r) * 0.45,
              seed: hash(r, c, 7),
              sPhase: hash(strand, 1) * 6.283,
              sSpeed: 0.6 + hash(strand, 2) * 0.8,
              sAmp: isHair > 0 ? (activeHair ? (0.55 + hash(strand, 3) * 0.85) * (0.3 + 0.7 * windSide) : 0.07) : 0,
              wisp: ""
            });
          }
        }

        // Add subtle flyaway hair strands when background is removed
        if (state.bgMode === "auto" || state.bgMode === "light") {
          collectFlyaways(temp, face);
        }

        // Normalize luminance gently (2%..98% stretch) for crisp tonal dynamic range
        const lums = new Float32Array(temp.length);
        for (let i = 0; i < temp.length; i++) lums[i] = temp[i].lum;
        lums.sort();
        const lo = lums[Math.floor(lums.length * 0.02)] || 0;
        const hi = lums[Math.floor(lums.length * 0.98)] || 1;
        const invSpan = 1 / Math.max(0.05, hi - lo);

        // Pack into flat Typed Arrays (SoA)
        cellCount = temp.length;
        cCol = new Int16Array(cellCount);
        cRow = new Int16Array(cellCount);
        cLum = new Float32Array(cellCount);
        cFade = new Float32Array(cellCount);
        cHair = new Float32Array(cellCount);
        cBody = new Float32Array(cellCount);
        cDelay = new Float32Array(cellCount);
        cSeed = new Float32Array(cellCount);
        cSPhase = new Float32Array(cellCount);
        cSSpeed = new Float32Array(cellCount);
        cSAmp = new Float32Array(cellCount);
        cR = new Uint8Array(cellCount);
        cG = new Uint8Array(cellCount);
        cB = new Uint8Array(cellCount);
        cEyeIdx = new Int32Array(cellCount).fill(-1);
        cCh = new Array(cellCount);
        cColor = new Array(cellCount);
        cWisp = new Array(cellCount);

        for (let i = 0; i < cellCount; i++) {
          const k = temp[i];
          cCol[i] = k.c;
          cRow[i] = k.r;
          cLum[i] = k.wisp ? 0.3 : clamp((k.lum - lo) * invSpan, 0, 1);
          cFade[i] = k.fade;
          cHair[i] = k.hair;
          cBody[i] = k.body;
          cDelay[i] = k.delay;
          cSeed[i] = k.seed;
          cSPhase[i] = k.sPhase;
          cSSpeed[i] = k.sSpeed;
          cSAmp[i] = k.sAmp;
          cR[i] = k.R;
          cG[i] = k.G;
          cB[i] = k.B;
          cWisp[i] = k.wisp;
        }

        // Backdrop grid (skip cells behind portrait)
        bg.h = Math.max(14, cellH * 2.2);
        bg.w = bg.h * CHAR_ASPECT;
        bg.cols = Math.ceil(W / bg.w);
        bg.rows = Math.ceil(H / bg.h);
        bg.skip = new Uint8Array(bg.cols * bg.rows);
        for (let r = 0; r < bg.rows; r++) {
          for (let c = 0; c < bg.cols; c++) {
            const gc = Math.floor(((c + 0.5) * bg.w - offsetX) / cellW);
            const gr = Math.floor(((r + 0.5) * bg.h - offsetY) / cellH);
            if (gc >= 0 && gc < cols && gr >= 0 && gr < rows && gridIdx[gr * cols + gc] >= 0) {
              bg.skip[r * bg.cols + c] = 1;
            }
          }
        }

        applyThemeAndColors();
        buildEyes();
        updateStatsUI();
      }

      function buildMaskedPhoto(bgMask, dist, FEATHER) {
        const pw = Math.max(1, Math.round(cols * cellW));
        const ph = Math.max(1, Math.round(rows * cellH));
        maskedPhotoCanvas.width = pw;
        maskedPhotoCanvas.height = ph;
        maskedPhotoCtx.clearRect(0, 0, pw, ph);
        maskedPhotoCtx.imageSmoothingEnabled = true;
        maskedPhotoCtx.imageSmoothingQuality = "high";
        maskedPhotoCtx.drawImage(image, 0, 0, pw, ph);

        if (state.bgMode !== "none") {
          // Create soft alpha mask at grid resolution and composite smoothly
          const mCan = document.createElement("canvas");
          mCan.width = cols;
          mCan.height = rows;
          const mCtx = mCan.getContext("2d");
          const mImg = mCtx.createImageData(cols, rows);
          const d = mImg.data;
          for (let i = 0; i < cols * rows; i++) {
            const a = bgMask[i] ? 0 : Math.round(smooth(0, FEATHER, dist[i]) * 255);
            d[i * 4 + 3] = a;
          }
          mCtx.putImageData(mImg, 0, 0);
          maskedPhotoCtx.globalCompositeOperation = "destination-in";
          maskedPhotoCtx.drawImage(mCan, 0, 0, pw, ph);
          maskedPhotoCtx.globalCompositeOperation = "source-over";
        }
      }

      function collectFlyaways(temp, face) {
        const SUB = 3;
        const w = cols * SUB, h = rows * SUB;
        const hi = document.createElement("canvas");
        hi.width = w; hi.height = h;
        const hctx = hi.getContext("2d", { willReadFrequently: true });
        hctx.drawImage(image, 0, 0, w, h);
        const d = hctx.getImageData(0, 0, w, h).data;
        const dark = new Uint8Array(w * h);
        for (let i = 0; i < w * h; i++) {
          const j = i * 4;
          if (d[j + 3] < 128) continue;
          if ((0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]) / 255 < 0.72) dark[i] = 1;
        }
        for (let r = 1; r < rows - 1; r++) {
          for (let c = 1; c < cols - 1; c++) {
            if (gridIdx[r * cols + c] >= 0) continue;
            // Skip immediate border to avoid tracing an outline
            let touching = false;
            for (let y = r - 1; y <= r + 1 && !touching; y++) {
              for (let x = c - 1; x <= c + 1; x++) {
                if (gridIdx[y * cols + x] >= 0) { touching = true; break; }
              }
            }
            if (touching) continue;

            let n = 0, R = 0, G = 0, B = 0;
            for (let y = r * SUB; y < (r + 1) * SUB; y++) {
              for (let x = c * SUB; x < (c + 1) * SUB; x++) {
                const i = y * w + x;
                if (dark[i]) { n++; R += d[i * 4]; G += d[i * 4 + 1]; B += d[i * 4 + 2]; }
              }
            }
            const cover = n / (SUB * SUB);
            if (cover < 0.08 || cover > 0.52) continue;

            let m = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0;
            for (let y = (r - 1) * SUB; y < (r + 2) * SUB; y++) {
              for (let x = (c - 1) * SUB; x < (c + 2) * SUB; x++) {
                if (x < 0 || y < 0 || x >= w || y >= h || !dark[y * w + x]) continue;
                const X = x * CHAR_ASPECT, Y = y;
                m++; sx += X; sy += Y; sxx += X * X; syy += Y * Y; sxy += X * Y;
              }
            }
            if (m < 2) continue;
            const mx = sx / m, my = sy / m;
            const cxx = sxx / m - mx * mx, cyy = syy / m - my * my, cxy = sxy / m - mx * my;
            const angle = 0.5 * Math.atan2(2 * cxy, cxx - cyy);
            const spread = Math.sqrt((cxx - cyy) ** 2 + 4 * cxy * cxy) / (cxx + cyy + 1e-6);
            let ch = "~";
            if (spread > 0.35) {
              const a = ((angle % Math.PI) + Math.PI) % Math.PI;
              ch = a < Math.PI / 8 || a > (7 * Math.PI) / 8 ? "-" : a < (3 * Math.PI) / 8 ? "\\" : a < (5 * Math.PI) / 8 ? "|" : "/";
            }
            const strand = Math.floor((c + Math.sin(r * 0.08) * 2.5) / 1.5);
            temp.push({
              c, r, R: (R / n) | 0, G: (G / n) | 0, B: (B / n) | 0,
              lum: 0.3, wisp: ch,
              fade: clamp(cover * 2.0, 0.22, 0.78),
              hair: 1, body: r / rows,
              sPhase: hash(strand, 1) * 6.283,
              sSpeed: 0.6 + hash(strand, 2) * 0.8,
              sAmp: (0.65 + hash(strand, 3) * 0.75) * (0.4 + 0.6 * smooth(face.x - 0.05, face.x + 0.3, c / cols)),
              delay: 0.35 + (REVEAL_SECONDS - 1.1) + hash(c, r) * 0.5,
              seed: hash(r, c, 7)
            });
          }
        }
      }

      // ---------- True-Color Photographic Character & Palette Mapping ----------
      function applyThemeAndColors() {
        const dark = state.theme === "dark";
        document.body.dataset.theme = state.theme;
        const ramp = RAMPS[state.rampKey] || RAMPS.hd;
        const rLen = ramp.length - 1;
        const mode = state.colorMode;

        // Quantize color strings in a small map to reduce string allocations
        const colorCache = new Map();
        const getRgb = (r, g, b) => {
          const qr = r & 0xFC, qg = g & 0xFC, qb = b & 0xFC;
          const key = (qr << 16) | (qg << 8) | qb;
          let str = colorCache.get(key);
          if (!str) { str = `rgb(${qr},${qg},${qb})`; colorCache.set(key, str); }
          return str;
        };

        for (let i = 0; i < cellCount; i++) {
          const lum = cLum[i];
          const tone = dark ? lum : 1 - lum;
          // Preserve shadow legibility while keeping crisp contrast on facial highlights
          const ink = (0.14 + 0.86 * Math.pow(clamp(tone, 0, 1), 0.88)) * (0.52 + 0.48 * cFade[i]);
          cCh[i] = cWisp[i] || ramp[clamp(Math.round(ink * rLen), 0, rLen)];

          let r = cR[i], g = cG[i], b = cB[i];
          if (mode === "true" || mode === "vibrant") {
            const sat = mode === "vibrant" ? 1.38 : 1.12;
            const grey = (r + g + b) / 3;
            r = grey + (r - grey) * sat;
            g = grey + (g - grey) * sat;
            b = grey + (b - grey) * sat;
            if (dark) {
              // Gentle lift so dark hair/clothing stays visible as glowing ASCII without washing out face
              const lift = 28;
              r = clamp(r * 1.06 + lift, 0, 255);
              g = clamp(g * 1.06 + lift, 0, 255);
              b = clamp(b * 1.06 + lift, 0, 255);
            } else {
              // On paper theme, darken slightly for crisp ink readability
              r = clamp(r * 0.78, 0, 225);
              g = clamp(g * 0.78, 0, 225);
              b = clamp(b * 0.78, 0, 225);
            }
          } else if (mode === "matrix") {
            const v = dark ? 40 + ink * 215 : 140 - ink * 125;
            r = v * 0.16; g = v; b = v * 0.34;
          } else if (mode === "amber") {
            const v = dark ? 45 + ink * 210 : 150 - ink * 130;
            r = v; g = v * 0.68; b = v * 0.16;
          } else { // mono
            const v = dark ? 40 + ink * 215 : 195 - ink * 185;
            r = v; g = v; b = v;
          }

          cColor[i] = getRgb(r | 0, g | 0, b | 0);
        }

        buildVignette(window.innerWidth, window.innerHeight);
      }

      // ---------- Eyes (Blinking + Gaze Tracking) ----------
      function buildEyes() {
        cEyeIdx.fill(-1);
        eyeCellData = [];
        eyes = (settings.eyes || []).map((e) => {
          const cx = e.x * cols, cy = e.y * rows;
          const rx = Math.max((e.w * cols) * 0.5, 2.2);
          const ry = Math.max((e.h * rows) * 0.5, 1.8);
          const lidRow = clamp(Math.round(cy - ry - 1.5), 0, rows - 1);
          const lidCol = clamp(Math.round(cx), 0, cols - 1);
          let lidIdx = gridIdx[lidRow * cols + lidCol];

          const list = [];
          for (let r = Math.floor(cy - ry); r <= Math.ceil(cy + ry); r++) {
            if (r < 0 || r >= rows) continue;
            for (let c = Math.floor(cx - rx); c <= Math.ceil(cx + rx); c++) {
              if (c < 0 || c >= cols) continue;
              const idx = gridIdx[r * cols + c];
              if (idx < 0) continue;
              const u = (c - cx) / rx, v = (r - cy) / ry;
              if (u * u + v * v <= 1) {
                if (lidIdx < 0) lidIdx = idx;
                cEyeIdx[idx] = eyeCellData.length;
                eyeCellData.push({ u, v, lidIdx });
                list.push(idx);
              }
            }
          }
          return { cx, cy, rx, ry, count: list.length };
        });
      }

      function blinkAmount(t) {
        const period = 4.3;
        const n = Math.floor(t / period);
        const local = t - n * period - hash(n, 3) * 1.6;
        const one = (x) => (x > 0 && x < 0.21 ? Math.sin((x / 0.21) * Math.PI) : 0);
        return Math.max(one(local), hash(n, 9) > 0.72 ? one(local - 0.29) : 0);
      }

      // ---------- Fast Dual-Pass Hardware Bilinear Bloom (No Slow ctx.filter!) ----------
      function drawFastBloom(W, H) {
        if (state.bloom <= 0.01) return;
        const bw1 = Math.max(1, (W / 4) | 0), bh1 = Math.max(1, (H / 4) | 0);
        const bw2 = Math.max(1, (W / 10) | 0), bh2 = Math.max(1, (H / 10) | 0);
        if (bloomSmall.width !== bw1 || bloomSmall.height !== bh1) { bloomSmall.width = bw1; bloomSmall.height = bh1; }
        if (bloomTiny.width !== bw2 || bloomTiny.height !== bh2) { bloomTiny.width = bw2; bloomTiny.height = bh2; }

        bloomSmallCtx.imageSmoothingEnabled = true;
        bloomSmallCtx.clearRect(0, 0, bw1, bh1);
        bloomSmallCtx.drawImage(canvas, 0, 0, bw1, bh1);

        bloomTinyCtx.imageSmoothingEnabled = true;
        bloomTinyCtx.clearRect(0, 0, bw2, bh2);
        bloomTinyCtx.drawImage(bloomSmall, 0, 0, bw2, bh2);

        ctx.save();
        ctx.globalCompositeOperation = "lighter";
        ctx.globalAlpha = state.bloom * 0.75;
        ctx.drawImage(bloomTiny, 0, 0, W, H);
        ctx.restore();
      }

      // ---------- Drifting ASCII Backdrop ----------
      function drawBackdrop(t, motion, dark) {
        const W = stage.w, H = stage.h;
        if (frameTick % 3 === 0 || t < 1.5) {
          bgCtx.clearRect(0, 0, W, H);
          bgCtx.font = `${bg.h * 0.92}px ${FONT}`;
          bgCtx.textBaseline = "top";
          bgCtx.fillStyle = dark ? "#c8d0dc" : "#5a6270";
          const tm = t * motion;
          const fade = smooth(0, 1.1, t);
          const skip = bg.skip;
          for (let r = 0; r < bg.rows; r++) {
            const rowOff = r * bg.cols;
            const wFrac = r / bg.rows;
            const yPos = r * bg.h;
            for (let c = 0; c < bg.cols; c++) {
              if (skip[rowOff + c]) continue;
              const n = Math.sin(c * 0.09 + tm * 0.35)
                      + Math.sin(r * 0.15 - tm * 0.25 + c * 0.03)
                      + Math.sin((c + r) * 0.05 + tm * 0.2);
              const v = (n + 3) * 0.1666667;
              const uFrac = c / bg.cols;
              const dBeam = (uFrac - 0.15 - wFrac * 0.55) * 4.2;
              const beam = Math.exp(-dBeam * dBeam) * (1 - wFrac * 0.5);
              const level = v * (0.34 + beam * 0.9);
              if (level < 0.29) continue;
              bgCtx.globalAlpha = fade * clamp((level - 0.29) * (dark ? 0.72 : 0.45), 0, 0.38);
              bgCtx.fillText(BG_RAMP[clamp((level * BG_RAMP.length) | 0, 1, BG_RAMP.length - 1)], c * bg.w, yPos);
            }
          }
          bgCtx.globalAlpha = 1;
        }
        ctx.drawImage(bgCanvas, 0, 0, W, H);

        // Dust motes
        ctx.fillStyle = dark ? "rgba(255,255,255,0.32)" : "rgba(0,0,0,0.16)";
        for (let i = 0; i < dust.length; i++) {
          const d = dust[i];
          const x = ((d.x + t * 0.004 * d.s) % 1) * W;
          const y = ((d.y - t * 0.006 * d.s + 1) % 1) * H + Math.sin(t * 0.5 + d.p) * 8;
          ctx.fillRect(x, y, d.s * 1.7, d.s * 1.7);
        }
      }

      // ---------- Main Render Frame ----------
      function frame(now) {
        if (!isVisible) { rafId = null; return; }
        rafId = requestAnimationFrame(frame);

        // FPS tracking
        frameTick++;
        fpsFrames++;
        if (now - fpsLast >= 500) {
          fpsValue = Math.round((fpsFrames * 1000) / (now - fpsLast));
          fpsFrames = 0;
          fpsLast = now;
          document.getElementById("stat-fps").textContent = `${fpsValue} FPS`;
          document.getElementById("top-stats").textContent = `${fpsValue} FPS · ${cols}×${rows}`;
        }

        const W = stage.w, H = stage.h;
        const t = (now - startTime) / 1000;
        const motion = (calib && !calib.done) ? 0 : state.motionScale;
        const dark = state.theme === "dark";

        ctx.fillStyle = dark ? "#050507" : "#f4f4f1";
        ctx.fillRect(0, 0, W, H);
        if (!cellCount) return;

        // Smooth mouse glide
        mouse.sx += (mouse.x - mouse.sx) * 0.15;
        mouse.sy += (mouse.y - mouse.sy) * 0.15;
        mouse.presence += ((mouse.active ? 1 : 0) - mouse.presence) * 0.07;

        drawBackdrop(t, motion, dark);

        // Camera framing: pull-back from eyes during reveal + subtle organic drift
        const face = settings.face || { x: 0.5, y: 0.36 };
        const eyeY = eyes.length ? eyes[0].cy / rows : face.y;
        const intro = easeOut(t / (REVEAL_SECONDS + 1.2));
        const fx = offsetX + face.x * cols * cellW;
        const fy = offsetY + (eyeY + (face.y - eyeY) * intro) * rows * cellH;
        const zoom = (1 + (1 - intro) * 0.55 * motion) *
          (1 + motion * 0.032 * smooth(REVEAL_SECONDS, REVEAL_SECONDS + 4, t) * (0.5 - 0.5 * Math.cos(t * 0.14)));
        const driftX = Math.sin(t * 0.21) * 6 * motion;
        const driftY = Math.cos(t * 0.17) * 4 * motion;
        const breathe = Math.sin(t * 1.25) * motion;

        ctx.save();
        ctx.translate(fx + driftX, fy + driftY);
        ctx.scale(zoom, zoom);
        ctx.translate(-fx, -fy);

        const toWorldX = (sx) => (sx - fx - driftX) / zoom + fx;
        const toWorldY = (sy) => (sy - fy - driftY) / zoom + fy;
        const mx = toWorldX(mouse.sx), my = toWorldY(mouse.sy);
        const R = mouseRadius / zoom, R2 = R * R, pres = mouse.presence;

        // Crisp Photo Clarity Underlay (blends photographic fidelity beneath ASCII glyphs)
        if (state.clarityBlend > 0.005) {
          const underlayAlpha = state.clarityBlend * smooth(0.5, REVEAL_SECONDS, t);
          if (underlayAlpha > 0.005) {
            ctx.save();
            ctx.globalAlpha = underlayAlpha;
            ctx.drawImage(maskedPhotoCanvas, offsetX, offsetY - breathe * 1.4, cols * cellW, rows * cellH);
            ctx.restore();
          }
        }

        // Cursor spotlight
        if (pres > 0.01) {
          const spot = ctx.createRadialGradient(mx, my, 0, mx, my, R * 1.25);
          spot.addColorStop(0, dark ? `rgba(255,255,255,${0.09 * pres})` : `rgba(255,255,255,${0.42 * pres})`);
          spot.addColorStop(1, "rgba(0,0,0,0)");
          ctx.fillStyle = spot;
          ctx.fillRect(mx - R * 1.25, my - R * 1.25, R * 2.5, R * 2.5);
        }

        // Gaze & Blink
        const eyeMidX = offsetX + (eyes.length ? eyes.reduce((s, e) => s + e.cx, 0) / eyes.length : cols * 0.5) * cellW;
        const eyeMidY = offsetY + (eyes.length ? eyes[0].cy : rows * 0.35) * cellH;
        const wanderX = Math.sin(t * 0.42) * 0.38, wanderY = Math.sin(t * 0.31) * 0.18;
        const targetX = wanderX + (clamp((mx - eyeMidX) / 280, -1, 1) - wanderX) * pres;
        const targetY = wanderY + (clamp((my - eyeMidY) / 280, -1, 1) - wanderY) * pres;
        gaze.x += (targetX - gaze.x) * 0.09;
        gaze.y += (targetY - gaze.y) * 0.09;
        const gazeDx = Math.round(gaze.x * 2);
        const gazeDy = Math.round(gaze.y);
        const blink = blinkAmount(t);
        const lidLine = -1 + 2.2 * blink;
        const wind = settings.wind || { x: 1, y: -0.18 };
        const chestX = offsetX + cols * cellW * 0.5;
        const shimmerBucket = Math.floor(t * 4);

        // Expire old click ripples
        for (let i = ripples.length - 1; i >= 0; i--) {
          if (t - ripples[i].t > 2.4) ripples.splice(i, 1);
        }
        const rLen = ripples.length;
        const rWorld = rLen ? ripples.map((rp) => ({ x: toWorldX(rp.x), y: toWorldY(rp.y), age: t - rp.t })) : null;

        // Draw ASCII Portrait Cells
        ctx.font = `700 ${cellH * 1.08}px ${FONT}`;
        ctx.textBaseline = "top";
        let lastColor = "";
        let lastAlpha = -1;
        const glowCh = [], glowX = [], glowY = [], glowA = [];

        for (let i = 0; i < cellCount; i++) {
          const p = (t - cDelay[i]) / 0.65;
          if (p <= 0) continue;

          let ch = cCh[i];
          let color = cColor[i];
          let alpha = cFade[i];

          if (p < 1) {
            alpha *= p;
            ch = SCRAMBLE[((t * 30 + cSeed[i] * 100) | 0) % SCRAMBLE.length];
          }

          let x = offsetX + cCol[i] * cellW;
          let y = offsetY + cRow[i] * cellH;
          let glow = 0;

          // Breathing
          const lower = smooth(0.46, 1.0, cBody[i]);
          if (lower > 0) {
            y -= breathe * 2.8 * lower;
            x += (x - chestX) * 0.005 * breathe * lower + Math.sin(t * 0.55) * 1.3 * lower * motion;
          }

          // Hair wind gusts
          const hAmt = cHair[i];
          if (hAmt > 0) {
            const w = hAmt * motion * cSAmp[i];
            const gust = Math.pow(0.5 + 0.5 * Math.sin(t * cSSpeed[i] + cSPhase[i] - cRow[i] * 0.09), 2);
            const flutter = Math.sin(t * cSSpeed[i] * 3.0 + cRow[i] * 0.35 + cSPhase[i] * 2) * 0.22;
            x += (wind.x * gust * 2.2 + flutter) * w * cellW;
            y += (wind.y * gust * 2.2) * w * cellH * 0.55;
          }

          // Eyes: gaze shift + blinking
          const eIdx = cEyeIdx[i];
          if (eIdx >= 0 && p >= 1) {
            const ed = eyeCellData[eIdx];
            const sr = cRow[i] - gazeDy, sc = cCol[i] - gazeDx;
            if (sr >= 0 && sr < rows && sc >= 0 && sc < cols) {
              const srcIdx = gridIdx[sr * cols + sc];
              if (srcIdx >= 0 && cEyeIdx[srcIdx] >= 0 && Math.abs(ed.u) < 0.85) {
                ch = cCh[srcIdx];
                color = cColor[srcIdx];
              }
            }
            if (ed.v < lidLine - 0.35) {
              ch = cCh[ed.lidIdx];
              color = cColor[ed.lidIdx];
            } else if (ed.v < lidLine + 0.35 && blink > 0.05) {
              ch = "-";
              color = dark ? "#2a2d36" : "#111";
            }
          }

          // Cursor water-like ripples
          if (pres > 0.01) {
            const dx = x - mx, dy = y - my, d2 = dx * dx + dy * dy;
            if (d2 < R2) {
              const d = Math.sqrt(d2) || 1;
              const f = Math.pow(1 - d2 / R2, 2) * pres;
              const wave = Math.sin(d * 0.09 - t * 6);
              const push = wave * f * 4.0 * motion;
              x += (dx / d) * push;
              y += (dy / d) * push;
              if (wave > 0) glow = wave * f * 0.52;
            }
          }

          // Click ripples
          if (rLen) {
            for (let ri = 0; ri < rLen; ri++) {
              const rp = rWorld[ri];
              const radius = rp.age * 430;
              const rdx = x - rp.x, rdy = y - rp.y;
              const rd = Math.hypot(rdx, rdy);
              const band = 1 - Math.abs(rd - radius) / 48;
              if (band > 0) {
                const k = band * band * (1 - rp.age / 2.4);
                x += (rdx / (rd || 1)) * k * 9.5;
                y += (rdy / (rd || 1)) * k * 9.5;
                if (k > glow) glow = k;
              }
            }
          }

          // Subtle shimmer
          if (p >= 1 && hash(cCol[i], cRow[i], shimmerBucket) > 0.997) {
            if (0.55 > glow) glow = 0.55;
          }

          if (ch === " ") continue;
          const qAlpha = ((alpha * 25) | 0) / 25;
          if (color !== lastColor) { ctx.fillStyle = color; lastColor = color; }
          if (qAlpha !== lastAlpha) { ctx.globalAlpha = qAlpha; lastAlpha = qAlpha; }
          ctx.fillText(ch, x, y);

          if (glow > 0.04) {
            glowCh.push(ch); glowX.push(x); glowY.push(y); glowA.push(glow * cFade[i]);
          }
        }

        // Glow highlight pass
        if (glowCh.length) {
          ctx.fillStyle = dark ? "#ffffff" : "#000000";
          for (let i = 0; i < glowCh.length; i++) {
            ctx.globalAlpha = Math.min(1, glowA[i] * 0.72);
            ctx.fillText(glowCh[i], glowX[i], glowY[i]);
          }
        }
        ctx.globalAlpha = 1;

        // Debug overlay (or Calibration photo guide)
        if (state.debug || (calib && !calib.done)) {
          ctx.globalAlpha = calib && !calib.done ? 0.58 : 0.42;
          ctx.drawImage(image, offsetX, offsetY, cols * cellW, rows * cellH);
          ctx.globalAlpha = 1;
          ctx.strokeStyle = "#22c55e";
          ctx.lineWidth = 1.4;
          const f = settings.face || {};
          ctx.beginPath();
          ctx.ellipse(offsetX + f.x * cols * cellW, offsetY + f.y * rows * cellH, f.w * cols * cellW, f.h * rows * cellH, 0, 0, Math.PI * 2);
          for (const e of eyes) {
            ctx.moveTo(offsetX + (e.cx + e.rx) * cellW, offsetY + e.cy * cellH);
            ctx.ellipse(offsetX + e.cx * cellW, offsetY + e.cy * cellH, e.rx * cellW, e.ry * cellH, 0, 0, Math.PI * 2);
          }
          for (const poly of settings.body || []) {
            poly.forEach(([hx, hy], idx) => ctx[idx ? "lineTo" : "moveTo"](offsetX + hx * cols * cellW, offsetY + hy * rows * cellH));
            ctx.closePath();
          }
          ctx.stroke();

          // Placed calibration pins
          if (calib && calib.pts) {
            ctx.fillStyle = "#38bdf8";
            for (const [pxN, pyN] of calib.pts) {
              const cxP = offsetX + pxN * cols * cellW, cyP = offsetY + pyN * rows * cellH;
              ctx.beginPath(); ctx.arc(cxP, cyP, 5, 0, Math.PI * 2); ctx.fill();
            }
          }
        }

        ctx.restore();

        // Fast hardware bilinear bloom (dark theme)
        if (dark) drawFastBloom(W, H);

        // Cached vignette + subtle grain
        ctx.drawImage(vignetteCanvas, 0, 0, W, H);
        if (grainPattern) {
          ctx.save();
          ctx.globalAlpha = dark ? 0.04 : 0.045;
          ctx.globalCompositeOperation = "overlay";
          ctx.translate((Math.random() * 144) | 0, (Math.random() * 144) | 0);
          ctx.fillStyle = grainPattern;
          ctx.fillRect(-144, -144, W + 288, H + 288);
          ctx.restore();
        }

        // Split-View Original Photo Comparison Overlay
        if (state.compare && image) {
          const splitPx = Math.round(W * state.compareX);
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, splitPx, H);
          ctx.clip();
          ctx.fillStyle = dark ? "#050507" : "#f4f4f1";
          ctx.fillRect(0, 0, splitPx, H);
          ctx.translate(fx + driftX, fy + driftY);
          ctx.scale(zoom, zoom);
          ctx.translate(-fx, -fy);
          ctx.drawImage(maskedPhotoCanvas, offsetX, offsetY - breathe * 1.4, cols * cellW, rows * cellH);
          ctx.restore();
        }

        // Fade-in from black
        const fadeIn = 1 - smooth(0, 0.9, t);
        if (fadeIn > 0.005) {
          ctx.fillStyle = dark ? `rgba(5,5,7,${fadeIn})` : `rgba(244,244,241,${fadeIn})`;
          ctx.fillRect(0, 0, W, H);
        }
      }

      // ---------- Photo Loading ----------
      const welcomeEl = document.getElementById("welcome");
      function loadImage(src, customSettings, toastMsg) {
        const img = new Image();
        img.onload = () => {
          image = img;
          if (welcomeEl) welcomeEl.hidden = true;
          if (customSettings) settings = cloneSettings(customSettings);
          startTime = performance.now();
          build();
          if (toastMsg) showToast(toastMsg, 6500);
        };
        img.src = src;
      }

      function loadFile(file) {
        if (!file || !file.type.startsWith("image/")) {
          showToast("Please select a valid image file (JPG, PNG, or WebP).", 4000);
          return;
        }
        const reader = new FileReader();
        reader.onload = () => {
          loadImage(
            reader.result,
            { eyes: [], face: { x: 0.5, y: 0.38, w: 0.2, h: 0.24 }, wind: { x: 1, y: -0.18 }, body: [] },
            "Photo loaded! Press <b>C</b> (or click <b>Calibrate Eyes</b>) to enable blinking &amp; cursor eye-tracking."
          );
        };
        reader.readAsDataURL(file);
      }

      // ---------- Toast & Clipboard Helper ----------
      const toastEl = document.getElementById("toast");
      let toastTimer = null;
      function showToast(html, durationMs = 0) {
        clearTimeout(toastTimer);
        if (!html) { toastEl.hidden = true; return; }
        toastEl.innerHTML = html;
        toastEl.hidden = false;
        if (durationMs > 0) {
          toastTimer = setTimeout(() => { if (!calib) toastEl.hidden = true; }, durationMs);
        }
      }

      function copyText(text) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
        }
        return fallbackCopy(text);
      }
      function fallbackCopy(text) {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand("copy"); } catch {}
        ta.remove();
      }

      // ---------- 3-Click Calibration (Eyes + Chin) ----------
      function startCalib() {
        if (!image) return;
        calib = { pts: [], done: false };
        startTime = performance.now() - 60000;
        showToast(`Set-up 1/3: click ${CALIB_STEPS[0]}. <i>(Esc to cancel)</i>`);
      }

      function calibClick(x, y) {
        calib.pts.push([(x - offsetX) / (cols * cellW), (y - offsetY) / (rows * cellH)]);
        const n = calib.pts.length;
        if (n < 3) {
          showToast(`Set-up ${n + 1}/3: click ${CALIB_STEPS[n]}. <i>(Esc to cancel)</i>`);
          return;
        }
        const [[lx, ly], [rx, ry], [, chinY]] = calib.pts;
        const dx = Math.max(0.04, Math.abs(rx - lx));
        const eyeY = (ly + ry) * 0.5;
        const aspect = image.width / image.height;
        const r3 = (v) => Math.round(v * 1000) / 1000;
        const ew = r3(dx * 0.48);
        const eh = r3(dx * 0.48 * aspect * 0.40);
        const eyesSet = [
          { x: r3(lx), y: r3(ly), w: ew, h: eh },
          { x: r3(rx), y: r3(ry), w: ew, h: eh }
        ];
        const faceSet = {
          x: r3((lx + rx) * 0.5),
          y: r3(eyeY + (chinY - eyeY) * 0.25),
          w: r3(dx * 1.05),
          h: r3(Math.max(0.1, (chinY - eyeY) * 0.85))
        };
        settings = Object.assign({}, settings, { eyes: eyesSet, face: faceSet });
        calib = { done: true };
        build();
        const code = formatSettingsBlock();
        copyText(code);
        showToast(
          `Blinking &amp; eye-tracking activated! Settings copied to clipboard:<pre>${code}</pre><i>Click anywhere to dismiss.</i>`
        );
      }

      function formatSettingsBlock() {
        return `window.LUMINASCII_SETTINGS = ${JSON.stringify(settings, null, 2)};`;
      }

      function saveSnapshotPNG() {
        const a = document.createElement("a");
        a.download = "luminascii-portrait.png";
        a.href = canvas.toDataURL("image/png");
        a.click();
        showToast("Saved crisp PNG snapshot.", 2500);
      }

      function updateStatsUI() {
        document.getElementById("stat-grid").textContent = `Grid: ${cols}×${rows}`;
        document.getElementById("stat-cells").textContent = `Glyphs: ${cellCount.toLocaleString()}`;
      }

      // ---------- UI Bindings ----------
      const drawer = document.getElementById("drawer");
      const btnDrawer = document.getElementById("btn-drawer");
      const btnCompare = document.getElementById("btn-compare");
      const compareHandle = document.getElementById("compare-handle");
      const lblOrig = document.getElementById("lbl-orig");
      const lblAscii = document.getElementById("lbl-ascii");

      // Auto-collapse drawer on small screens so portrait stays hero-framed
      if (window.innerWidth < 900) {
        drawer.classList.add("collapsed");
        btnDrawer.classList.remove("active");
      }

      function toggleDrawer(force) {
        const isCollapsed = force !== undefined ? !force : drawer.classList.toggle("collapsed");
        if (force !== undefined) drawer.classList.toggle("collapsed", !force);
        btnDrawer.classList.toggle("active", !drawer.classList.contains("collapsed"));
      }
      btnDrawer.addEventListener("click", () => toggleDrawer());
      document.getElementById("btn-drawer-close").addEventListener("click", () => toggleDrawer(false));

      function updateCompareUI() {
        btnCompare.classList.toggle("active", state.compare);
        compareHandle.classList.toggle("visible", state.compare);
        lblOrig.classList.toggle("visible", state.compare);
        lblAscii.classList.toggle("visible", state.compare);
        compareHandle.style.left = `${state.compareX * 100}%`;
      }
      btnCompare.addEventListener("click", () => {
        state.compare = !state.compare;
        updateCompareUI();
      });

      // Drag split comparison divider
      let draggingSplit = false;
      compareHandle.addEventListener("pointerdown", (e) => {
        e.stopPropagation();
        draggingSplit = true;
        if (e.pointerId !== undefined && compareHandle.setPointerCapture) {
          try { compareHandle.setPointerCapture(e.pointerId); } catch {}
        }
      });
      window.addEventListener("pointermove", (e) => {
        if (draggingSplit) {
          state.compareX = clamp(e.clientX / window.innerWidth, 0.05, 0.95);
          compareHandle.style.left = `${state.compareX * 100}%`;
          return;
        }
        if (!mouse.active && mouse.presence < 0.05) { mouse.sx = e.clientX; mouse.sy = e.clientY; }
        if (e.pointerType !== "touch") {
          mouse.x = e.clientX; mouse.y = e.clientY; mouse.active = true;
        }
      });
      window.addEventListener("pointerup", (e) => {
        draggingSplit = false;
        if (e.pointerType === "touch") mouse.active = false;
      });

      // Sliders
      let buildDebounce = null;
      const scheduleBuild = () => {
        clearTimeout(buildDebounce);
        buildDebounce = setTimeout(build, 45);
      };

      const slSize = document.getElementById("sl-size");
      slSize.addEventListener("input", () => {
        state.charSize = parseFloat(slSize.value);
        document.getElementById("val-size").textContent = `${state.charSize.toFixed(1)} px`;
        scheduleBuild();
      });

      const slClarity = document.getElementById("sl-clarity");
      slClarity.addEventListener("input", () => {
        state.clarityBlend = parseInt(slClarity.value, 10) / 100;
        document.getElementById("val-clarity").textContent = `${slClarity.value}%`;
      });

      const slSharp = document.getElementById("sl-sharp");
      slSharp.addEventListener("input", () => {
        state.sharpness = parseFloat(slSharp.value);
        document.getElementById("val-sharp").textContent = `${state.sharpness.toFixed(1)}×`;
        scheduleBuild();
      });

      const slBloom = document.getElementById("sl-bloom");
      slBloom.addEventListener("input", () => {
        state.bloom = parseInt(slBloom.value, 10) / 100;
        document.getElementById("val-bloom").textContent = `${slBloom.value}%`;
      });

      const slBgThresh = document.getElementById("sl-bg-thresh");
      slBgThresh.addEventListener("input", () => {
        state.bgThresh = parseInt(slBgThresh.value, 10);
        document.getElementById("val-bg-thresh").textContent = slBgThresh.value;
        scheduleBuild();
      });

      const slMotion = document.getElementById("sl-motion");
      slMotion.addEventListener("input", () => {
        state.motionScale = parseInt(slMotion.value, 10) / 100;
        document.getElementById("val-motion").textContent = `${slMotion.value}%`;
      });

      // Segmented button groups
      document.getElementById("ramp-group").addEventListener("click", (e) => {
        const btn = e.target.closest("[data-ramp]");
        if (!btn) return;
        state.rampKey = btn.dataset.ramp;
        document.querySelectorAll("#ramp-group .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
        applyThemeAndColors();
      });

      document.getElementById("color-group").addEventListener("click", (e) => {
        const btn = e.target.closest("[data-color]");
        if (!btn) return;
        state.colorMode = btn.dataset.color;
        document.querySelectorAll("#color-group [data-color]").forEach((b) => b.classList.toggle("active", b === btn));
        applyThemeAndColors();
      });

      const btnTheme = document.getElementById("btn-theme-toggle");
      function syncThemeBtn() {
        btnTheme.textContent = state.theme === "dark" ? "Theme: Dark" : "Theme: Paper";
      }
      function toggleTheme() {
        state.theme = state.theme === "dark" ? "paper" : "dark";
        storage.set("ascii-hd-theme", state.theme);
        syncThemeBtn();
        applyThemeAndColors();
      }
      btnTheme.addEventListener("click", toggleTheme);
      syncThemeBtn();

      document.getElementById("bg-group").addEventListener("click", (e) => {
        const btn = e.target.closest("[data-bg]");
        if (!btn) return;
        state.bgMode = btn.dataset.bg;
        document.querySelectorAll("#bg-group .seg-btn").forEach((b) => b.classList.toggle("active", b === btn));
        build();
      });

      // Action buttons
      document.getElementById("btn-save").addEventListener("click", saveSnapshotPNG);
      document.getElementById("btn-calib").addEventListener("click", startCalib);
      document.getElementById("btn-replay").addEventListener("click", () => { startTime = performance.now(); });

      const btnDebug = document.getElementById("btn-debug");
      btnDebug.addEventListener("click", () => {
        state.debug = !state.debug;
        btnDebug.classList.toggle("active", state.debug);
      });

      document.getElementById("btn-export-cfg").addEventListener("click", () => {
        const code = formatSettingsBlock();
        copyText(code);
        showToast(`Copied portrait settings to clipboard:<pre>${code}</pre>`, 5500);
      });



      // File upload & Drag-and-Drop
      const picker = document.getElementById("picker");
      picker.addEventListener("change", () => {
        if (picker.files && picker.files[0]) loadFile(picker.files[0]);
        picker.value = "";
      });

      const dropOverlay = document.getElementById("drop-overlay");
      let dragDepth = 0;
      window.addEventListener("dragenter", (e) => {
        e.preventDefault();
        dragDepth++;
        dropOverlay.classList.add("visible");
      });
      window.addEventListener("dragover", (e) => e.preventDefault());
      window.addEventListener("dragleave", () => {
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) dropOverlay.classList.remove("visible");
      });
      window.addEventListener("drop", (e) => {
        e.preventDefault();
        dragDepth = 0;
        dropOverlay.classList.remove("visible");
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
          loadFile(e.dataTransfer.files[0]);
        }
      });

      // Canvas click ripples & calibration clicks
      window.addEventListener("pointerdown", (e) => {
        if (e.target.closest && e.target.closest(".topbar, .drawer, #toast, #compare-handle, #welcome")) return;
        if (calib && calib.done) { calib = null; showToast(""); return; }
        if (calib) { calibClick(e.clientX, e.clientY); return; }
        mouse.x = e.clientX; mouse.y = e.clientY; mouse.active = true;
        ripples.push({ x: e.clientX, y: e.clientY, t: (performance.now() - startTime) / 1000 });
      });

      document.addEventListener("pointerleave", () => { mouse.active = false; });
      window.addEventListener("blur", () => { mouse.active = false; });

      // Keyboard shortcuts
      window.addEventListener("keydown", (e) => {
        if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
        const k = e.key.toLowerCase();
        if (k === "t") toggleTheme();
        else if (k === "s") saveSnapshotPNG();
        else if (k === "r") startTime = performance.now();
        else if (k === "d") { state.debug = !state.debug; btnDebug.classList.toggle("active", state.debug); }
        else if (k === "c") startCalib();
        else if (k === "h") toggleDrawer();
        else if (k === "v") { state.compare = !state.compare; updateCompareUI(); }
        else if (k === "e") {
          const code = formatSettingsBlock();
          copyText(code);
          showToast(`Copied portrait settings to clipboard:<pre>${code}</pre>`, 5500);
        }
        else if (k === "escape" && calib) { calib = null; showToast(""); }
      });

      // Pause cleanly when tab is hidden
      document.addEventListener("visibilitychange", () => {
        isVisible = document.visibilityState === "visible";
        if (isVisible && !rafId) rafId = requestAnimationFrame(frame);
      });

      let resizeTimer = null;
      const scheduleResizeBuild = () => {
        clearTimeout(resizeTimer);
        resizeTimer = setTimeout(build, 140);
      };
      window.addEventListener("resize", scheduleResizeBuild);
      if (window.visualViewport) window.visualViewport.addEventListener("resize", scheduleResizeBuild);

      // ---------- Init ----------
      buildGrain();
      build();
      if (window.LUMINASCII_SRC) {
        loadImage(window.LUMINASCII_SRC, DEFAULT_SETTINGS);
      } else if (welcomeEl) {
        welcomeEl.hidden = false;
      }
      rafId = requestAnimationFrame(frame);
    })();