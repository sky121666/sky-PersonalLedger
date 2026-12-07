import { expect, type Page } from '@playwright/test'

export async function openHomeCanvas(page: Page) {
  await page.getByRole('button', { name: '首页卡片', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: '首页卡片', exact: true })
  await dialog.getByRole('button', { name: '调整大小与布局', exact: true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByRole('toolbar', { name: '首页布局编辑', exact: true })).toBeVisible()
}
