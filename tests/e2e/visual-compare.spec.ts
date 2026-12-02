import { test, expect } from '@playwright/test';

test('figure citations open side-by-side with the guide and restore reading position', async ({ page }) => {
  await page.goto('/read/agentprune/2', { waitUntil: 'networkidle' });
  const source = page.getByRole('button', { name: /§2 与图 3，PDF 第4页/ });
  await expect(source).toBeVisible();
  await source.scrollIntoViewIfNeeded();
  await page.waitForTimeout(150);
  const originalY = await page.evaluate(() => window.scrollY);
  await source.click();
  const dialog = page.getByRole('dialog', { name: '§2 与图 3，PDF 第4页 · 图表与导读对照' });
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.visual-compare-paper img')).toHaveAttribute('alt', /箱线图/);
  await expect(dialog.getByRole('region', { name: '导读内容' })).toContainText('四个 GPT-3.5-turbo 智能体');
  await dialog.getByRole('button', { name: /返回阅读/ }).click();
  await expect(dialog).not.toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(originalY);
  await expect(source).toBeFocused();
});

test('reading header exposes the source-code action and SigLIP opens its workspace via API', async ({ page }) => {
  let requestedGuideId = '';
  await page.route('**/api/ai/status', route => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify({ configured: false, model: null, searchAvailable: false, csrfToken: 'synthetic-token', provider: 'api', apiConfigured: false, chatgpt: { connected: false, loginPending: false, needsLogin: false, fallbackToApi: false } }),
  }));
  await page.route('**/api/ai/source-code/open', async route => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    requestedGuideId = body.guideId;
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ opened: true }) });
  });
  await page.goto('/read/siglip/1');
  const btn = page.getByRole('button', { name: '源码实现' });
  await expect(btn).toBeVisible();
  await btn.click();
  await expect.poll(() => requestedGuideId).toBe('siglip');
  await expect(page.locator('.reader-source-code-status')).toContainText('源码目录已在 VS Code 中打开');
});

test('SigLIP presentation page loads guide originals with embedded figures and side-by-side figure/table comparison', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/present/siglip/1#chunked');
  const stop = page.locator('#chunked');
  await expect(stop.locator('.stop-figure img')).toHaveJSProperty('complete', true);
  await stop.getByRole('button', { name: '导读原文' }).click();

  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  const prose = dialog.getByRole('region', { name: '原文导读内容' });
  // Figure 1 is loaded directly inside the guide original modal
  await expect(prose.locator('.paper-figure img').first()).toHaveJSProperty('complete', true);

  // Scroll to a lower "图 1" reference inside the guide original modal and click it
  const figLink = prose.locator('.paper-visual-reference', { hasText: '图 1' }).last();
  await figLink.scrollIntoViewIfNeeded();
  const savedScrollTop = await dialog.evaluate(el => el.scrollTop);
  expect(savedScrollTop).toBeGreaterThan(100);
  await figLink.click();

  // Left-right comparison opens: paper figure on the left, guide prose on the right
  const leftPane = dialog.getByRole('region', { name: '论文图表' });
  await expect(leftPane).toBeVisible();
  await expect(leftPane.locator('img')).toBeVisible();
  const leftBox = (await leftPane.boundingBox())!;
  const rightBox = (await prose.boundingBox())!;
  expect(leftBox.x).toBeLessThan(rightBox.x);

  // Closing the comparison restores single-column view and original scroll position
  await leftPane.getByRole('button', { name: /关闭对照/ }).click();
  await expect(leftPane).toHaveCount(0);
  await expect.poll(() => dialog.evaluate((el, y) => Math.abs(el.scrollTop - y), savedScrollTop)).toBeLessThanOrEqual(4);
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();

  // Clicking a table reference ("表 4") inside guide original renders formatted table on the left
  await page.locator('#sigmoid-bias').scrollIntoViewIfNeeded();
  await page.locator('#sigmoid-bias').getByRole('button', { name: '导读原文' }).click();
  await dialog.locator('.paper-visual-reference', { hasText: '表 4' }).first().click();
  const tablePane = dialog.getByRole('region', { name: '论文图表' });
  await expect(tablePane.locator('table')).toBeVisible();
  await expect(tablePane.locator('.katex').first()).toBeVisible();
  await page.screenshot({ path: '.cache/screenshots/siglip-review/04-present-table-compare.png' });
});
