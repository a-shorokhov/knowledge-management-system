import { expect, test } from '@playwright/test';

import { createIsolatedAccount } from '../seed/assertions';
import { createLaunch, createModule } from '../seed/api';
import { authenticatePage, openActionsMenu } from './support';

const NARROW_VIEWPORT = { width: 360, height: 640 };

/**
 * R10: the launch table at 360 px. The page itself must fit the viewport while
 * the labeled table region scrolls on its own, and a row menu stays usable after
 * that region scroll. Geometry is measured in the real browser; nothing here is
 * asserted in jsdom.
 */
test('на 360 px страница помещается в экран, а таблица прокручивается внутри области', async ({
  page,
}) => {
  test.setTimeout(120_000);

  const account = await createIsolatedAccount();
  const module = await createModule(account.config, account.token, {
    title: 'E2E модуль: узкая таблица запусков',
    description: 'Модуль с двумя запусками для проверки ширины 360 px.',
  });

  await createLaunch(account.config, account.token, module.id, {
    title: 'E2E запуск: первый поток',
    semester: 'autumn-2026',
    year: 2026,
    status: 'active',
    starts_on: '2026-09-01',
    ends_on: '2026-12-20',
    participant_count: 12,
  });
  const secondLaunch = await createLaunch(account.config, account.token, module.id, {
    title: 'E2E запуск: второй поток с длинным названием',
    semester: 'spring-2026',
    year: 2026,
    status: 'draft',
    starts_on: '2026-02-01',
    ends_on: '2026-05-31',
    participant_count: 4,
  });

  await authenticatePage(page, account);
  await page.setViewportSize(NARROW_VIEWPORT);
  await page.goto(`/modules/${String(module.id)}?view=table`);

  await expect(page.getByTestId(`launch-row-${String(secondLaunch.id)}`)).toBeVisible();

  const region = page.getByRole('region', { name: 'Запуски: таблица' });

  await expect(region).toBeVisible();

  const regionMetrics = await region.evaluate((element) => ({
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth,
  }));

  expect(regionMetrics.scrollWidth).toBeGreaterThan(regionMetrics.clientWidth);

  await region.evaluate((element) => {
    element.scrollLeft = element.scrollWidth;
  });

  expect(await region.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  expect(
    await page.evaluate(
      () =>
        (
          globalThis as unknown as {
            document: { documentElement: { scrollLeft: number } };
          }
        ).document.documentElement.scrollLeft,
    ),
  ).toBe(0);

  // The row menu stays operable after the region was scrolled sideways.
  const menu = await openActionsMenu(page, `launch-actions-${String(secondLaunch.id)}`);

  await expect(menu.getByRole('menuitem', { name: 'Скопировать запуск' })).toBeVisible();

  const menuBox = await menu.boundingBox();

  expect(menuBox).not.toBeNull();

  if (menuBox === null) {
    throw new Error('Меню действий строки не имеет геометрии');
  }

  expect(menuBox.x).toBeGreaterThanOrEqual(0);
  expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(NARROW_VIEWPORT.width);

  await page.keyboard.press('Escape');

  await expect(page.getByTestId(`launch-actions-${String(secondLaunch.id)}`)).toHaveAttribute(
    'aria-expanded',
    'false',
  );

  const reopenedMenu = await openActionsMenu(page, `launch-actions-${String(secondLaunch.id)}`);

  await reopenedMenu.getByRole('menuitem', { name: 'Редактировать' }).click();

  await expect(page).toHaveURL(
    new RegExp(`/modules/${String(module.id)}/launches/${String(secondLaunch.id)}/edit$`),
  );
  await expect(
    page.getByRole('heading', { level: 1, name: 'E2E запуск: второй поток с длинным названием' }),
  ).toBeVisible();
  await expect(page.getByLabel('Название запуска')).toHaveValue(
    'E2E запуск: второй поток с длинным названием',
  );
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('link', { name: 'Отмена' }).click();

  await expect(page).toHaveURL(
    new RegExp(`/modules/${String(module.id)}/launches/${String(secondLaunch.id)}$`),
  );
  await expect(page.getByRole('dialog')).toHaveCount(0);

  // The labelled region contains the table, but the page itself must also fit.
  const geometry = await page.evaluate(() => {
    const browser = globalThis as unknown as {
      document: { documentElement: { scrollWidth: number } };
      innerWidth: number;
    };

    return {
      documentWidth: browser.document.documentElement.scrollWidth,
      viewportWidth: browser.innerWidth,
    };
  });

  expect(geometry.viewportWidth).toBe(NARROW_VIEWPORT.width);
  expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.viewportWidth);
});
