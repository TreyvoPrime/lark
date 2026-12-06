const assert = require('node:assert/strict');
const { chromium } = require(process.env.LARK_PLAYWRIGHT_PATH || 'playwright');
(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, headless: true });
  try {
    const page = await browser.newPage();
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.goto((process.env.LARK_TEST_URL || 'http://127.0.0.1:45251') + '/bird-preview.html');
    const ids = await page.locator('#species option').evaluateAll(options => options.map(option => option.value));
    assert(ids.length > 0);
    for (const id of ids) {
      await page.locator('#species').selectOption(id);
      for (const state of ['idle', 'sleeping', 'compiling', 'error', 'celebration']) {
        await page.locator('#animation').selectOption(state);
        assert.equal(await page.locator('#actor svg').count(), 1);
        assert.equal(await page.locator('#actor').getAttribute('data-state'), state);
      }
    }
    await page.locator('#pause').click();
    assert.equal(await page.locator('#pause').getAttribute('aria-pressed'), 'true');
    await page.locator('#choose').click();
    await page.waitForFunction(() => document.querySelector('#selection').textContent.includes('selected for Lark Share'));
    await page.reload(); assert.equal(await page.locator('#species').inputValue(), ids.at(-1));
    await page.screenshot({ path: 'build/bird-preview.png' });
    assert.deepEqual(errors, []);
    console.log(`${ids.length} species, all five states, pause, and saved selection passed.`);
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
