// In-browser port of the image-provenance-cleaner Python CLI.
//
// Layer 1 — metadata (guaranteed): drawing the pixels onto a canvas and saving
// again drops EXIF / IPTC / XMP / C2PA and ICC data, because the canvas never
// carries those fields.
// Layer 2 — visible logo (the Gemini sparkle in the bottom-right corner):
// detected as a light, low-saturation blob in the bottom-right region and
// filled by harmonic diffusion (the no-OpenCV fallback in clean.py).
// Layer 3 — invisible pixel watermark (SynthID-style): the same signal-degrading
// attacks clean.py uses (resample round trips, border crop, median/blur, JPEG
// cycles, colour quantisation, Gaussian noise) at mild / medium / strong.
//
// Pure pixel math only: no DOM here, so the Node tests can load this through vm.
// The Side Panel supplies the canvas decode/encode and the JPEG round trip.
var GIDCleaner = (function () {
  'use strict';

  const LOGO_REGION = 0.60;
  const LOGO_MIN_AREA = 50;
  const LOGO_MAX_AREA = 6000;

  // ---- helpers ----

  function copy(data) {
    return new Uint8ClampedArray(data);
  }

  // Flatten transparency onto white, like clean.py: convert("RGB") alone would
  // turn transparent pixels black.
  function compositeOnWhite(src, w, h) {
    const out = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      const a = src[o + 3] / 255;
      const ia = 255 * (1 - a);
      out[o] = src[o] * a + ia;
      out[o + 1] = src[o + 1] * a + ia;
      out[o + 2] = src[o + 2] * a + ia;
      out[o + 3] = 255;
    }
    return out;
  }

  // ---- resampling (Lanczos-3, separable) ----

  function lanczos(x) {
    if (x === 0) return 1;
    if (x <= -3 || x >= 3) return 0;
    const px = Math.PI * x;
    return (Math.sin(px) / px) * (Math.sin(px / 3) / (px / 3));
  }

  // Per-output-sample source indices and normalised weights for one axis.
  function contributions(srcN, dstN) {
    const scale = srcN / dstN;
    const filterScale = Math.max(1, 1 / scale);
    const radius = 3 * filterScale;
    const list = new Array(dstN);
    for (let i = 0; i < dstN; i++) {
      const center = (i + 0.5) * scale - 0.5;
      const left = Math.ceil(center - radius);
      const right = Math.floor(center + radius);
      const idx = [];
      const wts = [];
      let sum = 0;
      for (let j = left; j <= right; j++) {
        const wt = lanczos((center - j) / filterScale);
        if (wt === 0) continue;
        idx.push(j < 0 ? 0 : j >= srcN ? srcN - 1 : j);
        wts.push(wt);
        sum += wt;
      }
      if (sum !== 0) {
        for (let k = 0; k < wts.length; k++) wts[k] /= sum;
      }
      list[i] = { idx, wts };
    }
    return list;
  }

  function resizeLanczos(src, w, h, nw, nh) {
    nw = Math.max(1, Math.round(nw));
    nh = Math.max(1, Math.round(nh));
    if (nw === w && nh === h) return { data: copy(src), w, h };

    const hc = contributions(w, nw);
    const temp = new Float32Array(nw * h * 3);
    for (let y = 0; y < h; y++) {
      const row = y * w * 4;
      for (let x = 0; x < nw; x++) {
        const c = hc[x];
        let r = 0;
        let g = 0;
        let b = 0;
        for (let k = 0; k < c.idx.length; k++) {
          const p = row + c.idx[k] * 4;
          const wt = c.wts[k];
          r += src[p] * wt;
          g += src[p + 1] * wt;
          b += src[p + 2] * wt;
        }
        const t = (y * nw + x) * 3;
        temp[t] = r;
        temp[t + 1] = g;
        temp[t + 2] = b;
      }
    }

    const vc = contributions(h, nh);
    const out = new Uint8ClampedArray(nw * nh * 4);
    for (let y = 0; y < nh; y++) {
      const c = vc[y];
      for (let x = 0; x < nw; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let k = 0; k < c.idx.length; k++) {
          const t = (c.idx[k] * nw + x) * 3;
          const wt = c.wts[k];
          r += temp[t] * wt;
          g += temp[t + 1] * wt;
          b += temp[t + 2] * wt;
        }
        const o = (y * nw + x) * 4;
        out[o] = r;
        out[o + 1] = g;
        out[o + 2] = b;
        out[o + 3] = 255;
      }
    }
    return { data: out, w: nw, h: nh };
  }

  function crop(src, w, h, fraction) {
    const cx = Math.floor(w * fraction);
    const cy = Math.floor(h * fraction);
    const nw = Math.max(1, w - 2 * cx);
    const nh = Math.max(1, h - 2 * cy);
    const out = new Uint8ClampedArray(nw * nh * 4);
    for (let y = 0; y < nh; y++) {
      const from = ((y + cy) * w + cx) * 4;
      const to = y * nw * 4;
      for (let i = 0; i < nw * 4; i++) out[to + i] = src[from + i];
    }
    return { data: out, w: nw, h: nh };
  }

  // ---- filters ----

  function medianFilter(src, w, h) {
    const out = new Uint8ClampedArray(src.length);
    const buf = new Uint8Array(9);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        for (let ch = 0; ch < 3; ch++) {
          let n = 0;
          for (let dy = -1; dy <= 1; dy++) {
            const yy = y + dy < 0 ? 0 : y + dy >= h ? h - 1 : y + dy;
            for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx < 0 ? 0 : x + dx >= w ? w - 1 : x + dx;
              buf[n++] = src[(yy * w + xx) * 4 + ch];
            }
          }
          // insertion sort of 9 values; buf[4] is the median
          for (let i = 1; i < 9; i++) {
            const v = buf[i];
            let j = i - 1;
            while (j >= 0 && buf[j] > v) {
              buf[j + 1] = buf[j];
              j--;
            }
            buf[j + 1] = v;
          }
          out[o + ch] = buf[4];
        }
        out[o + 3] = 255;
      }
    }
    return out;
  }

  function gaussianKernel(sigma) {
    const radius = Math.max(1, Math.ceil(sigma * 3));
    const k = new Float32Array(2 * radius + 1);
    let sum = 0;
    for (let i = -radius; i <= radius; i++) {
      const v = Math.exp(-(i * i) / (2 * sigma * sigma));
      k[i + radius] = v;
      sum += v;
    }
    for (let i = 0; i < k.length; i++) k[i] /= sum;
    return { k, radius };
  }

  function gaussianBlur(src, w, h, sigma) {
    if (!(sigma > 0)) return copy(src);
    const { k, radius } = gaussianKernel(sigma);
    const temp = new Float32Array(w * h * 3);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let d = -radius; d <= radius; d++) {
          const xx = x + d < 0 ? 0 : x + d >= w ? w - 1 : x + d;
          const p = (y * w + xx) * 4;
          const wt = k[d + radius];
          r += src[p] * wt;
          g += src[p + 1] * wt;
          b += src[p + 2] * wt;
        }
        const t = (y * w + x) * 3;
        temp[t] = r;
        temp[t + 1] = g;
        temp[t + 2] = b;
      }
    }
    const out = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = 0;
        let g = 0;
        let b = 0;
        for (let d = -radius; d <= radius; d++) {
          const yy = y + d < 0 ? 0 : y + d >= h ? h - 1 : y + d;
          const t = (yy * w + x) * 3;
          const wt = k[d + radius];
          r += temp[t] * wt;
          g += temp[t + 1] * wt;
          b += temp[t + 2] * wt;
        }
        const o = (y * w + x) * 4;
        out[o] = r;
        out[o + 1] = g;
        out[o + 2] = b;
        out[o + 3] = 255;
      }
    }
    return out;
  }

  // Pillow's UnsharpMask: out = src + amount * (src - blur) where |diff| >= threshold.
  function unsharpMask(src, w, h, radius, amount, threshold) {
    const blur = gaussianBlur(src, w, h, radius);
    const out = copy(src);
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      for (let ch = 0; ch < 3; ch++) {
        const d = src[o + ch] - blur[o + ch];
        if (Math.abs(d) >= threshold) out[o + ch] = src[o + ch] + amount * d;
      }
    }
    return out;
  }

  // ---- deterministic Gaussian noise ----

  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function normalSampler(rng) {
    let spare = null;
    return function () {
      if (spare !== null) {
        const s = spare;
        spare = null;
        return s;
      }
      let u = 0;
      while (u === 0) u = rng();
      const v = rng();
      const mag = Math.sqrt(-2 * Math.log(u));
      spare = mag * Math.sin(2 * Math.PI * v);
      return mag * Math.cos(2 * Math.PI * v);
    };
  }

  function addGaussianNoise(src, w, h, sigma, seed) {
    const rng = mulberry32(seed === undefined ? 42 : seed);
    const normal = normalSampler(rng);
    const out = copy(src);
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      out[o] = src[o] + normal() * sigma;
      out[o + 1] = src[o + 1] + normal() * sigma;
      out[o + 2] = src[o + 2] + normal() * sigma;
    }
    return out;
  }

  // ---- colour quantisation (median cut, 5 bits/channel histogram) ----

  function quantize(src, w, h, maxColors) {
    const BINS = 32768;
    const hist = new Uint32Array(BINS);
    const sr = new Float64Array(BINS);
    const sg = new Float64Array(BINS);
    const sb = new Float64Array(BINS);
    for (let i = 0; i < w * h; i++) {
      const p = i * 4;
      const r = src[p];
      const g = src[p + 1];
      const b = src[p + 2];
      const bin = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
      hist[bin]++;
      sr[bin] += r;
      sg[bin] += g;
      sb[bin] += b;
    }
    const occupied = [];
    for (let bin = 0; bin < BINS; bin++) if (hist[bin]) occupied.push(bin);
    if (occupied.length <= maxColors) return copy(src);

    function makeBox(bins) {
      let rmin = 31;
      let rmax = 0;
      let gmin = 31;
      let gmax = 0;
      let bmin = 31;
      let bmax = 0;
      let count = 0;
      for (let i = 0; i < bins.length; i++) {
        const bin = bins[i];
        const r = bin >> 10;
        const g = (bin >> 5) & 31;
        const b = bin & 31;
        if (r < rmin) rmin = r;
        if (r > rmax) rmax = r;
        if (g < gmin) gmin = g;
        if (g > gmax) gmax = g;
        if (b < bmin) bmin = b;
        if (b > bmax) bmax = b;
        count += hist[bin];
      }
      return { bins, count, rmin, rmax, gmin, gmax, bmin, bmax };
    }

    let boxes = [makeBox(occupied)];
    while (boxes.length < maxColors) {
      let bi = -1;
      let best = -1;
      for (let i = 0; i < boxes.length; i++) {
        if (boxes[i].bins.length > 1 && boxes[i].count > best) {
          best = boxes[i].count;
          bi = i;
        }
      }
      if (bi < 0) break;
      const box = boxes[bi];
      const rr = box.rmax - box.rmin;
      const gr = box.gmax - box.gmin;
      const br = box.bmax - box.bmin;
      let channel;
      if (rr >= gr && rr >= br) channel = 10;
      else if (gr >= br) channel = 5;
      else channel = 0;
      const sorted = box.bins.slice().sort((a, b) => ((a >> channel) & 31) - ((b >> channel) & 31));
      const half = box.count / 2;
      let acc = 0;
      let split = 1;
      for (let i = 0; i < sorted.length - 1; i++) {
        acc += hist[sorted[i]];
        split = i + 1;
        if (acc >= half) break;
      }
      const left = sorted.slice(0, split);
      const right = sorted.slice(split);
      boxes.splice(bi, 1, makeBox(left), makeBox(right));
    }

    const palette = boxes.map((box) => {
      let r = 0;
      let g = 0;
      let b = 0;
      let c = 0;
      for (let i = 0; i < box.bins.length; i++) {
        const bin = box.bins[i];
        c += hist[bin];
        r += sr[bin];
        g += sg[bin];
        b += sb[bin];
      }
      return [r / c, g / c, b / c];
    });

    const lut = new Int16Array(BINS).fill(-1);
    const out = copy(src);
    for (let i = 0; i < w * h; i++) {
      const p = i * 4;
      const bin = ((src[p] >> 3) << 10) | ((src[p + 1] >> 3) << 5) | (src[p + 2] >> 3);
      let pi = lut[bin];
      if (pi < 0) {
        // compare at the bin centre, so every pixel in the bin shares one lookup
        const r = ((bin >> 10) << 3) + 4;
        const g = (((bin >> 5) & 31) << 3) + 4;
        const b = ((bin & 31) << 3) + 4;
        let bd = Infinity;
        for (let k = 0; k < palette.length; k++) {
          const dr = r - palette[k][0];
          const dg = g - palette[k][1];
          const db = b - palette[k][2];
          const d = dr * dr + dg * dg + db * db;
          if (d < bd) {
            bd = d;
            pi = k;
          }
        }
        lut[bin] = pi;
      }
      out[p] = palette[pi][0];
      out[p + 1] = palette[pi][1];
      out[p + 2] = palette[pi][2];
      out[p + 3] = 255;
    }
    return out;
  }

  // ---- visible logo detection + inpainting ----

  function analyzeImageStats(src, w, h) {
    const hist = new Uint32Array(256);
    const satHist = new Uint32Array(256);
    let totalBright = 0;
    let totalSat = 0;
    let count = 0;

    // Sample every 4th pixel for speed (still statistically significant)
    for (let i = 0; i < w * h; i += 4) {
      const o = i * 4;
      const r = src[o];
      const g = src[o + 1];
      const b = src[o + 2];
      const brightness = (r + g + b) / 3;
      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      const sat = mx > 0 ? (mx - mn) / mx : 0;

      hist[Math.floor(brightness)]++;
      satHist[Math.floor(sat * 255)]++;
      totalBright += brightness;
      totalSat += sat;
      count++;
    }

    const avgBright = totalBright / count;
    const avgSat = totalSat / count;

    // Find outlier brightness (likely UI elements/logos)
    let maxCount = 0;
    let peakBright = 128;
    for (let i = 0; i < 256; i++) {
      if (hist[i] > maxCount) {
        maxCount = hist[i];
        peakBright = i;
      }
    }

    return { avgBright, avgSat, peakBright, maxCount };
  }

  function detectLogo(src, w, h) {
    const x0 = Math.floor(w * LOGO_REGION);
    const y0 = Math.floor(h * LOGO_REGION);
    const rw = w - x0;
    const rh = h - y0;
    if (rw < 8 || rh < 8) return null;

    const cand = new Uint8Array(rw * rh);
    let total = 0;
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        const p = ((y + y0) * w + (x + x0)) * 4;
        const r = src[p];
        const g = src[p + 1];
        const b = src[p + 2];
        const mx = r > g ? (r > b ? r : b) : g > b ? g : b;
        const mn = r < g ? (r < b ? r : b) : g < b ? g : b;
        const sat = mx > 0 ? (mx - mn) / mx : 0;
        const bgWhite = mx > 240 && sat < 0.12;
        if (sat < 0.85 && mx > 80 && !bgWhite) {
          cand[y * rw + x] = 1;
          total++;
        }
      }
    }
    if (total < 20) return null;

    const labels = new Int32Array(rw * rh);
    const stack = new Int32Array(rw * rh);
    let labelId = 0;
    let best = null;

    for (let start = 0; start < cand.length; start++) {
      if (!cand[start] || labels[start]) continue;
      labelId++;
      let sp = 0;
      stack[sp++] = start;
      labels[start] = labelId;
      let area = 0;
      let minx = rw;
      let maxx = -1;
      let miny = rh;
      let maxy = -1;
      while (sp > 0) {
        const idx = stack[--sp];
        const x = idx % rw;
        const y = (idx / rw) | 0;
        area++;
        if (x < minx) minx = x;
        if (x > maxx) maxx = x;
        if (y < miny) miny = y;
        if (y > maxy) maxy = y;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= rh) continue;
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = x + dx;
            if (nx < 0 || nx >= rw) continue;
            const ni = ny * rw + nx;
            if (cand[ni] && !labels[ni]) {
              labels[ni] = labelId;
              stack[sp++] = ni;
            }
          }
        }
      }

      const bw = maxx - minx + 1;
      const bh = maxy - miny + 1;
      if (area < LOGO_MIN_AREA || area > LOGO_MAX_AREA) continue;
      if (minx === 0 || miny === 0 || maxx === rw - 1 || maxy === rh - 1) continue;
      const aspect = bw / Math.max(bh, 1);
      if (aspect < 0.25 || aspect > 4.0) continue;
      if (area / Math.max(bw * bh, 1) < 0.10) continue;
      if (!best || area > best.area) {
        best = { labelId, area, minx, miny, maxx, maxy };
      }
    }
    if (!best) return null;

    const mask = new Uint8Array(w * h);
    for (let y = 0; y < rh; y++) {
      for (let x = 0; x < rw; x++) {
        if (labels[y * rw + x] === best.labelId) mask[(y + y0) * w + (x + x0)] = 1;
      }
    }
    return {
      mask,
      box: [best.minx + x0, best.miny + y0, best.maxx + x0 + 1, best.maxy + y0 + 1]
    };
  }

  function dilate(mask, w, h, iterations) {
    let cur = mask;
    for (let it = 0; it < iterations; it++) {
      const next = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const i = y * w + x;
          if (cur[i]) {
            next[i] = 1;
            continue;
          }
          let on = 0;
          for (let dy = -1; dy <= 1 && !on; dy++) {
            const yy = y + dy;
            if (yy < 0 || yy >= h) continue;
            for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx;
              if (xx < 0 || xx >= w) continue;
              if (cur[yy * w + xx]) {
                on = 1;
                break;
              }
            }
          }
          if (on) next[i] = 1;
        }
      }
      cur = next;
    }
    return cur;
  }

  // Fill masked pixels by Gauss-Seidel harmonic diffusion from the surrounding
  // pixels (the clean.py fallback when OpenCV is unavailable).
  function inpaint(src, w, h, mask) {
    const dil = dilate(mask, w, h, 3);
    let bx0 = w;
    let bx1 = -1;
    let by0 = h;
    let by1 = -1;
    let unknown = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!dil[y * w + x]) continue;
        unknown++;
        if (x < bx0) bx0 = x;
        if (x > bx1) bx1 = x;
        if (y < by0) by0 = y;
        if (y > by1) by1 = y;
      }
    }
    if (!unknown) return copy(src);
    if (unknown === w * h) return copy(src);

    const work = new Float32Array(w * h * 3);
    for (let i = 0; i < w * h; i++) {
      const o = i * 4;
      work[i * 3] = src[o];
      work[i * 3 + 1] = src[o + 1];
      work[i * 3 + 2] = src[o + 2];
    }

    // Seed unknown pixels with the mean of the known pixels around the mask.
    let mr = 0;
    let mg = 0;
    let mb = 0;
    let mc = 0;
    for (let y = by0; y <= by1; y++) {
      for (let x = bx0; x <= bx1; x++) {
        const i = y * w + x;
        if (dil[i]) continue;
        mr += work[i * 3];
        mg += work[i * 3 + 1];
        mb += work[i * 3 + 2];
        mc++;
      }
    }
    if (!mc) {
      for (let y = by0; y <= by1; y++) {
        for (let x = bx0; x <= bx1; x++) {
          const i = y * w + x;
          mr += work[i * 3];
          mg += work[i * 3 + 1];
          mb += work[i * 3 + 2];
          mc++;
        }
      }
    }
    mr /= mc;
    mg /= mc;
    mb /= mc;
    for (let y = by0; y <= by1; y++) {
      for (let x = bx0; x <= bx1; x++) {
        const i = y * w + x;
        if (!dil[i]) continue;
        work[i * 3] = mr;
        work[i * 3 + 1] = mg;
        work[i * 3 + 2] = mb;
      }
    }

    // Harmonic diffusion with limited iterations (prevent hang)
    const maskSize = unknown;
    const iterations = Math.min(500, maskSize * 5);  // Max 500 iterations, prevent hang

    for (let it = 0; it < iterations; it++) {
      for (let y = by0; y <= by1; y++) {
        for (let x = bx0; x <= bx1; x++) {
          const i = y * w + x;
          if (!dil[i]) continue;
          let r = 0;
          let g = 0;
          let b = 0;
          let c = 0;
          // 8-neighbor connectivity for better convergence
          for (let dy = -1; dy <= 1; dy++) {
            const ny = y + dy;
            if (ny < 0 || ny >= h) continue;
            for (let dx = -1; dx <= 1; dx++) {
              if (!dx && !dy) continue;
              const nx = x + dx;
              if (nx < 0 || nx >= w) continue;
              const ni = ny * w + nx;
              const p = ni * 3;
              r += work[p];
              g += work[p + 1];
              b += work[p + 2];
              c++;
            }
          }
          work[i * 3] = r / c;
          work[i * 3 + 1] = g / c;
          work[i * 3 + 2] = b / c;
        }
      }
    }

    const out = copy(src);
    for (let y = by0; y <= by1; y++) {
      for (let x = bx0; x <= bx1; x++) {
        const i = y * w + x;
        if (!dil[i]) continue;
        out[i * 4] = work[i * 3];
        out[i * 4 + 1] = work[i * 3 + 1];
        out[i * 4 + 2] = work[i * 3 + 2];
        out[i * 4 + 3] = 255;
      }
    }
    return out;
  }

  function detectUIElements(src, w, h) {
    // Inverse approach: target edges & corners where UI typically appears
    // UI elements are usually at: top/bottom bands, left/right edges, 4 corners

    const regions = [];

    // Define UI-prone zones with overlap to ensure coverage
    const zones = [
      // Top band - expanded
      { x0: 0, y0: 0, x1: w, y1: Math.floor(h * 0.2), minSize: 12 },
      // Bottom band - expanded
      { x0: 0, y0: Math.floor(h * 0.8), x1: w, y1: h, minSize: 12 },
      // Left edge - expanded
      { x0: 0, y0: 0, x1: Math.floor(w * 0.2), y1: h, minSize: 8 },
      // Right edge - expanded
      { x0: Math.floor(w * 0.8), y0: 0, x1: w, y1: h, minSize: 8 },
      // 4 corners - larger
      { x0: 0, y0: 0, x1: Math.floor(w * 0.35), y1: Math.floor(h * 0.35), minSize: 6 },
      { x0: Math.floor(w * 0.65), y0: 0, x1: w, y1: Math.floor(h * 0.35), minSize: 6 },
      { x0: 0, y0: Math.floor(h * 0.65), x1: Math.floor(w * 0.35), y1: h, minSize: 6 },
      { x0: Math.floor(w * 0.65), y0: Math.floor(h * 0.65), x1: w, y1: h, minSize: 6 }
    ];

    for (const zone of zones) {
      const zoneRegions = detectOutliersInZone(src, w, h, zone);
      regions.push(...zoneRegions);
    }

    return regions;
  }

  function detectOutliersInZone(src, w, h, zone) {
    const { x0, y0, x1, y1, minSize } = zone;
    const regions = [];

    // Find local average color in this zone
    let sumR = 0, sumG = 0, sumB = 0, count = 0;
    for (let y = y0; y < y1; y += 3) {
      for (let x = x0; x < x1; x += 3) {
        const p = y * w + x;
        const o = p * 4;
        sumR += src[o];
        sumG += src[o + 1];
        sumB += src[o + 2];
        count++;
      }
    }

    const avgColor = {
      r: Math.floor(sumR / count),
      g: Math.floor(sumG / count),
      b: Math.floor(sumB / count)
    };

    // Find pixels that deviate significantly
    const devMask = new Uint8Array(w * h);
    let devCount = 0;

    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const p = y * w + x;
        const o = p * 4;
        const r = src[o], g = src[o + 1], b = src[o + 2];

        const dr = r - avgColor.r;
        const dg = g - avgColor.g;
        const db = b - avgColor.b;
        const dev = Math.sqrt(dr * dr + dg * dg + db * db);

        if (dev > 18) {
          devMask[p] = 1;
          devCount++;
        }
      }
    }

    if (devCount < minSize) return regions;

    // CCL within zone
    const labels = new Int32Array(w * h);
    let regionId = 0;

    for (let y = y0; y < y1; y++) {
      for (let x = x0; x < x1; x++) {
        const p = y * w + x;
        if (!devMask[p] || labels[p]) continue;

        const region = { pixels: [], minx: x1, maxx: x0, miny: y1, maxy: y0 };
        const queue = [p];
        labels[p] = ++regionId;

        while (queue.length > 0) {
          const pp = queue.shift();
          const xx = pp % w, yy = Math.floor(pp / w);

          if (xx >= x0 && xx < x1 && yy >= y0 && yy < y1) {
            region.pixels.push(pp);
            region.minx = Math.min(region.minx, xx);
            region.maxx = Math.max(region.maxx, xx);
            region.miny = Math.min(region.miny, yy);
            region.maxy = Math.max(region.maxy, yy);

            const neighbors = [pp - 1, pp + 1, pp - w, pp + w];
            for (const np of neighbors) {
              if (np >= 0 && np < w * h && devMask[np] && !labels[np]) {
                labels[np] = regionId;
                queue.push(np);
              }
            }
          }
        }

        if (region.pixels.length >= minSize) {
          regions.push(region);
        }
      }
    }

    return regions;
  }

  function removeLogo(src, w, h) {
    let result = copy(src);

    // Fast single-pass corner detection (prevent hang)
    const corners = [
      { x0: 0.6, y0: 0.6 },
      { x0: 0.6, y0: 0 },
      { x0: 0, y0: 0.6 },
      { x0: 0, y0: 0 }
    ];

    for (const corner of corners) {
      const found = detectLogoInCorner(result, w, h, corner);
      if (!found) continue;
      result = inpaint(result, w, h, found.mask);  // Single inpaint per corner
    }

    return { data: result, box: null };
  }

  function detectLogoInCorner(src, w, h, corner) {
    const size = 0.35;
    const x0 = Math.floor(w * corner.x0);
    const y0 = Math.floor(h * corner.y0);
    const x1 = Math.floor(x0 + w * size);
    const y1 = Math.floor(y0 + h * size);

    // Scan for bright/low-saturation regions in corner
    let maxPixels = 0;
    let centerX = -1, centerY = -1;

    const scanSize = 30;
    for (let cy = y0 + scanSize; cy < y1 - scanSize; cy += 5) {
      for (let cx = x0 + scanSize; cx < x1 - scanSize; cx += 5) {
        let count = 0;
        for (let dy = -scanSize; dy <= scanSize; dy++) {
          for (let dx = -scanSize; dx <= scanSize; dx++) {
            const y = cy + dy;
            const x = cx + dx;
            if (x < 0 || x >= w || y < 0 || y >= h) continue;

            const p = y * w + x;
            const o = p * 4;
            const r = src[o];
            const g = src[o + 1];
            const b = src[o + 2];
            const mx = Math.max(r, g, b);
            const mn = Math.min(r, g, b);
            const sat = mx > 0 ? (mx - mn) / mx : 0;

            if (sat < 0.85 && mx > 80) {
              count++;
            }
          }
        }

        if (count > maxPixels) {
          maxPixels = count;
          centerX = cx;
          centerY = cy;
        }
      }
    }

    if (maxPixels < 100) return null;

    // Create mask around detected center
    const mask = new Uint8Array(w * h);
    const radius = 25;
    for (let y = Math.max(0, centerY - radius); y < Math.min(h, centerY + radius); y++) {
      for (let x = Math.max(0, centerX - radius); x < Math.min(w, centerX + radius); x++) {
        mask[y * w + x] = 1;
      }
    }

    return { mask };
  }

  // ---- degradation presets ----

  // opts.jpeg(data, w, h, quality) -> Promise<{data,w,h}> does the JPEG cycle
  // (canvas has the codec; this file stays DOM-free). Without it, the JPEG
  // cycles are skipped.
  async function degrade(src, w, h, strength, opts) {
    opts = opts || {};
    const seed = opts.seed === undefined ? 42 : opts.seed;

    if (strength === 'off' || strength === 'metadata') {
      return { data: copy(src), w, h };
    }

    if (strength === 'mild') {
      const small = resizeLanczos(src, w, h, Math.max(1, Math.floor(w * 0.9)), Math.max(1, Math.floor(h * 0.9)));
      return resizeLanczos(small.data, small.w, small.h, w, h);
    }

    if (strength === 'medium') {
      const c = crop(src, w, h, 0.02);
      const small = resizeLanczos(c.data, c.w, c.h, Math.max(1, Math.floor(c.w * 0.7)), Math.max(1, Math.floor(c.h * 0.7)));
      const up = resizeLanczos(small.data, small.w, small.h, c.w, c.h);
      const med = medianFilter(up.data, up.w, up.h);
      return { data: addGaussianNoise(med, up.w, up.h, 2.0, seed), w: up.w, h: up.h };
    }

    if (strength === 'strong') {
      const c = crop(src, w, h, 0.03);
      const small = resizeLanczos(c.data, c.w, c.h, Math.max(1, Math.floor(c.w * 0.6)), Math.max(1, Math.floor(c.h * 0.6)));
      let r = resizeLanczos(small.data, small.w, small.h, c.w, c.h);
      r = { data: gaussianBlur(r.data, r.w, r.h, 0.5), w: r.w, h: r.h };
      r = { data: medianFilter(r.data, r.w, r.h), w: r.w, h: r.h };
      if (typeof opts.jpeg === 'function') {
        for (const q of [75, 70]) {
          r = await opts.jpeg(r.data, r.w, r.h, q);
        }
      }
      const q = quantize(r.data, r.w, r.h, 160);
      const sharp = unsharpMask(q, r.w, r.h, 1.5, 0.8, 1.5);
      return { data: addGaussianNoise(sharp, r.w, r.h, 2.5, seed), w: r.w, h: r.h };
    }

    throw new Error('unknown strength: ' + strength);
  }

  // True when the chosen settings change the saved pixels at all.
  function cleaningActive(opts) {
    if (!opts) return false;
    return Boolean(opts.removeLogo) || (opts.strength && opts.strength !== 'off');
  }

  return {
    compositeOnWhite,
    resizeLanczos,
    crop,
    medianFilter,
    gaussianBlur,
    unsharpMask,
    addGaussianNoise,
    quantize,
    detectLogo,
    removeLogo,
    degrade,
    cleaningActive
  };
})();

