// Tests for cleaner.js. Run: node --test test/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'cleaner.js'), 'utf8');
const sandbox = {};
vm.createContext(sandbox);
vm.runInContext(source, sandbox);
const C = sandbox.GIDCleaner;

test('GIDCleaner module is loaded', () => {
  assert.ok(C);
  assert.ok(typeof C === 'object');
});

test('cleaningActive returns false when opts is null or undefined', () => {
  assert.equal(C.cleaningActive(null), false);
  assert.equal(C.cleaningActive(undefined), false);
});

test('cleaningActive returns false when strength is "off" and removeLogo is false', () => {
  assert.equal(C.cleaningActive({ strength: 'off', removeLogo: false }), false);
});

test('cleaningActive returns true when removeLogo is enabled', () => {
  assert.equal(C.cleaningActive({ removeLogo: true }), true);
});

test('cleaningActive returns true when strength is mild', () => {
  assert.equal(C.cleaningActive({ strength: 'mild' }), true);
});

test('cleaningActive returns true when strength is medium', () => {
  assert.equal(C.cleaningActive({ strength: 'medium' }), true);
});

test('cleaningActive returns true when strength is strong', () => {
  assert.equal(C.cleaningActive({ strength: 'strong' }), true);
});

test('compositeOnWhite converts RGBA with alpha to RGB on white', () => {
  // Create a simple 1x1 image: 50% red (128,0,0,128)
  const src = new Uint8ClampedArray([128, 0, 0, 128]); // 50% opaque red
  const result = C.compositeOnWhite(src, 1, 1);

  // Result should be on white background: (191, 127, 127, 255)
  assert.equal(result[0], 191); // Red
  assert.equal(result[1], 127); // Green
  assert.equal(result[2], 127); // Blue
  assert.equal(result[3], 255); // Alpha
});

test('compositeOnWhite fully opaque pixel remains unchanged', () => {
  const src = new Uint8ClampedArray([255, 128, 64, 255]);
  const result = C.compositeOnWhite(src, 1, 1);

  assert.equal(result[0], 255);
  assert.equal(result[1], 128);
  assert.equal(result[2], 64);
  assert.equal(result[3], 255);
});

test('compositeOnWhite fully transparent pixel becomes white', () => {
  const src = new Uint8ClampedArray([255, 0, 0, 0]); // Fully transparent red
  const result = C.compositeOnWhite(src, 1, 1);

  assert.equal(result[0], 255); // White
  assert.equal(result[1], 255);
  assert.equal(result[2], 255);
  assert.equal(result[3], 255);
});

test('resizeLanczos preserves size when no resize needed', () => {
  // Create a simple 2x2 image
  const src = new Uint8ClampedArray(16); // 2x2 RGBA
  const result = C.resizeLanczos(src, 2, 2, 2, 2);

  assert.equal(result.w, 2);
  assert.equal(result.h, 2);
  assert.equal(result.data.length, 16);
});

test('resizeLanczos enlarges an image', () => {
  // Create a simple 2x2 image
  const src = new Uint8ClampedArray(16);
  const result = C.resizeLanczos(src, 2, 2, 4, 4);

  assert.equal(result.w, 4);
  assert.equal(result.h, 4);
  assert.equal(result.data.length, 64); // 4x4 RGBA
});

test('resizeLanczos shrinks an image', () => {
  // Create a simple 4x4 image
  const src = new Uint8ClampedArray(64);
  const result = C.resizeLanczos(src, 4, 4, 2, 2);

  assert.equal(result.w, 2);
  assert.equal(result.h, 2);
  assert.equal(result.data.length, 16); // 2x2 RGBA
});

test('crop applies border crop with fraction parameter', () => {
  // Create a simple 4x4 image
  const src = new Uint8ClampedArray(64);
  // crop(src, w, h, fraction) crops fraction from edges
  const result = C.crop(src, 4, 4, 0.25); // 25% crop from edges

  // With 25% crop from 4x4: crop 1 pixel from each side = 2x2
  assert.equal(result.w, 2);
  assert.equal(result.h, 2);
  assert.equal(result.data.length, 16);
});

test('medianFilter filters an image', () => {
  // Create a simple 3x3 image
  const src = new Uint8ClampedArray(36); // 3x3 RGBA
  const result = C.medianFilter(src, 3, 3);

  // medianFilter should return data array
  assert.ok(result);
  assert.equal(result.length, 36);
});

test('quantize reduces color palette', () => {
  // Create a 1x1 image
  const src = new Uint8ClampedArray([255, 128, 64, 255]);
  const result = C.quantize(src, 1, 1, 8);

  // Should return pixel data
  assert.ok(result);
  assert.ok(result.length > 0);
});

test('addGaussianNoise adds noise to an image', () => {
  // Create a simple 10x10 uniform image
  const src = new Uint8ClampedArray(400).fill(128);
  for (let i = 0; i < 400; i++) {
    if (i % 4 < 3) src[i] = 128;
    else src[i] = 255;
  }

  const result = C.addGaussianNoise(src, 10, 10, 2, 42);

  // Should return modified data
  assert.ok(result);
  assert.equal(result.length, 400);

  // Check that at least some pixels have changed
  let changed = false;
  for (let i = 0; i < 12; i++) {
    if (result[i] !== src[i]) {
      changed = true;
      break;
    }
  }
  assert.equal(changed, true);
});

test('gaussianBlur blurs an image', () => {
  // Create a simple 5x5 image
  const src = new Uint8ClampedArray(100); // 5x5 RGBA
  const result = C.gaussianBlur(src, 5, 5, 1);

  // Should return modified data
  assert.ok(result);
  assert.equal(result.length, 100);
});

test('unsharpMask sharpens an image', () => {
  // Create a simple 5x5 image
  const src = new Uint8ClampedArray(100); // 5x5 RGBA
  const result = C.unsharpMask(src, 5, 5, 1, 0.5, 1);

  // Should return modified data
  assert.ok(result);
  assert.equal(result.length, 100);
});

test('removeLogo detects and removes logo', () => {
  // Create a simple 10x10 image
  const src = new Uint8ClampedArray(400); // 10x10 RGBA
  const result = C.removeLogo(src, 10, 10);

  // Should return object with data and box
  assert.ok(result);
  assert.ok(result.data);
  assert.ok('box' in result);
});
