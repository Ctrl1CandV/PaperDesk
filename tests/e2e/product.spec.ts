import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

const empty = JSON.parse(readFileSync('content/catalog.json', 'utf8')).entries.length === 0;
test.skip(!empty, '首次启动用例使用空书架，请在新副本运行。');

test('空书架和笔记页指向可执行的第一步', async ({ page }) => {
  await page.goto('/library');
  await expect(page.getByRole('heading', { name: '添加第一篇文章' })).toBeVisible();
  await expect(page.locator('.first-reading pre')).toHaveText('npm run add:reading -- --file "incoming/paper.md" --id paper --title "我的文章" --source "https://example.org/paper" --apply');
  await expect(page.locator('.guide-entry')).toHaveCount(0);
  await page.goto('/notes');
  await expect(page.getByRole('heading', { name: '还没有保存笔记' })).toBeVisible();
});

test('没有阅读文本、模型或项目服务时也能建立并保存方向', async ({ page }) => {
  const question = '合成测试：如何验证第一条记录？';
  await page.goto('/library');
  await page.getByRole('link', { name: '先建立研究方向' }).click();
  await expect(page.locator('.exploration-editorial')).toHaveCount(0);
  await page.getByRole('button', { name: '手动新建方向' }).click();
  await page.getByLabel('想弄清楚的问题').fill(question);
  await page.getByRole('button', { name: '只保存问题' }).click();
  await expect(page).toHaveURL(/\/explore\/questions\/[a-z0-9-]+$/);
  await expect(page.locator('.direction-question')).toHaveText(question);
  await page.reload();
  await expect(page.locator('.direction-question')).toHaveText(question);
  await expect(page.locator('.exploration-missing')).toHaveCount(0);
});
