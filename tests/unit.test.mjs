import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampPageNumber,
  computeHighQualityOutputScale,
  computePageScale,
  computePageLayoutBox,
  detectHorizontalInkBounds,
  MAX_CANVAS_DIM,
  MAX_CANVAS_PIXELS,
} from '../src/shared/zoomMath.mjs';

test('computePageScale fills exact viewport width in fullscreen edge-width mode', () => {
  const scale = computePageScale({
    pageWidth: 612,
    pageHeight: 792,
    viewportWidth: 1920,
    viewportHeight: 1080,
    zoomMode: 'edge-width',
    isFullScreen: true,
  });

  assert.equal(scale, 1920 / 612);
  assert.ok(Math.abs(612 * scale - 1920) < 1e-6);
});

test('computePageScale removes padding in fullscreen even when zoomMode is fit-width', () => {
  const scaleFull = computePageScale({
    pageWidth: 595,
    pageHeight: 842,
    viewportWidth: 1536,
    viewportHeight: 864,
    zoomMode: 'fit-width',
    isFullScreen: true,
    windowedHorizontalPadding: 64,
  });

  assert.equal(scaleFull, 1536 / 595);

  const scaleWindowed = computePageScale({
    pageWidth: 595,
    pageHeight: 842,
    viewportWidth: 1536,
    viewportHeight: 864,
    zoomMode: 'fit-width',
    isFullScreen: false,
    windowedHorizontalPadding: 64,
  });

  assert.equal(scaleWindowed, (1536 - 64) / 595);
});

test('computePageLayoutBox snaps edge-to-edge width cleanly to viewportWidth without horizontal gap', () => {
  const scale = computePageScale({
    pageWidth: 612,
    pageHeight: 792,
    viewportWidth: 1366,
    viewportHeight: 768,
    zoomMode: 'edge-width',
    isFullScreen: true,
  });

  const box = computePageLayoutBox({
    pageWidth: 612,
    pageHeight: 792,
    scale,
    viewportWidth: 1366,
    edgeToEdge: true,
    devicePixelRatio: 1.5,
  });

  assert.equal(box.cssWidth, 1366);
  assert.ok(box.cssHeight > 1700);
  assert.equal(box.offsetLeft, 0);
  assert.equal(box.outputScale, 3.0);
  assert.equal(box.canvasWidth, Math.round(1366 * 3.0));
});

test('computeHighQualityOutputScale supersamples standard pages and respects canvas limits', () => {
  const laptop1080 = computeHighQualityOutputScale(1536, 1988, 1.25, 2.0);
  assert.equal(laptop1080, 2.5);
  assert.equal(Math.round(1536 * laptop1080), 3840);

  const hugeZoom = computeHighQualityOutputScale(6000, 8000, 1.5, 2.0);
  assert.ok(Math.round(6000 * hugeZoom) <= MAX_CANVAS_DIM);
  assert.ok(Math.round(8000 * hugeZoom) <= MAX_CANVAS_DIM);
  assert.ok(6000 * hugeZoom * (8000 * hugeZoom) <= MAX_CANVAS_PIXELS + 1e4);
});

test('detectHorizontalInkBounds detects wide white margins and computes trim bounds', () => {
  const width = 100;
  const height = 50;
  const rgba = new Uint8ClampedArray(width * height * 4);
  // Fill pure white
  rgba.fill(255);
  // Draw dark content only in x=[20..79]
  for (let y = 10; y < 40; y++) {
    for (let x = 20; x < 80; x++) {
      const idx = (y * width + x) * 4;
      rgba[idx] = 20;
      rgba[idx + 1] = 20;
      rgba[idx + 2] = 20;
      rgba[idx + 3] = 255;
    }
  }

  const bounds = detectHorizontalInkBounds(rgba, width, height, { safetyPadRatio: 0.02 });
  assert.ok(bounds !== null);
  assert.ok(Math.abs(bounds.leftRatio - 0.18) < 1e-6);
  assert.ok(Math.abs(bounds.rightRatio - 0.82) < 1e-6);

  const trimmedScale = computePageScale({
    pageWidth: 600,
    pageHeight: 800,
    viewportWidth: 1920,
    viewportHeight: 1080,
    zoomMode: 'edge-width',
    isFullScreen: true,
    trimBounds: bounds,
  });

  const box = computePageLayoutBox({
    pageWidth: 600,
    pageHeight: 800,
    scale: trimmedScale,
    viewportWidth: 1920,
    edgeToEdge: true,
    trimBounds: bounds,
  });

  assert.equal(box.cssWidth, 1920);
  assert.ok(box.offsetLeft < 0);
  assert.ok(box.fullRenderedWidth > 1920);
});

test('clampPageNumber handles edge inputs gracefully', () => {
  assert.equal(clampPageNumber(0, 10), 1);
  assert.equal(clampPageNumber(-5, 10), 1);
  assert.equal(clampPageNumber(42, 10), 10);
  assert.equal(clampPageNumber(4.9, 10), 4);
  assert.equal(clampPageNumber(NaN, 10), 1);
});
