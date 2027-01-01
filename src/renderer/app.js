import * as pdfjsLib from '../../node_modules/pdfjs-dist/build/pdf.mjs';
import {
  clamp,
  clampPageNumber,
  computePageLayoutBox,
  computePageScale,
  detectHorizontalInkBounds,
} from '../shared/zoomMath.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = '../../node_modules/pdfjs-dist/build/pdf.worker.mjs';

const MAX_RENDERED_PAGES = 8;

const el = {
  topHoverZone: document.getElementById('top-hover-zone'),
  toolbar: document.getElementById('toolbar'),
  btnSidebar: document.getElementById('btn-sidebar'),
  btnOpen: document.getElementById('btn-open'),
  btnWelcomeOpen: document.getElementById('btn-welcome-open'),
  docTitle: document.getElementById('doc-title'),
  btnPrev: document.getElementById('btn-prev'),
  inputPage: document.getElementById('input-page'),
  totalPages: document.getElementById('total-pages'),
  btnNext: document.getElementById('btn-next'),
  btnZoomOut: document.getElementById('btn-zoom-out'),
  selectZoom: document.getElementById('select-zoom'),
  btnZoomIn: document.getElementById('btn-zoom-in'),
  btnFind: document.getElementById('btn-find'),
  btnRotate: document.getElementById('btn-rotate'),
  btnTrim: document.getElementById('btn-trim'),
  btnNight: document.getElementById('btn-night'),
  btnFullscreen: document.getElementById('btn-fullscreen'),
  iconFsEnter: document.getElementById('icon-fs-enter'),
  iconFsExit: document.getElementById('icon-fs-exit'),
  labelFullscreen: document.getElementById('label-fullscreen'),

  findBar: document.getElementById('find-bar'),
  findInput: document.getElementById('find-input'),
  findStatus: document.getElementById('find-status'),
  btnFindPrev: document.getElementById('btn-find-prev'),
  btnFindNext: document.getElementById('btn-find-next'),
  btnFindClose: document.getElementById('btn-find-close'),

  sidebar: document.getElementById('sidebar'),
  tabThumbnails: document.getElementById('tab-thumbnails'),
  tabOutline: document.getElementById('tab-outline'),
  thumbnailsPane: document.getElementById('thumbnails-pane'),
  outlinePane: document.getElementById('outline-pane'),

  viewerContainer: document.getElementById('viewer-container'),
  welcomeScreen: document.getElementById('welcome-screen'),
  recentSection: document.getElementById('recent-section'),
  recentList: document.getElementById('recent-list'),
  pagesStack: document.getElementById('pages-stack'),

  fsScrollTrack: document.getElementById('fs-scroll-track'),
  fsScrollThumb: document.getElementById('fs-scroll-thumb'),
  fsToast: document.getElementById('fs-toast'),
  dropOverlay: document.getElementById('drop-overlay'),
};

const state = {
  pdfDoc: null,
  filePath: null,
  fileName: '',
  totalPages: 0,
  currentPage: 1,
  rotation: 0,

  isFullScreen: false,
  zoomMode: 'fit-width',
  manualScale: 1.0,
  windowedZoomBeforeFs: 'fit-width',
  windowedScaleBeforeFs: 1.0,
  sidebarOpen: false,
  sidebarOpenBeforeFs: false,
  activeSidebarTab: 'thumbnails',
  nightPaper: false,
  trimMargins: false,

  pageRecords: [],
  renderedSet: new Set(),
  trimBoundsCache: new Map(),
  textCache: new Map(),
  searchMatches: [],
  searchIndex: -1,
  searchQuery: '',

  observer: null,
  resizeTimer: null,
  hudHideTimer: null,
  scrollIndicatorTimer: null,
  toastTimer: null,
  pagePersistTimer: null,
  fsLayoutRaf: null,
  renderGeneration: 0,
};

function setDocumentControlsEnabled(enabled) {
  el.btnSidebar.disabled = !enabled;
  el.btnPrev.disabled = !enabled;
  el.inputPage.disabled = !enabled;
  el.btnNext.disabled = !enabled;
  el.btnZoomOut.disabled = !enabled;
  el.selectZoom.disabled = !enabled;
  el.btnZoomIn.disabled = !enabled;
  el.btnFind.disabled = !enabled;
  el.btnRotate.disabled = !enabled;
  el.btnTrim.disabled = !enabled;
}

function showFullScreenToast() {
  clearTimeout(state.toastTimer);
  el.fsToast.classList.remove('hidden');
  state.toastTimer = setTimeout(() => {
    el.fsToast.classList.add('hidden');
  }, 2600);
}

function setHudVisible(visible) {
  clearTimeout(state.hudHideTimer);
  if (!state.isFullScreen) {
    document.body.classList.remove('hud-visible');
    return;
  }
  if (visible) {
    document.body.classList.add('hud-visible');
  } else if (!el.findBar.classList.contains('hidden')) {
    document.body.classList.add('hud-visible');
  } else {
    state.hudHideTimer = setTimeout(() => {
      document.body.classList.remove('hud-visible');
    }, 320);
  }
}

function updateFsScrollIndicator() {
  if (!state.isFullScreen || !state.pdfDoc) {
    el.fsScrollTrack.classList.add('hidden');
    return;
  }
  el.fsScrollTrack.classList.remove('hidden');
  const container = el.viewerContainer;
  const maxScroll = Math.max(1, container.scrollHeight - container.clientHeight);
  const ratio = clamp(container.scrollTop / maxScroll, 0, 1);
  const trackH = Math.max(40, el.fsScrollTrack.clientHeight);
  const thumbH = clamp((container.clientHeight / Math.max(1, container.scrollHeight)) * trackH, 28, trackH);
  const top = ratio * (trackH - thumbH);

  el.fsScrollThumb.style.height = `${thumbH}px`;
  el.fsScrollThumb.style.transform = `translateY(${top}px)`;

  document.body.classList.add('is-scrolling');
  clearTimeout(state.scrollIndicatorTimer);
  state.scrollIndicatorTimer = setTimeout(() => {
    document.body.classList.remove('is-scrolling');
  }, 900);
}

function updateZoomSelectorUI() {
  if (state.zoomMode === 'edge-width' || state.zoomMode === 'fit-width' || state.zoomMode === 'fit-page') {
    el.selectZoom.value = state.zoomMode;
    return;
  }
  const fixedOption = Array.from(el.selectZoom.options).find(
    (opt) => opt.value !== 'custom' && Math.abs(Number(opt.value) - state.manualScale) < 0.015
  );
  if (fixedOption) {
    el.selectZoom.value = fixedOption.value;
  } else {
    const customOpt = el.selectZoom.querySelector('option[value="custom"]');
    customOpt.textContent = `${Math.round(state.manualScale * 100)}%`;
    el.selectZoom.value = 'custom';
  }
}

function captureAnchorPosition() {
  if (!state.pdfDoc || !state.pageRecords.length) {
    return { page: 1, offsetRatio: 0 };
  }
  const record = state.pageRecords[state.currentPage - 1];
  if (!record) return { page: state.currentPage, offsetRatio: 0 };
  const wrapperTop = record.wrapper.offsetTop;
  const wrapperH = Math.max(1, record.wrapper.offsetHeight);
  const delta = el.viewerContainer.scrollTop - wrapperTop;
  return {
    page: state.currentPage,
    offsetRatio: clamp(delta / wrapperH, 0, 0.99),
  };
}

function restoreAnchorPosition(anchor) {
  if (!anchor || !state.pageRecords.length) return;
  const idx = clampPageNumber(anchor.page, state.totalPages) - 1;
  const record = state.pageRecords[idx];
  if (!record) return;
  const targetTop = record.wrapper.offsetTop + anchor.offsetRatio * record.wrapper.offsetHeight;
  el.viewerContainer.scrollTop = Math.max(0, targetTop);
}

function getEffectiveViewportDims() {
  return {
    width: Math.max(100, el.viewerContainer.clientWidth),
    height: Math.max(100, el.viewerContainer.clientHeight),
  };
}

function computeLayoutForRecord(record) {
  const { width: viewportWidth, height: viewportHeight } = getEffectiveViewportDims();
  const baseW = record.rotationSwap ? record.baseHeight : record.baseWidth;
  const baseH = record.rotationSwap ? record.baseWidth : record.baseHeight;
  const trimKey = `${record.pageNum}:${state.rotation}`;
  const trimBounds = state.trimMargins ? state.trimBoundsCache.get(trimKey) || null : null;

  const scale = computePageScale({
    pageWidth: baseW,
    pageHeight: baseH,
    viewportWidth,
    viewportHeight,
    zoomMode: state.zoomMode,
    manualScale: state.manualScale,
    isFullScreen: state.isFullScreen,
    trimBounds,
  });

  const edgeToEdge =
    state.isFullScreen && (state.zoomMode === 'edge-width' || state.zoomMode === 'fit-width');

  const box = computePageLayoutBox({
    pageWidth: baseW,
    pageHeight: baseH,
    scale,
    viewportWidth,
    edgeToEdge,
    devicePixelRatio: window.devicePixelRatio || 1,
    trimBounds,
  });

  return { scale, box, trimBounds };
}

function applyBoxToWrapper(record, scale, box) {
  const { wrapper, canvas, textLayerDiv } = record;
  wrapper.style.width = `${box.cssWidth}px`;
  wrapper.style.height = `${box.cssHeight}px`;
  wrapper.style.setProperty('--scale-factor', String(scale));

  canvas.style.width = `${box.fullRenderedWidth}px`;
  canvas.style.height = `${box.fullRenderedHeight}px`;
  canvas.style.marginLeft = `${box.offsetLeft}px`;

  textLayerDiv.style.width = `${box.fullRenderedWidth}px`;
  textLayerDiv.style.height = `${box.fullRenderedHeight}px`;
  textLayerDiv.style.left = `${box.offsetLeft}px`;
}

function relayoutAllPages(preserveAnchor = true) {
  if (!state.pdfDoc || !state.pageRecords.length) return;
  clearTimeout(state.resizeTimer);
  state.renderGeneration += 1;
  const anchor = preserveAnchor ? captureAnchorPosition() : null;

  for (const record of state.pageRecords) {
    const { scale, box } = computeLayoutForRecord(record);
    applyBoxToWrapper(record, scale, box);
  }

  if (anchor) {
    restoreAnchorPosition(anchor);
  }
  renderVisiblePages();
}

function cancelRecordRender(record) {
  if (record.renderTask) {
    try {
      record.renderTask.cancel();
    } catch {
      // Ignore cancellation error
    }
    record.renderTask = null;
  }
  if (record.textLayerInstance) {
    try {
      record.textLayerInstance.cancel();
    } catch {
      // Ignore cancellation error
    }
    record.textLayerInstance = null;
  }
}

function evictFarPages(centerPage) {
  if (state.renderedSet.size <= MAX_RENDERED_PAGES) return;
  const sorted = Array.from(state.renderedSet).sort(
    (a, b) => Math.abs(b - centerPage) - Math.abs(a - centerPage)
  );
  while (state.renderedSet.size > MAX_RENDERED_PAGES && sorted.length) {
    const pageToEvict = sorted.shift();
    if (Math.abs(pageToEvict - centerPage) <= 3) break;
    const record = state.pageRecords[pageToEvict - 1];
    if (!record) continue;
    cancelRecordRender(record);
    record.canvas.width = 0;
    record.canvas.height = 0;
    record.textLayerDiv.innerHTML = '';
    record.renderedScale = null;
    record.isRendered = false;
    state.renderedSet.delete(pageToEvict);
  }
}

async function detectTrimBoundsForPage(page, pageNum) {
  const key = `${pageNum}:${state.rotation}`;
  if (state.trimBoundsCache.has(key)) {
    return state.trimBoundsCache.get(key);
  }
  const baseVp = page.getViewport({ scale: 1, rotation: state.rotation });
  const sampleScale = Math.min(1.5, 600 / Math.max(1, baseVp.width));
  const sampleVp = page.getViewport({ scale: sampleScale, rotation: state.rotation });

  const offscreen = document.createElement('canvas');
  offscreen.width = Math.max(1, Math.round(sampleVp.width));
  offscreen.height = Math.max(1, Math.round(sampleVp.height));
  const ctx = offscreen.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, offscreen.width, offscreen.height);

  await page.render({ canvasContext: ctx, viewport: sampleVp }).promise;
  const img = ctx.getImageData(0, 0, offscreen.width, offscreen.height);
  const bounds = detectHorizontalInkBounds(img.data, offscreen.width, offscreen.height);
  state.trimBoundsCache.set(key, bounds);
  return bounds;
}

async function renderPageRecord(record, generation) {
  if (!state.pdfDoc || generation !== state.renderGeneration) return;
  if (record.renderingPromise) {
    if (record.renderingGeneration === generation) {
      return record.renderingPromise;
    }
    record.queuedGeneration = generation;
    cancelRecordRender(record);
    return;
  }

  let completed = false;
  record.renderingGeneration = generation;
  const task = (async () => {
    try {
      const page = record.pdfPage || (await state.pdfDoc.getPage(record.pageNum));
      record.pdfPage = page;

      if (generation !== state.renderGeneration) return;

      // Sync exact base page dimensions (handles mixed-size PDFs accurately)
      const baseVp = page.getViewport({ scale: 1, rotation: 0 });
      record.baseWidth = baseVp.width;
      record.baseHeight = baseVp.height;
      record.rotationSwap = state.rotation % 180 !== 0;

      if (state.trimMargins && !state.trimBoundsCache.has(`${record.pageNum}:${state.rotation}`)) {
        await detectTrimBoundsForPage(page, record.pageNum);
      }
      if (generation !== state.renderGeneration) return;

      const { scale, box } = computeLayoutForRecord(record);
      if (
        record.isRendered &&
        record.renderedScale !== null &&
        Math.abs(record.renderedScale - scale) < 0.002 &&
        record.renderedRotation === state.rotation &&
        record.canvas.width === box.canvasWidth
      ) {
        applyBoxToWrapper(record, scale, box);
        return;
      }

      cancelRecordRender(record);
      applyBoxToWrapper(record, scale, box);

      const viewport = page.getViewport({ scale, rotation: state.rotation });
      const { canvas } = record;
      canvas.width = box.canvasWidth;
      canvas.height = box.canvasHeight;

      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const transform =
        box.outputScale !== 1 ? [box.outputScale, 0, 0, box.outputScale, 0, 0] : null;

      const renderTask = page.render({
        canvasContext: ctx,
        transform,
        viewport,
      });
      record.renderTask = renderTask;
      await renderTask.promise;
      record.renderTask = null;

      if (generation !== state.renderGeneration) return;

      record.renderedScale = scale;
      record.renderedRotation = state.rotation;
      record.isRendered = true;
      state.renderedSet.add(record.pageNum);

      // Render selectable text layer
      record.textLayerDiv.innerHTML = '';
      const textContent = await page.getTextContent();
      if (generation !== state.renderGeneration) return;

      const textLayer = new pdfjsLib.TextLayer({
        textContentSource: textContent,
        container: record.textLayerDiv,
        viewport,
      });
      record.textLayerInstance = textLayer;
      await textLayer.render();
      record.textLayerInstance = null;

      if (state.searchQuery) {
        highlightPageTextLayer(record);
      }

      evictFarPages(state.currentPage);
    } catch (err) {
      if (err?.name !== 'RenderingCancelledException' && err?.name !== 'AbortException') {
        console.error(`Error rendering page ${record.pageNum}:`, err);
      }
    } finally {
      completed = true;
      record.renderingPromise = null;
      record.renderingGeneration = null;
      const queued = record.queuedGeneration;
      record.queuedGeneration = null;
      if (queued && queued === state.renderGeneration && state.pdfDoc) {
        queueMicrotask(() => renderPageRecord(record, queued));
      }
    }
  })();

  if (!completed) {
    record.renderingPromise = task;
  }
  return task;
}

function renderVisiblePages() {
  if (!state.pdfDoc || !state.pageRecords.length) return;
  const generation = state.renderGeneration;
  const viewTop = el.viewerContainer.scrollTop;
  const viewBottom = viewTop + el.viewerContainer.clientHeight;
  const preloadMargin = Math.max(600, el.viewerContainer.clientHeight * 0.8);

  const visible = [];
  for (const record of state.pageRecords) {
    const top = record.wrapper.offsetTop;
    const bottom = top + record.wrapper.offsetHeight;
    if (bottom >= viewTop - preloadMargin && top <= viewBottom + preloadMargin) {
      visible.push(record);
    }
  }

  // Prioritize pages closest to viewport center
  const viewCenter = (viewTop + viewBottom) / 2;
  visible.sort((a, b) => {
    const aDist = Math.abs(a.wrapper.offsetTop + a.wrapper.offsetHeight / 2 - viewCenter);
    const bDist = Math.abs(b.wrapper.offsetTop + b.wrapper.offsetHeight / 2 - viewCenter);
    return aDist - bDist;
  });

  for (const record of visible) {
    renderPageRecord(record, generation);
  }
}

function updateCurrentPageFromScroll() {
  if (!state.pdfDoc || !state.pageRecords.length) return;
  const viewCenter = el.viewerContainer.scrollTop + el.viewerContainer.clientHeight * 0.38;

  let bestPage = state.currentPage;
  let bestDist = Infinity;

  for (const record of state.pageRecords) {
    const top = record.wrapper.offsetTop;
    const bottom = top + record.wrapper.offsetHeight;
    if (viewCenter >= top && viewCenter <= bottom) {
      bestPage = record.pageNum;
      break;
    }
    const dist = Math.min(Math.abs(viewCenter - top), Math.abs(viewCenter - bottom));
    if (dist < bestDist) {
      bestDist = dist;
      bestPage = record.pageNum;
    }
  }

  if (bestPage !== state.currentPage) {
    state.currentPage = bestPage;
    el.inputPage.value = String(bestPage);
    updateActiveThumbnail(bestPage);
    schedulePersistCurrentPage();
  }
}

function schedulePersistCurrentPage() {
  if (!state.filePath) return;
  clearTimeout(state.pagePersistTimer);
  state.pagePersistTimer = setTimeout(() => {
    window.pdfAPI.updateRecentPage(state.filePath, state.currentPage, state.totalPages);
  }, 400);
}

function jumpToPage(pageNum, behavior = 'auto') {
  if (!state.pdfDoc || !state.pageRecords.length) return;
  const targetPage = clampPageNumber(pageNum, state.totalPages);
  const record = state.pageRecords[targetPage - 1];
  if (!record) return;
  state.currentPage = targetPage;
  el.inputPage.value = String(targetPage);
  updateActiveThumbnail(targetPage);
  el.viewerContainer.scrollTo({
    top: record.wrapper.offsetTop,
    behavior,
  });
  schedulePersistCurrentPage();
  renderVisiblePages();
}

function updateActiveThumbnail(pageNum) {
  const prev = el.thumbnailsPane.querySelector('.thumb-item.active');
  if (prev) prev.classList.remove('active');
  const next = el.thumbnailsPane.querySelector(`.thumb-item[data-page="${pageNum}"]`);
  if (next) {
    next.classList.add('active');
    if (state.sidebarOpen && state.activeSidebarTab === 'thumbnails') {
      next.scrollIntoView({ block: 'nearest' });
    }
  }
}

async function buildSidebar(pdfDoc) {
  el.thumbnailsPane.innerHTML = '';
  el.outlinePane.innerHTML = '';

  const frag = document.createDocumentFragment();
  for (let i = 1; i <= pdfDoc.numPages; i++) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = `thumb-item${i === state.currentPage ? ' active' : ''}`;
    item.dataset.page = String(i);

    const thumbCanvas = document.createElement('canvas');
    thumbCanvas.width = 140;
    thumbCanvas.height = 180;
    const label = document.createElement('span');
    label.className = 'thumb-label';
    label.textContent = `Page ${i}`;

    item.append(thumbCanvas, label);
    item.addEventListener('click', () => jumpToPage(i));
    frag.appendChild(item);
  }
  el.thumbnailsPane.appendChild(frag);

  // Lazy render thumbnails when sidebar is visible
  renderVisibleThumbnails();

  try {
    const outline = await pdfDoc.getOutline();
    if (!outline || !outline.length) {
      el.outlinePane.innerHTML = '<div class="outline-empty">No table of contents in this PDF</div>';
      return;
    }
    const listFrag = document.createDocumentFragment();
    const appendItems = (items, depth) => {
      for (const node of items) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'outline-item';
        btn.style.paddingLeft = `${8 + depth * 14}px`;
        btn.textContent = node.title || 'Untitled';
        btn.title = node.title || '';
        btn.addEventListener('click', async () => {
          if (!node.dest) return;
          try {
            const dest = typeof node.dest === 'string' ? await pdfDoc.getDestination(node.dest) : node.dest;
            if (Array.isArray(dest) && dest[0]) {
              const pageIdx = await pdfDoc.getPageIndex(dest[0]);
              jumpToPage(pageIdx + 1);
            }
          } catch {
            // Ignore malformed PDF outline destination
          }
        });
        listFrag.appendChild(btn);
        if (Array.isArray(node.items) && node.items.length) {
          appendItems(node.items, depth + 1);
        }
      }
    };
    appendItems(outline, 0);
    el.outlinePane.appendChild(listFrag);
  } catch {
    el.outlinePane.innerHTML = '<div class="outline-empty">Could not read outline</div>';
  }
}

async function renderVisibleThumbnails() {
  if (!state.pdfDoc || !state.sidebarOpen || state.activeSidebarTab !== 'thumbnails') return;
  const items = el.thumbnailsPane.querySelectorAll('.thumb-item');
  const paneTop = el.thumbnailsPane.scrollTop;
  const paneBottom = paneTop + el.thumbnailsPane.clientHeight + 250;

  for (const item of items) {
    if (item.dataset.rendered === '1') continue;
    const top = item.offsetTop;
    const bottom = top + item.offsetHeight;
    if (bottom < paneTop - 150 || top > paneBottom) continue;
    item.dataset.rendered = '1';
    const pageNum = Number(item.dataset.page);
    const canvas = item.querySelector('canvas');
    try {
      const page = await state.pdfDoc.getPage(pageNum);
      const vp1 = page.getViewport({ scale: 1 });
      const thumbDpr = Math.max(window.devicePixelRatio || 1, 2);
      const scale = (156 * thumbDpr) / Math.max(1, vp1.width);
      const vp = page.getViewport({ scale });
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      const ctx = canvas.getContext('2d', { alpha: false });
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: vp }).promise;
    } catch {
      // Ignore individual thumbnail failure
    }
  }
}

function setSidebarOpen(open) {
  if (!state.pdfDoc) open = false;
  state.sidebarOpen = Boolean(open);
  el.sidebar.classList.toggle('hidden', !state.sidebarOpen || state.isFullScreen);
  el.btnSidebar.classList.toggle('toggle-btn', true);
  el.btnSidebar.setAttribute('aria-pressed', String(state.sidebarOpen));
  if (state.sidebarOpen && !state.isFullScreen) {
    renderVisibleThumbnails();
  }
  if (!state.isFullScreen) {
    requestAnimationFrame(() => relayoutAllPages(true));
  }
}

function applyFullScreenUI(isFull) {
  const wasFull = state.isFullScreen;
  if (wasFull === isFull) return;

  const anchor = captureAnchorPosition();
  state.isFullScreen = isFull;

  document.body.classList.toggle('is-fullscreen', isFull);
  el.iconFsEnter.classList.toggle('hidden', isFull);
  el.iconFsExit.classList.toggle('hidden', !isFull);
  el.labelFullscreen.textContent = isFull ? 'Exit Full Screen' : 'Full Screen';
  el.btnFullscreen.title = isFull
    ? 'Exit Full Screen (Double-click / Esc / F11)'
    : 'Full Screen — Edge-to-Edge Screen Width (Double-click / F11)';

  if (isFull) {
    state.windowedZoomBeforeFs = state.zoomMode;
    state.windowedScaleBeforeFs = state.manualScale;
    state.sidebarOpenBeforeFs = state.sidebarOpen;

    // Entering Full Screen: hide sidebar and immediately extend PDF width to screen edges
    el.sidebar.classList.add('hidden');
    state.zoomMode = 'edge-width';
    updateZoomSelectorUI();
    setHudVisible(false);
    if (state.pdfDoc) {
      showFullScreenToast();
    }
  } else {
    document.body.classList.remove('hud-visible');
    el.fsToast.classList.add('hidden');
    el.fsScrollTrack.classList.add('hidden');

    state.zoomMode = state.windowedZoomBeforeFs || 'fit-width';
    state.manualScale = state.windowedScaleBeforeFs || 1.0;
    updateZoomSelectorUI();

    if (state.sidebarOpenBeforeFs && state.pdfDoc) {
      state.sidebarOpen = true;
      el.sidebar.classList.remove('hidden');
      renderVisibleThumbnails();
    }
  }

  cancelAnimationFrame(state.fsLayoutRaf);
  clearTimeout(state.resizeTimer);
  // Wait one frame for Electron's fullscreen viewport bounds to settle, then re-layout edge-to-edge
  state.fsLayoutRaf = requestAnimationFrame(() => {
    relayoutAllPages(false);
    restoreAnchorPosition(anchor);
    updateFsScrollIndicator();
  });
}

async function openPdfPath(filePath, targetPage = 1) {
  if (!filePath) return;
  try {
    const bytes = await window.pdfAPI.readPdfBytes(filePath);
    const loadingTask = pdfjsLib.getDocument({
      data: bytes,
      cMapUrl: '../../node_modules/pdfjs-dist/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '../../node_modules/pdfjs-dist/standard_fonts/',
      canvasMaxAreaInBytes: 128 * 1024 * 1024,
      maxImageSize: -1,
      useSystemFonts: true,
    });

    const pdfDoc = await loadingTask.promise;

    // Clean up previous document
    for (const rec of state.pageRecords) {
      cancelRecordRender(rec);
    }
    if (state.pdfDoc) {
      try {
        await state.pdfDoc.destroy();
      } catch {
        // Ignore cleanup errors
      }
    }

    state.renderGeneration += 1;
    state.pdfDoc = pdfDoc;
    state.filePath = filePath;
    state.fileName = filePath.split(/[\\/]/).pop() || filePath;
    state.totalPages = pdfDoc.numPages;
    state.rotation = 0;
    state.renderedSet.clear();
    state.trimBoundsCache.clear();
    state.textCache.clear();
    state.searchMatches = [];
    state.searchIndex = -1;
    state.searchQuery = '';
    el.findStatus.textContent = '0 / 0';

    const page1 = await pdfDoc.getPage(1);
    const vp1 = page1.getViewport({ scale: 1, rotation: 0 });

    el.welcomeScreen.classList.add('hidden');
    el.pagesStack.classList.remove('hidden');
    el.pagesStack.innerHTML = '';

    state.pageRecords = [];
    const frag = document.createDocumentFragment();
    for (let i = 1; i <= pdfDoc.numPages; i++) {
      const wrapper = document.createElement('div');
      wrapper.className = 'pdf-page-wrapper';
      wrapper.dataset.page = String(i);

      const canvas = document.createElement('canvas');
      canvas.className = 'pdf-page-canvas';

      const textLayerDiv = document.createElement('div');
      textLayerDiv.className = 'textLayer';

      wrapper.append(canvas, textLayerDiv);
      frag.appendChild(wrapper);

      const record = {
        pageNum: i,
        pdfPage: i === 1 ? page1 : null,
        baseWidth: vp1.width,
        baseHeight: vp1.height,
        rotationSwap: false,
        wrapper,
        canvas,
        textLayerDiv,
        renderTask: null,
        textLayerInstance: null,
        renderingPromise: null,
        renderedScale: null,
        renderedRotation: 0,
        isRendered: false,
      };
      state.pageRecords.push(record);
    }
    el.pagesStack.appendChild(frag);

    el.docTitle.textContent = state.fileName;
    el.docTitle.title = filePath;
    document.title = `${state.fileName} — EdgePDF Reader`;
    el.totalPages.textContent = String(pdfDoc.numPages);
    el.inputPage.max = String(pdfDoc.numPages);

    setDocumentControlsEnabled(true);
    updateZoomSelectorUI();

    const startPage = clampPageNumber(targetPage, pdfDoc.numPages);
    state.currentPage = startPage;
    el.inputPage.value = String(startPage);

    relayoutAllPages(false);
    if (startPage > 1) {
      jumpToPage(startPage);
    } else {
      el.viewerContainer.scrollTop = 0;
    }

    await window.pdfAPI.recordRecentFile({
      path: filePath,
      name: state.fileName,
      lastPage: startPage,
      totalPages: pdfDoc.numPages,
    });
    buildSidebar(pdfDoc);
    renderVisiblePages();
  } catch (err) {
    console.error('Failed to open PDF:', err);
    alert(`Unable to open PDF:\n${err?.message || err}`);
  }
}

async function promptOpenDialog() {
  const picked = await window.pdfAPI.openFileDialog();
  if (picked?.filePath) {
    const recent = await window.pdfAPI.getRecentFiles();
    const match = recent.find((r) => r.path.toLowerCase() === picked.filePath.toLowerCase());
    await openPdfPath(picked.filePath, match?.lastPage || 1);
  }
}

async function loadRecentFilesUI() {
  const recent = await window.pdfAPI.getRecentFiles();
  if (!recent.length) {
    el.recentSection.classList.add('hidden');
    return;
  }
  el.recentSection.classList.remove('hidden');
  el.recentList.innerHTML = '';

  for (const item of recent) {
    const row = document.createElement('div');
    row.className = 'recent-item';
    row.innerHTML = `
      <div class="recent-meta">
        <div class="recent-name"></div>
        <div class="recent-path"></div>
      </div>
      <span class="recent-page-pill"></span>
    `;
    row.querySelector('.recent-name').textContent = item.name;
    row.querySelector('.recent-path').textContent = item.path;
    row.querySelector('.recent-page-pill').textContent = item.totalPages
      ? `Page ${item.lastPage || 1} / ${item.totalPages}`
      : `Page ${item.lastPage || 1}`;

    row.addEventListener('click', () => openPdfPath(item.path, item.lastPage || 1));
    el.recentList.appendChild(row);
  }
}

function setZoomMode(modeOrNumber) {
  if (!state.pdfDoc) return;
  if (modeOrNumber === 'edge-width' || modeOrNumber === 'fit-width' || modeOrNumber === 'fit-page') {
    state.zoomMode = modeOrNumber;
  } else {
    const num = Number(modeOrNumber);
    if (Number.isFinite(num)) {
      state.zoomMode = 'custom';
      state.manualScale = clamp(num, 0.2, 6.0);
    }
  }
  updateZoomSelectorUI();
  relayoutAllPages(true);
}

function stepZoom(deltaFactor) {
  if (!state.pdfDoc) return;
  const currentRecord = state.pageRecords[state.currentPage - 1];
  const currentScale = currentRecord?.renderedScale || computeLayoutForRecord(currentRecord).scale;
  const nextScale = clamp(Math.round((currentScale + deltaFactor) * 100) / 100, 0.2, 6.0);
  setZoomMode(nextScale);
}

function toggleNightPaper() {
  state.nightPaper = !state.nightPaper;
  document.body.classList.toggle('night-paper', state.nightPaper);
  el.btnNight.setAttribute('aria-pressed', String(state.nightPaper));
  window.pdfAPI.savePreferences({ nightPaper: state.nightPaper });
}

function toggleTrimMargins() {
  if (!state.pdfDoc) return;
  state.trimMargins = !state.trimMargins;
  el.btnTrim.setAttribute('aria-pressed', String(state.trimMargins));
  relayoutAllPages(true);
  window.pdfAPI.savePreferences({ trimMargins: state.trimMargins });
}

function rotateClockwise() {
  if (!state.pdfDoc) return;
  state.rotation = (state.rotation + 90) % 360;
  state.trimBoundsCache.clear();
  for (const rec of state.pageRecords) {
    rec.rotationSwap = state.rotation % 180 !== 0;
  }
  relayoutAllPages(true);
}

/* Search in PDF */
function openFindBar() {
  if (!state.pdfDoc) return;
  el.findBar.classList.remove('hidden');
  if (state.isFullScreen) setHudVisible(true);
  el.findInput.focus();
  el.findInput.select();
}

function closeFindBar() {
  el.findBar.classList.add('hidden');
  state.searchQuery = '';
  state.searchMatches = [];
  state.searchIndex = -1;
  el.findStatus.textContent = '0 / 0';
  clearAllHighlights();
  el.viewerContainer.focus();
}

function clearAllHighlights() {
  for (const rec of state.pageRecords) {
    const marks = rec.textLayerDiv.querySelectorAll('.text-highlight');
    for (const mark of marks) {
      mark.classList.remove('text-highlight', 'active');
    }
  }
}

function highlightPageTextLayer(record) {
  const q = state.searchQuery.toLowerCase();
  const spans = record.textLayerDiv.querySelectorAll('span');
  const activeMatch = state.searchMatches[state.searchIndex];

  let spanMatchIdx = 0;
  for (const span of spans) {
    span.classList.remove('text-highlight', 'active');
    if (!q) continue;
    if (span.textContent.toLowerCase().includes(q)) {
      span.classList.add('text-highlight');
      if (
        activeMatch &&
        activeMatch.pageNum === record.pageNum &&
        activeMatch.spanIndex === spanMatchIdx
      ) {
        span.classList.add('active');
      }
      spanMatchIdx += 1;
    }
  }
}

async function runSearch(query) {
  state.searchQuery = query.trim();
  state.searchMatches = [];
  state.searchIndex = -1;
  clearAllHighlights();

  if (!state.searchQuery || !state.pdfDoc) {
    el.findStatus.textContent = '0 / 0';
    return;
  }

  const q = state.searchQuery.toLowerCase();
  for (let p = 1; p <= state.totalPages; p++) {
    let items = state.textCache.get(p);
    if (!items) {
      const page = await state.pdfDoc.getPage(p);
      const tc = await page.getTextContent();
      items = tc.items.map((it) => it.str || '');
      state.textCache.set(p, items);
    }
    let hitOnPage = 0;
    for (const str of items) {
      if (str.toLowerCase().includes(q)) {
        state.searchMatches.push({ pageNum: p, spanIndex: hitOnPage });
        hitOnPage += 1;
      }
    }
  }

  if (state.searchMatches.length) {
    state.searchIndex = 0;
    navigateSearchMatch(0);
  } else {
    el.findStatus.textContent = '0 / 0';
  }
}

function navigateSearchMatch(stepDelta) {
  if (!state.searchMatches.length) return;
  state.searchIndex =
    (state.searchIndex + stepDelta + state.searchMatches.length) % state.searchMatches.length;
  el.findStatus.textContent = `${state.searchIndex + 1} / ${state.searchMatches.length}`;

  const match = state.searchMatches[state.searchIndex];
  const record = state.pageRecords[match.pageNum - 1];
  if (record) {
    jumpToPage(match.pageNum);
    for (const rec of state.pageRecords) {
      if (rec.isRendered) highlightPageTextLayer(rec);
    }
    const activeSpan = record.textLayerDiv.querySelector('.text-highlight.active');
    if (activeSpan) {
      activeSpan.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }
}

function handleMenuAction(action) {
  switch (action) {
    case 'open-file':
      promptOpenDialog();
      break;
    case 'fit-width':
      setZoomMode(state.isFullScreen ? 'edge-width' : 'fit-width');
      break;
    case 'fit-page':
      setZoomMode('fit-page');
      break;
    case 'zoom-in':
      stepZoom(0.15);
      break;
    case 'zoom-out':
      stepZoom(-0.15);
      break;
    case 'toggle-trim':
      toggleTrimMargins();
      break;
    case 'toggle-night':
      toggleNightPaper();
      break;
    case 'rotate-cw':
      rotateClockwise();
      break;
    case 'toggle-sidebar':
      if (!state.isFullScreen) setSidebarOpen(!state.sidebarOpen);
      break;
    case 'find':
      openFindBar();
      break;
    case 'prev-page':
      jumpToPage(state.currentPage - 1);
      break;
    case 'next-page':
      jumpToPage(state.currentPage + 1);
      break;
    default:
      break;
  }
}

async function toggleFullScreenMode() {
  const actual = await window.pdfAPI.setFullScreen(!state.isFullScreen);
  applyFullScreenUI(Boolean(actual));
}

function attachEventListeners() {
  el.btnOpen.addEventListener('click', promptOpenDialog);
  el.btnWelcomeOpen.addEventListener('click', promptOpenDialog);

  el.btnFullscreen.addEventListener('click', toggleFullScreenMode);

  el.viewerContainer.addEventListener('dblclick', (e) => {
    if (e.button !== 0 || e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
    if (e.target.closest('button, input, select, textarea, a, .recent-item')) return;
    window.getSelection()?.removeAllRanges();
    toggleFullScreenMode();
  });

  el.btnSidebar.addEventListener('click', () => setSidebarOpen(!state.sidebarOpen));
  el.tabThumbnails.addEventListener('click', () => {
    state.activeSidebarTab = 'thumbnails';
    el.tabThumbnails.classList.add('active');
    el.tabOutline.classList.remove('active');
    el.thumbnailsPane.classList.remove('hidden');
    el.outlinePane.classList.add('hidden');
    renderVisibleThumbnails();
  });
  el.tabOutline.addEventListener('click', () => {
    state.activeSidebarTab = 'outline';
    el.tabOutline.classList.add('active');
    el.tabThumbnails.classList.remove('active');
    el.outlinePane.classList.remove('hidden');
    el.thumbnailsPane.classList.add('hidden');
  });
  el.thumbnailsPane.addEventListener('scroll', () => renderVisibleThumbnails());

  el.btnPrev.addEventListener('click', () => jumpToPage(state.currentPage - 1));
  el.btnNext.addEventListener('click', () => jumpToPage(state.currentPage + 1));
  el.inputPage.addEventListener('change', () => jumpToPage(Number(el.inputPage.value)));
  el.inputPage.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      jumpToPage(Number(el.inputPage.value));
      el.viewerContainer.focus();
    }
  });

  el.selectZoom.addEventListener('change', (e) => setZoomMode(e.target.value));
  el.btnZoomIn.addEventListener('click', () => stepZoom(0.15));
  el.btnZoomOut.addEventListener('click', () => stepZoom(-0.15));

  el.btnFind.addEventListener('click', openFindBar);
  el.btnFindClose.addEventListener('click', closeFindBar);
  el.btnFindNext.addEventListener('click', () => navigateSearchMatch(1));
  el.btnFindPrev.addEventListener('click', () => navigateSearchMatch(-1));

  let searchDebounce = null;
  el.findInput.addEventListener('input', () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => runSearch(el.findInput.value), 160);
  });
  el.findInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      navigateSearchMatch(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      closeFindBar();
    }
  });

  el.btnRotate.addEventListener('click', rotateClockwise);
  el.btnTrim.addEventListener('click', toggleTrimMargins);
  el.btnNight.addEventListener('click', toggleNightPaper);

  // Hover zone for auto-hide toolbar in fullscreen
  el.topHoverZone.addEventListener('mouseenter', () => setHudVisible(true));
  el.toolbar.addEventListener('mouseenter', () => setHudVisible(true));
  el.toolbar.addEventListener('mouseleave', (e) => {
    if (state.isFullScreen && e.clientY > 60) {
      setHudVisible(false);
    }
  });
  window.addEventListener('mousemove', (e) => {
    if (!state.isFullScreen) return;
    if (e.clientY <= 14) {
      setHudVisible(true);
    } else if (e.clientY > 64 && !el.toolbar.matches(':hover')) {
      setHudVisible(false);
    }
  });

  // Scroll handling
  let scrollRaf = null;
  el.viewerContainer.addEventListener('scroll', () => {
    updateFsScrollIndicator();
    if (scrollRaf) return;
    scrollRaf = requestAnimationFrame(() => {
      scrollRaf = null;
      updateCurrentPageFromScroll();
      renderVisiblePages();
    });
  });

  // ResizeObserver keeps edge-to-edge full width locked across DPI / fullscreen changes
  const ro = new ResizeObserver(() => {
    if (!state.pdfDoc) return;
    clearTimeout(state.resizeTimer);
    state.resizeTimer = setTimeout(() => {
      if (
        state.zoomMode === 'edge-width' ||
        state.zoomMode === 'fit-width' ||
        state.zoomMode === 'fit-page'
      ) {
        relayoutAllPages(true);
      }
      updateFsScrollIndicator();
    }, 35);
  });
  ro.observe(el.viewerContainer);

  // Drag & Drop PDF anywhere
  let dragDepth = 0;
  window.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth += 1;
    el.dropOverlay.classList.remove('hidden');
  });
  window.addEventListener('dragover', (e) => {
    e.preventDefault();
  });
  window.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      el.dropOverlay.classList.add('hidden');
    }
  });
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    dragDepth = 0;
    el.dropOverlay.classList.add('hidden');
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    const droppedPath = window.pdfAPI.getPathForFile(file);
    if (droppedPath && droppedPath.toLowerCase().endsWith('.pdf')) {
      await openPdfPath(droppedPath, 1);
    }
  });

  // Right-click Context Menu
  el.viewerContainer.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const hasSelection = Boolean(window.getSelection()?.toString().trim());
    window.pdfAPI.showContextMenu({
      isFullScreen: state.isFullScreen,
      hasDocument: Boolean(state.pdfDoc),
      trimMargins: state.trimMargins,
      nightPaper: state.nightPaper,
      hasSelection,
    });
  });

  // Keyboard shortcuts
  window.addEventListener('keydown', (e) => {
    const activeTag = document.activeElement?.tagName;
    const typingInInput = activeTag === 'INPUT' || activeTag === 'TEXTAREA' || activeTag === 'SELECT';

    if (e.key === 'Escape') {
      if (!el.findBar.classList.contains('hidden')) {
        e.preventDefault();
        closeFindBar();
        return;
      }
      if (state.isFullScreen) {
        e.preventDefault();
        window.pdfAPI.setFullScreen(false).then((actual) => applyFullScreenUI(Boolean(actual)));
        return;
      }
    }

    if (typingInInput) return;

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'o') {
      e.preventDefault();
      promptOpenDialog();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
      e.preventDefault();
      openFindBar();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
      e.preventDefault();
      if (!state.isFullScreen) setSidebarOpen(!state.sidebarOpen);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'i') {
      e.preventDefault();
      toggleNightPaper();
    } else if ((e.ctrlKey || e.metaKey) && (e.key === '=' || e.key === '+')) {
      e.preventDefault();
      stepZoom(0.15);
    } else if ((e.ctrlKey || e.metaKey) && e.key === '-') {
      e.preventDefault();
      stepZoom(-0.15);
    } else if ((e.ctrlKey || e.metaKey) && e.key === '0') {
      e.preventDefault();
      setZoomMode(state.isFullScreen ? 'edge-width' : 'fit-width');
    } else if ((e.ctrlKey || e.metaKey) && e.key === '9') {
      e.preventDefault();
      setZoomMode('fit-page');
    } else if (e.key.toLowerCase() === 'm' && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      toggleTrimMargins();
    } else if (e.key.toLowerCase() === 'r' && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      rotateClockwise();
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      jumpToPage(state.currentPage + 1);
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      jumpToPage(state.currentPage - 1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      jumpToPage(1);
    } else if (e.key === 'End') {
      e.preventDefault();
      jumpToPage(state.totalPages);
    }
  });

  // IPC listeners
  window.pdfAPI.onFullScreenChanged((isFull) => applyFullScreenUI(isFull));
  window.pdfAPI.onOpenFile((filePath) => openPdfPath(filePath, 1));
  window.pdfAPI.onMenuAction(handleMenuAction);
}

async function init() {
  attachEventListeners();

  const prefs = await window.pdfAPI.getPreferences();
  if (prefs?.nightPaper) {
    state.nightPaper = true;
    document.body.classList.add('night-paper');
    el.btnNight.setAttribute('aria-pressed', 'true');
  }
  if (prefs?.trimMargins) {
    state.trimMargins = true;
    el.btnTrim.setAttribute('aria-pressed', 'true');
  }

  const initialFull = await window.pdfAPI.getFullScreenState();
  if (initialFull) {
    applyFullScreenUI(true);
  }

  await loadRecentFilesUI();

  const initialFile = await window.pdfAPI.getInitialFile();
  if (initialFile) {
    await openPdfPath(initialFile, 1);
  }
}

// Read-only diagnostic hook for automated testing
window.__edgePdfDebug = {
  getState: () => ({
    isFullScreen: state.isFullScreen,
    zoomMode: state.zoomMode,
    totalPages: state.totalPages,
    currentPage: state.currentPage,
    trimMargins: state.trimMargins,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
    viewportClientWidth: el.viewerContainer.clientWidth,
    viewportScrollWidth: el.viewerContainer.scrollWidth,
    pageRects: state.pageRecords.slice(0, 5).map((r) => {
      const rect = r.wrapper.getBoundingClientRect();
      const canvasRect = r.canvas.getBoundingClientRect();
      return {
        page: r.pageNum,
        wrapperLeft: rect.left,
        wrapperRight: rect.right,
        wrapperWidth: rect.width,
        canvasLeft: canvasRect.left,
        canvasRight: canvasRect.right,
        canvasWidth: canvasRect.width,
        canvasBackingWidth: r.canvas.width,
        canvasBackingHeight: r.canvas.height,
        renderedScale: r.renderedScale,
      };
    }),
  }),
};

init();
