// From web/ after npm ci:
// npm install --no-save --package-lock=false playwright && npx playwright install chromium
// npm run build && node tests/qr-lifecycle.mjs
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const page = await browser.newPage({ serviceWorkers: 'block' });
  page.setDefaultTimeout(5000);
  await page.route('**/*', route => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/api/state') {
      return route.fulfill({ json: { format: 'monstera-v1', schedule: [], pending_issues: [] } });
    }
    if (pathname === '/api/setup') {
      // Enough distinct values to require multiple frames.
      return route.fulfill({ json: { schedule: Array.from({ length: 500 }, (_, i) => i) } });
    }
    const file = pathname === '/' ? '/index.html' : pathname;
    return route.fulfill({ path: fileURLToPath(new URL('../dist' + file, import.meta.url)) });
  });
  await page.addInitScript(() => {
    window.stops = 0;
    navigator.mediaDevices.getUserMedia = () => new Promise(resolve => {
      window.grant = () => {
        window.grant = null;
        const stream = new MediaStream();
        stream.getTracks = () => [{ stop: () => window.stops++ }];
        resolve(stream);
      };
    });

    HTMLVideoElement.prototype.play = async () => {};

    // Delay the PNG results without changing the QR encoder or frame count.
    window.renders = [];
    const png = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = function (...args) {
      const url = png.apply(this, args);
      return new Promise(resolve => window.renders.push(() => resolve(url)));
    };
    window.timers = 0;
    const interval = window.setInterval;
    window.setInterval = (callback, delay, ...args) => {
      if (delay === 1200) window.timers++;
      return interval(callback, delay, ...args);
    };
  });
  await page.goto('http://127.0.0.1/');
  const click = label => page.getByText(label, { exact: true }).first().click();
  async function close() {
    await page.keyboard.press('Escape');
    await page.getByRole('dialog').waitFor({ state: 'detached' });
  }

  await click('Scan QR');
  await click('Webcam / camera');
  await page.waitForFunction(() => !!window.grant);
  await click('USB barcode scanner');
  await page.evaluate(() => window.grant());
  assert.equal(await page.evaluate(() => window.stops), 1, 'switching to barcode');
  await click('Webcam / camera');
  await page.waitForFunction(() => !!window.grant);
  await close();
  await page.evaluate(() => window.grant());
  assert.equal(await page.evaluate(() => window.stops), 2, 'closing the scanner');

  await click('Scan QR');
  await click('Webcam / camera');
  await page.waitForFunction(() => !!window.grant);
  await page.evaluate(() => window.grant());
  await click('Pause');
  assert.equal(await page.evaluate(() => window.stops), 3, 'pausing a live camera');
  await close();

  await click('Setup QR');
  await page.waitForFunction(() => window.renders.length > 1);
  await close();
  const finishRendering = () => page.evaluate(() => window.renders.splice(0).forEach(finish => finish()));
  await finishRendering();
  assert.equal(await page.evaluate(() => window.timers), 0, 'closed setup must stay idle');

  await click('Setup QR');
  await page.waitForFunction(() => window.renders.length > 1);
  await finishRendering();
  await page.getByAltText(/Monstera setup QR frame/).waitFor();
  assert.equal(await page.evaluate(() => window.timers), 1, 'reopened setup rotates frames');
  await close();
} finally {
  await browser.close();
}
