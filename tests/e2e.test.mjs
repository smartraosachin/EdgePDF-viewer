import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '..');
const electronExe = path.join(projectRoot, 'node_modules', 'electron', 'dist', 'electron.exe');
const samplePdf = path.join(__dirname, 'fixtures', 'sample.pdf');
const screenshotDir = process.env.E2E_SCREENSHOT_DIR || path.join(__dirname, 'artifacts');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitForCdpTarget(port, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json`);
      if (res.ok) {
        const targets = await res.json();
        const page = targets.find(
          (t) => t.type === 'page' && t.url?.includes('index.html') && t.webSocketDebuggerUrl
        );
        if (page) return page;
      }
    } catch {
      // Retry until Electron binds CDP port
    }
    await sleep(200);
  }
  throw new Error('Timed out waiting for Electron CDP target');
}

class CdpClient {
  constructor(wsUrl) {
    this.ws = new WebSocket(wsUrl);
    this.nextId = 1;
    this.pending = new Map();
    this.ready = new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });
    this.ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        if (msg.error) reject(new Error(msg.error.message || JSON.stringify(msg.error)));
        else resolve(msg.result);
      }
    });
  }

  async connect() {
    await this.ready;
  }

  send(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.text || 'CDP evaluation failed');
    }
    return res.result?.value;
  }

  close() {
    this.ws.close();
  }
}

async function pollUntil(fn, timeoutMs = 8000, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs;
  let lastVal;
  while (Date.now() < deadline) {
    lastVal = await fn();
    if (lastVal) return lastVal;
    await sleep(intervalMs);
  }
  throw new Error(`Condition not met within ${timeoutMs}ms (last=${JSON.stringify(lastVal)})`);
}

test('E2E: clicking Full Screen expands PDF width to edges of screen', async () => {
  const packagedExe = process.env.E2E_APP_EXE ? path.resolve(process.env.E2E_APP_EXE) : null;
  const targetExe = packagedExe || electronExe;
  assert.ok(fs.existsSync(targetExe), `Target executable must exist: ${targetExe}`);
  assert.ok(fs.existsSync(samplePdf), 'sample.pdf fixture must exist');
  fs.mkdirSync(screenshotDir, { recursive: true });

  const port = await getFreePort();
  const profileDir = path.join(screenshotDir, 'cdp-profile');
  fs.rmSync(profileDir, { recursive: true, force: true });
  fs.mkdirSync(profileDir, { recursive: true });
  const logs = [];
  const spawnArgs = [
    ...(packagedExe ? [] : [projectRoot]),
    samplePdf,
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    '--no-sandbox',
    '--allow-multiple',
  ];
  const child = spawn(
    targetExe,
    spawnArgs,
    {
      cwd: packagedExe ? path.dirname(targetExe) : projectRoot,
      stdio: 'ignore',
    }
  );

  let cdp;
  try {
    const target = await waitForCdpTarget(port);
    cdp = new CdpClient(target.webSocketDebuggerUrl);
    await cdp.connect();

    // Wait for PDF.js to finish rendering page 1 in windowed mode
    let lastWinSnap = null;
    const windowedState = await pollUntil(async () => {
      lastWinSnap = await cdp.eval(`(() => {
        const dbg = window.__edgePdfDebug?.getState();
        const canvas = document.querySelector('.pdf-page-canvas');
        return { dbg, canvasW: canvas?.width || 0, title: document.title };
      })()`);
      const dbg = lastWinSnap?.dbg;
      if (!dbg || dbg.totalPages !== 2 || !dbg.pageRects[0]?.renderedScale) return null;
      if (!lastWinSnap.canvasW) return null;
      return dbg;
    }, 10000).catch((err) => {
      throw new Error(`${err.message}\nWindowed snap: ${JSON.stringify(lastWinSnap)}\nLogs:\n${logs.join('\n')}`);
    });

    assert.equal(windowedState.isFullScreen, false);
    assert.equal(windowedState.totalPages, 2);
    assert.ok(windowedState.pageRects[0].wrapperWidth < windowedState.innerWidth, 'Windowed mode has margin');

    const shotWindowed = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(screenshotDir, 'windowed-mode.png'), Buffer.from(shotWindowed.data, 'base64'));

    // Click the Full Screen option button
    const clickDiagnostics = await cdp.eval(`(async () => {
      const btn = document.getElementById('btn-fullscreen');
      btn.click();
      await new Promise(r => setTimeout(r, 250));
      return {
        fsApi: await window.pdfAPI.getFullScreenState(),
        bodyClass: document.body.className,
        inner: [window.innerWidth, window.innerHeight],
      };
    })()`);

    // Wait for native OS fullscreen + edge-to-edge re-render
    let lastDebugSnap = null;
    const fsState = await pollUntil(async () => {
      lastDebugSnap = await cdp.eval(`(async () => {
        const dbg = window.__edgePdfDebug?.getState();
        return {
          windowedState: ${JSON.stringify(windowedState)},
          clickDiagnostics: ${JSON.stringify(clickDiagnostics)},
          fsApiNow: await window.pdfAPI.getFullScreenState(),
          dbg,
          bodyClasses: document.body.className,
          toolbarBottom: document.getElementById('toolbar').getBoundingClientRect().bottom,
          sidebarHidden: getComputedStyle(document.getElementById('sidebar')).display === 'none',
          screenWidth: window.screen.width,
          screenHeight: window.screen.height,
        };
      })()`);
      const dbg = lastDebugSnap?.dbg;
      const p1 = dbg?.pageRects?.[0];
      if (!dbg || !dbg.isFullScreen) return null;
      if (!p1 || !p1.renderedScale) return null;
      if (Math.abs(p1.wrapperRight - dbg.innerWidth) > 1.5) return null;
      if (lastDebugSnap.toolbarBottom > 0) return null;
      return {
        ...dbg,
        toolbarBottom: lastDebugSnap.toolbarBottom,
        sidebarHidden: lastDebugSnap.sidebarHidden,
        screenWidth: lastDebugSnap.screenWidth,
        screenHeight: lastDebugSnap.screenHeight,
      };
    }, 6000).catch((err) => {
      throw new Error(`${err.message}\nLast fullscreen snapshot: ${JSON.stringify(lastDebugSnap, null, 2)}`);
    });

    assert.equal(fsState.isFullScreen, true);
    assert.equal(fsState.zoomMode, 'edge-width');
    assert.equal(fsState.sidebarHidden, true);
    assert.ok(fsState.toolbarBottom <= 0, `Toolbar must auto-hide in fullscreen (bottom=${fsState.toolbarBottom})`);
    assert.equal(
      fsState.viewportClientWidth,
      fsState.innerWidth,
      'Scrollbar must not steal horizontal viewport width in fullscreen'
    );
    assert.ok(
      fsState.viewportScrollWidth <= fsState.viewportClientWidth,
      'No horizontal overflow in fullscreen'
    );

    // Core assertion: PDF page wrapper AND canvas touch both left (0) and right (innerWidth) screen edges!
    const p1 = fsState.pageRects[0];
    assert.ok(Math.abs(p1.wrapperLeft) <= 0.5, `Expected wrapperLeft ~ 0, got ${p1.wrapperLeft}`);
    assert.ok(
      Math.abs(p1.wrapperRight - fsState.innerWidth) <= 0.5,
      `Expected wrapperRight == ${fsState.innerWidth}, got ${p1.wrapperRight}`
    );
    assert.ok(Math.abs(p1.canvasLeft) <= 0.5, `Expected canvasLeft ~ 0, got ${p1.canvasLeft}`);
    assert.ok(
      Math.abs(p1.canvasRight - fsState.innerWidth) <= 0.5,
      `Expected canvasRight == ${fsState.innerWidth}, got ${p1.canvasRight}`
    );
    assert.ok(
      p1.canvasBackingWidth >= Math.round(fsState.innerWidth * 2.4),
      `Expected ultra-high backing canvas width >= ${Math.round(fsState.innerWidth * 2.4)}, got ${p1.canvasBackingWidth}`
    );

    // Verify rendered canvas is non-blank
    const hasInk = await cdp.eval(`(() => {
      const c = document.querySelector('.pdf-page-canvas');
      const ctx = c.getContext('2d');
      const data = ctx.getImageData(0, 0, Math.min(c.width, 400), Math.min(c.height, 400)).data;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] < 240 || data[i + 1] < 240 || data[i + 2] < 240) return true;
      }
      return false;
    })()`);
    assert.equal(hasInk, true, 'Rendered PDF canvas must contain visible ink');

    // Save a visual screenshot of fullscreen edge-to-edge PDF for inspection
    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(screenshotDir, 'fullscreen-edge-to-edge.png'), Buffer.from(shot.data, 'base64'));

    // Also test Auto-Trim White Margins in fullscreen
    await cdp.eval(`document.getElementById('btn-trim').click()`);
    let lastTrimSnap = null;
    const trimmedState = await pollUntil(async () => {
      lastTrimSnap = await cdp.eval(`(() => {
        const dbg = window.__edgePdfDebug?.getState();
        return { dbg, btnDisabled: document.getElementById('btn-trim').disabled };
      })()`);
      const dbg = lastTrimSnap?.dbg;
      const p1 = dbg?.pageRects?.[0];
      if (!dbg?.trimMargins || !p1 || p1.canvasWidth <= dbg.innerWidth + 10) return null;
      return dbg;
    }, 5000).catch((err) => {
      throw new Error(`${err.message}\nLast trim snap: ${JSON.stringify(lastTrimSnap)}`);
    });
    assert.ok(Math.abs(trimmedState.pageRects[0].wrapperLeft) <= 0.5);
    assert.ok(Math.abs(trimmedState.pageRects[0].wrapperRight - trimmedState.innerWidth) <= 0.5);
    assert.ok(trimmedState.pageRects[0].canvasWidth > trimmedState.innerWidth);

    const shotTrimmed = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(screenshotDir, 'fullscreen-trimmed.png'), Buffer.from(shotTrimmed.data, 'base64'));

    // Verify top-edge mouse hover reveals the auto-hide toolbar in fullscreen
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 500, y: 4 });
    const hudShown = await pollUntil(async () => {
      return await cdp.eval(`(() => {
        const tb = document.getElementById('toolbar').getBoundingClientRect();
        return document.body.classList.contains('hud-visible') && tb.bottom >= 40 ? tb.bottom : null;
      })()`);
    }, 3000);
    assert.ok(hudShown >= 40);

    // Verify Ctrl+F text search highlights text in the PDF
    await cdp.eval(`(() => {
      document.getElementById('btn-find').click();
      const inp = document.getElementById('find-input');
      inp.value = 'EDGE_TO_EDGE_VERIFIED';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    const foundStatus = await pollUntil(async () => {
      return await cdp.eval(`(() => {
        const status = document.getElementById('find-status').textContent;
        return status === '1 / 1' ? status : null;
      })()`);
    }, 4000);
    assert.equal(foundStatus, '1 / 1');

    // Close find bar with Escape, then press Escape again to exit Full Screen cleanly
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await sleep(100);
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });

    const exitedState = await pollUntil(async () => {
      return await cdp.eval(`(() => {
        const dbg = window.__edgePdfDebug?.getState();
        return dbg && !dbg.isFullScreen ? dbg : null;
      })()`);
    }, 8000);
    assert.equal(exitedState.isFullScreen, false);

    // Double-click on the PDF page (real mouse input) to re-enter Full Screen edge-to-edge mode
    await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 300, y: 240 });
    for (const clickCount of [1, 2]) {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', buttons: 1, x: 300, y: 240, clickCount });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', buttons: 0, x: 300, y: 240, clickCount });
    }

    let lastDblSnap = null;
    const dblEnteredState = await pollUntil(async () => {
      lastDblSnap = await cdp.eval(`(() => {
        const dbg = window.__edgePdfDebug?.getState();
        const hit = document.elementFromPoint(300, 240);
        return {
          dbg,
          hitTag: hit?.tagName,
          hitClass: hit?.className,
          bodyClass: document.body.className,
          selectionText: window.getSelection()?.toString() || '',
        };
      })()`);
      const dbg = lastDblSnap?.dbg;
      const p1 = dbg?.pageRects?.[0];
      if (!dbg || !dbg.isFullScreen || !p1?.renderedScale) return null;
      if (Math.abs(p1.wrapperRight - dbg.innerWidth) > 1.5) return null;
      return { ...dbg, selectionText: lastDblSnap.selectionText };
    }, 5000).catch((err) => {
      throw new Error(`${err.message}\nLast dblclick snap: ${JSON.stringify(lastDblSnap)}`);
    });
    assert.equal(dblEnteredState.isFullScreen, true);
    assert.equal(dblEnteredState.zoomMode, 'edge-width');
    assert.equal(dblEnteredState.selectionText, '');
    assert.ok(Math.abs(dblEnteredState.pageRects[0].wrapperLeft) <= 0.5);
    assert.ok(Math.abs(dblEnteredState.pageRects[0].wrapperRight - dblEnteredState.innerWidth) <= 0.5);

    // Double-click on the PDF page again (real mouse input) to exit Full Screen cleanly
    for (const clickCount of [1, 2]) {
      await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', button: 'left', x: 300, y: 240, clickCount });
      await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', button: 'left', x: 300, y: 240, clickCount });
    }

    const dblExitedState = await pollUntil(async () => {
      return await cdp.eval(`(() => {
        const dbg = window.__edgePdfDebug?.getState();
        return dbg && !dbg.isFullScreen ? dbg : null;
      })()`);
    }, 8000);
    assert.equal(dblExitedState.isFullScreen, false);

    // Double-clicking an interactive button (e.g., Next Page) should NOT trigger fullscreen
    await cdp.eval(`(() => {
      const btn = document.getElementById('btn-next');
      btn.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, button: 0 }));
    })()`);
    await sleep(250);
    const afterControlDbl = await cdp.eval(`window.__edgePdfDebug?.getState()`);
    assert.equal(afterControlDbl.isFullScreen, false);
  } finally {
    if (cdp) cdp.close();
    try {
      child.kill();
    } catch {
      // Ignore if already exited
    }
  }
});
