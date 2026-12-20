import { expect, test, type BrowserContext, type Locator, type Page, type Route } from '@playwright/test';

import { createModule } from '../seed/api';
import {
  DESIGN_VIEWPORT,
  MOBILE_VIEWPORT,
  STYLE_GROUPS,
  boxOf,
  expectAbove,
  expectBoxParity,
  expectContained,
  expectGridParity,
  expectLeftOf,
  expectNoHorizontalOverflow,
  expectNoInnerHorizontalOverflow,
  expectSameRow,
  expectStyleParity,
  expectVisualOrderParity,
  openDesignFile,
} from './support/designContract';
import { deferred, openDesignApp, seedDesignWorkspace, type DesignWorkspace } from './support/designFixtures';
import { startDesignReferenceServer, type DesignReferenceServer } from './support/designServer';

/**
 * Design-reference acceptance: 32-assistant-welcome.html, 32b-assistant-module-scope.html,
 * 33-assistant-searching.html, 34-assistant-answer.html, 34b-assistant-no-results.html.
 * Checks structure, computed styles and geometry against frontend/design-reference/part2.
 */

const PROMPT_TEXTS = [
  'Какие требования к защите MVP и что вызывало трудности у студентов?',
  'Какие материалы нужно обновить к «Запуску 3»?',
  'Что повторялось в проблемах прошлых запусков модуля?',
] as const;

const ACTION_BUTTON_PROPS = [
  'display',
  'alignItems',
  'justifyContent',
  'gap',
  'height',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'color',
  'backgroundColor',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'borderTopStyle',
  'borderRightStyle',
  'borderBottomStyle',
  'borderLeftStyle',
  'borderTopColor',
  'borderRightColor',
  'borderBottomColor',
  'borderLeftColor',
  'borderTopLeftRadius',
  'borderTopRightRadius',
  'borderBottomRightRadius',
  'borderBottomLeftRadius',
] as const;

const SURFACE_BOX_PROPS = [
  ...STYLE_GROUPS.surface,
  ...STYLE_GROUPS.spacing,
  ...STYLE_GROUPS.layout,
] as const;

const CONTROL_BOX_PROPS = [
  ...STYLE_GROUPS.control,
  ...STYLE_GROUPS.surface,
  ...STYLE_GROUPS.layout,
] as const;

interface AskPayload {
  module_id: number;
  launch_id?: number | null;
  question: string;
}

interface MockSource {
  source_id: string;
  material_id: number;
  launch_id: number;
  title: string;
  page_number: number | null;
  slide_number: number | null;
  sheet_name: string | null;
  cell_range: string | null;
  chunk_index: number;
  download_path: string;
  excerpt: string;
}

let designServer: DesignReferenceServer;

test.beforeAll(async () => {
  designServer = await startDesignReferenceServer();
});

test.afterAll(async () => {
  await designServer.close();
});

test.beforeEach(async ({ page }) => {
  await page.setViewportSize(DESIGN_VIEWPORT);
});

async function openReference(context: BrowserContext, fileName: string): Promise<Page> {
  const page = await context.newPage();

  await page.setViewportSize(DESIGN_VIEWPORT);
  await openDesignFile(page, designServer, fileName);

  return page;
}

async function openAssistant(page: Page, workspace: DesignWorkspace): Promise<void> {
  await openDesignApp(page, workspace.account, '/assistant');
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: `Чем могу помочь, ${workspace.account.user.username}?`,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: workspace.module.title, exact: true }),
  ).toBeVisible();
}

async function verticalGap(top: Locator, bottom: Locator): Promise<number> {
  const [topBox, bottomBox] = await Promise.all([boxOf(top), boxOf(bottom)]);

  return bottomBox.y - (topBox.y + topBox.height);
}

async function horizontalGap(left: Locator, right: Locator): Promise<number> {
  const [leftBox, rightBox] = await Promise.all([boxOf(left), boxOf(right)]);

  return rightBox.x - (leftBox.x + leftBox.width);
}

async function expectIconBeforeLabel(
  appControl: Locator,
  designControl: Locator,
  labelText: string,
  label: string,
  designLabelText = labelText,
): Promise<void> {
  const appIcon = appControl.locator('img, svg').first();
  const appLabel = appControl.getByText(labelText, { exact: true });
  const designIcon = designControl.locator('img, svg').first();
  const designLabel = designControl.getByText(designLabelText, { exact: true });

  await expect(designIcon).toBeVisible();
  await expect(designLabel).toBeVisible();
  await expectVisualOrderParity(appIcon, appLabel, designIcon, designLabel, {
    axis: 'horizontal',
    label,
  });
}

async function fulfillPreflight(route: Route): Promise<void> {
  await route.fulfill({
    status: 204,
    headers: {
      'access-control-allow-origin': '*',
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'authorization, content-type',
    },
  });
}

interface AskRouteOptions {
  response: unknown;
  seen: (payload: AskPayload) => void;
  gate?: Promise<void>;
}

async function interceptAsk(page: Page, options: AskRouteOptions): Promise<void> {
  await page.route((url) => url.pathname === '/ai/ask', async (route) => {
    if (route.request().method() === 'OPTIONS') {
      await fulfillPreflight(route);

      return;
    }

    const payload = route.request().postDataJSON() as AskPayload;

    options.seen(payload);

    if (options.gate !== undefined) {
      await options.gate;
    }

    await route.fulfill({
      status: 200,
      headers: {
        'access-control-allow-origin': '*',
        'content-type': 'application/json',
      },
      body: JSON.stringify(options.response),
    });
  });
}

async function selectLaunch(page: Page, title: string): Promise<void> {
  await page.getByTestId('assistant-launch-trigger').click();
  const listbox = page.getByRole('listbox', { name: 'Область поиска' });

  await expect(listbox).toBeVisible();
  await listbox.getByRole('option', { name: title, exact: true }).click();
  await expect(page.getByTestId('assistant-launch-trigger')).toHaveAccessibleName(title);
}

async function sendQuestion(page: Page, question: string): Promise<void> {
  const textarea = page.getByLabel('Вопрос ассистенту');

  await textarea.fill(question);
  await page.getByRole('button', { name: 'Отправить', exact: true }).click();
}

function makeSource(
  workspace: DesignWorkspace,
  overrides: Partial<MockSource> & Pick<MockSource, 'source_id' | 'material_id' | 'title'>,
): MockSource {
  return {
    launch_id: workspace.sourceLaunch.id,
    page_number: null,
    slide_number: null,
    sheet_name: null,
    cell_range: null,
    chunk_index: 0,
    download_path: `/materials/${String(overrides.material_id)}/download`,
    excerpt: 'Фрагмент материала',
    ...overrides,
  };
}

test.describe('design contract — assistant', () => {
  test('[D43] 32-assistant-welcome.html — welcome logo, greeting, prompts and composer match reference', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(context, '32-assistant-welcome.html');
    const workspace = await seedDesignWorkspace({ withContent: false, withNotes: false });

    try {
      await openAssistant(page, workspace);

      const appPage = page.getByTestId('assistant-page');
      const appWelcome = page.getByTestId('assistant-welcome');
      const appLogo = appWelcome.getByRole('img', { name: 'Модуль' });
      const designLogo = designPage.locator('.assistant-welcome-logo');
      const appHeading = page.getByRole('heading', {
        level: 1,
        name: `Чем могу помочь, ${workspace.account.user.username}?`,
      });
      const designHeading = designPage.locator('.assistant-welcome-title');
      const appPrompts = appWelcome.getByRole('link');
      const designPrompts = designPage.locator('.assistant-prompt-link');
      const appModuleTrigger = page.getByTestId('assistant-module-trigger');
      const appLaunchTrigger = page.getByTestId('assistant-launch-trigger');
      const designModuleTrigger = designPage.locator('.scope-trigger').filter({
        hasText: 'Вайб-кодинг и AI-разработка',
      });
      const designLaunchTrigger = designPage.locator('.scope-trigger').filter({
        hasText: 'Запуск 2',
      });
      const appComposer = page.getByTestId('assistant-composer');
      const designComposer = designPage.locator('.assistant-composer');
      const appTextarea = page.getByTestId('assistant-question');
      const designTextarea = designPage.locator('.composer-input-card textarea');
      const appSend = page.getByTestId('assistant-send');
      const designSend = designPage.locator('.composer-send-btn');
      const appAssistantNav = page
        .getByRole('navigation', { name: 'Основная навигация', exact: true })
        .getByRole('link', { name: 'Ассистент', exact: true });
      const designSelectedNav = designPage.locator('.sidebar .nav-item.is-selected');

      await expect(appLogo).toBeVisible();
      await expect(appHeading).toBeVisible();
      await expect(appAssistantNav).toHaveAttribute('aria-current', 'page');
      await expect(appPrompts).toHaveCount(PROMPT_TEXTS.length);
      await expect(designPrompts).toHaveCount(PROMPT_TEXTS.length);

      for (const [index, text] of PROMPT_TEXTS.entries()) {
        await expect(appPrompts.nth(index)).toHaveAccessibleName(text);
        await expect(appPrompts.nth(index)).toHaveAttribute(
          'href',
          `#assistant-prompt-${String(index + 1)}`,
        );
        await expect(designPrompts.nth(index)).toContainText(text);
      }

      await expect(appTextarea).toHaveAttribute(
        'placeholder',
        'Спросите что-нибудь по содержимому модулей...',
      );
      await expect(designTextarea).toHaveAttribute(
        'placeholder',
        'Спросите что-нибудь по содержимому модулей...',
      );
      await expect(appSend).toHaveAccessibleName('Отправить');
      await expect(appModuleTrigger).toHaveAccessibleName(workspace.module.title);
      await expect(appLaunchTrigger).toHaveAccessibleName('Все запуски модуля');
      await expect(page.getByRole('button', { name: 'Новый диалог' })).toHaveCount(0);

      await expectStyleParity(appLogo, designLogo, {
        props: ['display', 'width', 'height', 'marginBottom'],
        label: 'welcome logo',
      });
      await expectStyleParity(appHeading, designHeading, {
        props: [
          ...STYLE_GROUPS.typography,
          'marginTop',
          'marginRight',
          'marginBottom',
          'marginLeft',
        ],
        label: 'welcome heading',
      });
      await expectStyleParity(appPrompts.first(), designPrompts.first(), {
        props: [
          ...STYLE_GROUPS.layout,
          ...STYLE_GROUPS.typography,
          ...STYLE_GROUPS.spacing,
        ],
        label: 'first prompt link',
      });
      await expectStyleParity(appComposer, designComposer, {
        props: SURFACE_BOX_PROPS,
        label: 'assistant composer',
      });
      await expectStyleParity(appModuleTrigger, designModuleTrigger, {
        props: CONTROL_BOX_PROPS,
        overrides: { lineHeight: '20px' },
        label: 'module scope trigger',
      });
      await expectStyleParity(appLaunchTrigger, designModuleTrigger, {
        props: CONTROL_BOX_PROPS,
        overrides: { lineHeight: '20px' },
        label: 'launch scope trigger',
      });
      await expectStyleParity(appTextarea, designTextarea, {
        props: [
          'fontFamily',
          'fontSize',
          'fontWeight',
          'lineHeight',
          'color',
          'backgroundColor',
          'borderTopWidth',
          'borderRightWidth',
          'borderBottomWidth',
          'borderLeftWidth',
          'borderTopStyle',
          'resize',
        ],
        label: 'composer textarea',
      });
      await expectStyleParity(appSend, designSend, {
        props: ACTION_BUTTON_PROPS,
        label: 'composer send button',
      });
      await expectStyleParity(appAssistantNav, designSelectedNav, {
        props: [
          ...STYLE_GROUPS.layout,
          ...STYLE_GROUPS.typography,
          ...STYLE_GROUPS.spacing,
          ...STYLE_GROUPS.surface,
          'height',
        ],
        label: 'selected assistant sidebar link',
      });

      await expectBoxParity(appLogo, designLogo, {
        width: true,
        height: true,
        label: 'welcome logo bounds',
      });
      await expectBoxParity(appComposer, designComposer, {
        width: true,
        height: true,
        label: 'composer bounds',
      });
      await expectAbove(appLogo, appHeading, {
        gap: await verticalGap(designLogo, designHeading),
        label: 'welcome logo above heading',
      });
      await expectAbove(appHeading, appPrompts.first(), {
        gap: await verticalGap(designHeading, designPrompts.first()),
        label: 'welcome heading above prompts',
      });
      await expectSameRow([appModuleTrigger, appLaunchTrigger], {
        label: 'scope triggers share a row',
      });
      await expectLeftOf(appModuleTrigger, appLaunchTrigger, {
        gap: await horizontalGap(designModuleTrigger, designLaunchTrigger),
        label: 'scope triggers order and gap',
      });
      await expectVisualOrderParity(
        appLogo,
        appHeading,
        designLogo,
        designHeading,
        { axis: 'vertical', label: 'welcome logo above title' },
      );
      await expectIconBeforeLabel(
        appPrompts.first(),
        designPrompts.first(),
        PROMPT_TEXTS[0],
        'first prompt icon before text',
      );
      await expectIconBeforeLabel(
        appModuleTrigger,
        designModuleTrigger,
        workspace.module.title,
        'module scope trigger icon before label',
      );
      await expectIconBeforeLabel(
        appLaunchTrigger,
        designLaunchTrigger,
        'Все запуски модуля',
        'launch scope trigger icon before label',
        'Запуск 2',
      );
      await expectContained(appWelcome, appPage, { label: 'welcome inside assistant page' });
      await expectContained(appComposer, appPage, { label: 'composer inside assistant page' });
      await expectNoHorizontalOverflow(page);
    } finally {
      await designPage.close();
    }
  });

  test('[D44] 32b-assistant-module-scope.html — module popover selection and launch popover scope match reference', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(context, '32b-assistant-module-scope.html');
    const workspace = await seedDesignWorkspace({ withContent: false, withNotes: false });
    const extraTitles = [
      'UX/UI',
      'Backend-разработка',
      'Веб-разработка',
      'Базы данных',
      'Frontend-разработка',
    ];

    for (const title of extraTitles) {
      await createModule(workspace.account.config, workspace.account.token, {
        title,
        description: `Дополнительный модуль ${title}`,
      });
    }

    try {
      await openAssistant(page, workspace);

      const appModuleTrigger = page.getByTestId('assistant-module-trigger');
      const appLaunchTrigger = page.getByTestId('assistant-launch-trigger');
      const designOpenModuleTrigger = designPage.locator('.scope-trigger.is-open').filter({
        hasText: 'Вайб-кодинг и AI-разработка',
      });
      const designClosedLaunchTrigger = designPage.locator('.scope-trigger').filter({
        hasText: 'Запуск 2',
      });

      await appModuleTrigger.click();

      const modulePopover = page.getByTestId('assistant-module-popover');
      const designModulePopover = designPage.locator('.scope-popover.is-module');

      await expect(modulePopover).toBeVisible();
      await expect(modulePopover).toHaveAttribute('role', 'listbox');
      await expect(modulePopover).toHaveAccessibleName('Модуль');
      await expect(modulePopover.getByText('Модуль', { exact: true })).toBeVisible();

      const options = modulePopover.getByRole('option');
      const expectedModuleTitles = [workspace.module.title, ...extraTitles];

      await expect(options).toHaveCount(expectedModuleTitles.length);
      for (const [index, title] of expectedModuleTitles.entries()) {
        await expect(options.nth(index)).toHaveAccessibleName(title);
        await expect(options.nth(index)).toHaveAttribute(
          'aria-selected',
          index === 0 ? 'true' : 'false',
        );
      }
      await expect(options.first().locator('img')).toHaveCount(1);
      await expect(options.nth(1).locator('img')).toHaveCount(0);
      await expect(designPage.locator('.scope-popover.is-module .scope-option')).toHaveCount(
        expectedModuleTitles.length,
      );
      await expect(designPage.locator('.scope-popover.is-module .scope-option.is-selected')).toHaveCount(1);

      const designSelectedOption = designPage.locator('.scope-option.is-selected');
      const designUnselectedOption = designPage.locator('.scope-option:not(.is-selected)').first();

      await expectStyleParity(modulePopover, designModulePopover, {
        props: SURFACE_BOX_PROPS,
        label: 'module scope popover',
      });
      await expectStyleParity(options.first(), designSelectedOption, {
        props: [...CONTROL_BOX_PROPS, 'height'],
        label: 'selected module option',
      });
      await expectStyleParity(options.nth(1), designUnselectedOption, {
        props: [...CONTROL_BOX_PROPS, 'height'],
        label: 'unselected module option',
      });
      await expectStyleParity(appModuleTrigger, designOpenModuleTrigger, {
        props: CONTROL_BOX_PROPS,
        label: 'open module trigger',
      });
      await expectStyleParity(appLaunchTrigger, designClosedLaunchTrigger, {
        props: CONTROL_BOX_PROPS,
        label: 'closed launch trigger',
      });
      await expectBoxParity(modulePopover, designModulePopover, {
        width: true,
        height: true,
        label: 'module popover bounds',
      });
      await expectAbove(modulePopover, page.getByTestId('assistant-composer'), {
        gap: await verticalGap(designModulePopover, designPage.locator('.assistant-composer')),
        label: 'module popover above composer',
      });
      await expectIconBeforeLabel(
        appModuleTrigger,
        designOpenModuleTrigger,
        workspace.module.title,
        'open module trigger folder icon before label',
      );
      await expectIconBeforeLabel(
        appLaunchTrigger,
        designClosedLaunchTrigger,
        'Все запуски модуля',
        'closed launch trigger layers icon before label',
        'Запуск 2',
      );
      await expectVisualOrderParity(
        options.first().locator('span'),
        options.first().locator('img'),
        designSelectedOption.locator('span'),
        designSelectedOption.locator('img'),
        { axis: 'horizontal', label: 'selected module option label before check icon' },
      );

      // Opening the launch popover closes the module popover and lists scope options.
      await appLaunchTrigger.click();
      await expect(modulePopover).toBeHidden();

      const launchPopover = page.getByTestId('assistant-launch-popover');

      await expect(launchPopover).toBeVisible();
      await expect(launchPopover).toHaveAccessibleName('Область поиска');
      await expect(launchPopover.getByText('Область поиска', { exact: true })).toBeVisible();
      await expect(launchPopover.getByRole('separator')).toBeVisible();

      const launchOptions = launchPopover.getByRole('option');

      await expect(launchOptions).toHaveCount(3);
      await expect(launchOptions.nth(0)).toHaveAccessibleName('Все запуски модуля');
      await expect(launchOptions.nth(0)).toHaveAttribute('aria-selected', 'true');
      await expect(launchOptions.nth(0).locator('img')).toHaveCount(1);
      await expect(launchOptions.nth(1)).toHaveAccessibleName(workspace.launch.title);
      await expect(launchOptions.nth(2)).toHaveAccessibleName(workspace.sourceLaunch.title);
      await expectStyleParity(launchPopover, designModulePopover, {
        props: SURFACE_BOX_PROPS,
        label: 'launch scope popover base surface',
      });

      await page.getByRole('option', { name: workspace.sourceLaunch.title, exact: true }).click();
      await expect(appLaunchTrigger).toHaveAccessibleName(workspace.sourceLaunch.title);
      await expect(launchPopover).toBeHidden();

      await appModuleTrigger.click();
      const reopenedModulePopover = page.getByTestId('assistant-module-popover');
      await reopenedModulePopover.getByRole('option', { name: 'UX/UI', exact: true }).click();
      await expect(appModuleTrigger).toHaveAccessibleName('UX/UI');
      await expect(appLaunchTrigger).toHaveAccessibleName('Все запуски модуля');

      // 360px: popovers and composer stay inside the viewport without page overflow.
      await page.setViewportSize(MOBILE_VIEWPORT);
      await appModuleTrigger.click();
      await expect(page.getByTestId('assistant-module-popover')).toBeVisible();

      const mobileModuleBox = await boxOf(page.getByTestId('assistant-module-popover'));

      expect(mobileModuleBox.x).toBeGreaterThanOrEqual(-2);
      expect(mobileModuleBox.x + mobileModuleBox.width).toBeLessThanOrEqual(
        MOBILE_VIEWPORT.width + 2,
      );
      await appLaunchTrigger.click();
      await expect(page.getByTestId('assistant-launch-popover')).toBeVisible();

      const mobileLaunchBox = await boxOf(page.getByTestId('assistant-launch-popover'));

      expect(mobileLaunchBox.x).toBeGreaterThanOrEqual(-2);
      expect(mobileLaunchBox.x + mobileLaunchBox.width).toBeLessThanOrEqual(
        MOBILE_VIEWPORT.width + 2,
      );
      await expectNoHorizontalOverflow(page);
    } finally {
      await designPage.close();
    }
  });

  test('[D45] 33-assistant-searching.html — searching state geometry matches the reference', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(context, '33-assistant-searching.html');
    const workspace = await seedDesignWorkspace({ withContent: false, withNotes: false });
    const gate = deferred<void>();
    const seen = deferred<AskPayload>();
    const question = 'Какие требования к защите MVP и какие были трудности?';

    await interceptAsk(page, {
      response: { status: 'no_sources', answer: '', sources: [] },
      gate: gate.promise,
      seen: (payload) => seen.resolve(payload),
    });

    try {
      await openAssistant(page, workspace);
      await expect(page.getByRole('button', { name: 'Новый диалог' })).toHaveCount(0);

      await sendQuestion(page, question);
      const payload = await seen.promise;

      expect(payload).toEqual({ module_id: workspace.module.id, question });
      expect(payload.launch_id).toBeUndefined();

      const appTopBar = page.getByTestId('assistant-top-bar');
      const designTopBar = designPage.locator('.assistant-top-bar');
      const appNewDialog = page.getByRole('button', { name: 'Новый диалог', exact: true });
      const designNewDialog = designPage.locator('.assistant-top-bar .btn-primary');
      const appBubble = page.getByTestId('assistant-user-bubble-1');
      const designBubble = designPage.locator('.user-bubble');
      const appReply = page.getByTestId('assistant-reply-1');
      const appReplyHeader = appReply.getByText('Ассистент', { exact: true }).locator('..');
      const designReplyHeader = designPage.locator('.assistant-reply-header').first();
      const appSearching = appReply.getByText('Ищу по материалам...', { exact: true });
      const designSearching = designPage.locator('.assistant-searching-text');
      const appComposer = page.getByTestId('assistant-composer');
      const designComposer = designPage.locator('.assistant-composer');

      await expect(appTopBar).toBeVisible();
      await expect(appNewDialog).toBeVisible();
      await expect(appBubble).toHaveText(question);
      await expect(appReplyHeader).toContainText('Ассистент');
      await expect(appSearching).toBeVisible();
      await expect(appSearching).toHaveAttribute('role', 'status');
      await expect(page.getByLabel('Вопрос ассистенту')).toHaveAttribute(
        'placeholder',
        'Спросите что-нибудь по содержимому модулей...',
      );
      await expect(page.getByRole('button', { name: 'Отправить', exact: true })).toBeDisabled();

      await expectStyleParity(appTopBar, designTopBar, {
        props: [...STYLE_GROUPS.layout, 'minHeight', 'justifyContent'],
        label: 'assistant top bar',
      });
      await expectStyleParity(appNewDialog, designNewDialog, {
        props: ACTION_BUTTON_PROPS,
        label: 'new dialog primary button',
      });
      await expectStyleParity(appBubble, designBubble, {
        props: [
          ...STYLE_GROUPS.surface,
          ...STYLE_GROUPS.typography,
          ...STYLE_GROUPS.spacing,
        ],
        label: 'user bubble',
      });
      await expectStyleParity(appReplyHeader, designReplyHeader, {
        props: [
          ...STYLE_GROUPS.layout,
          ...STYLE_GROUPS.typography,
          ...STYLE_GROUPS.spacing,
        ],
        label: 'assistant reply header',
      });
      await expectStyleParity(appSearching, designSearching, {
        props: [...STYLE_GROUPS.typography, ...STYLE_GROUPS.spacing],
        label: 'searching status text',
      });
      await expectStyleParity(appComposer, designComposer, {
        props: SURFACE_BOX_PROPS,
        label: 'searching composer',
      });

      await expectBoxParity(appNewDialog, designNewDialog, {
        width: true,
        height: true,
        label: 'new dialog button bounds',
      });
      await expectBoxParity(appBubble, designBubble, {
        width: true,
        height: true,
        label: 'user bubble bounds',
      });
      await expectAbove(appNewDialog, appBubble, {
        gap: await verticalGap(designNewDialog, designBubble),
        label: 'top bar above user bubble',
      });
      await expectAbove(appBubble, appSearching, {
        gap: await verticalGap(designBubble, designSearching),
        label: 'user bubble above searching status',
      });
      await expectVisualOrderParity(
        appNewDialog.locator('img'),
        appNewDialog.locator('span'),
        designNewDialog.locator('img'),
        designNewDialog.locator('span'),
        { axis: 'horizontal', label: 'new dialog icon before label' },
      );
      await expectVisualOrderParity(
        appReplyHeader.locator('img'),
        appReplyHeader.locator('span'),
        designReplyHeader.locator('img'),
        designReplyHeader.locator('span'),
        { axis: 'horizontal', label: 'reply logo before assistant label' },
      );
      await expectVisualOrderParity(
        appBubble,
        appReplyHeader,
        designBubble,
        designReplyHeader,
        { axis: 'vertical', label: 'user bubble above assistant reply' },
      );
      await expectContained(appBubble, page.getByTestId('assistant-messages'), {
        label: 'user bubble inside messages',
      });
      await expectContained(appComposer, page.getByTestId('assistant-page'), {
        label: 'composer inside assistant page',
      });
      await expectAbove(appSearching, appComposer, {
        gap: await verticalGap(designSearching, designPage.locator('.assistant-composer')),
        label: 'searching reply above composer',
      });
      await expectNoHorizontalOverflow(page);
    } finally {
      gate.resolve();
      await designPage.close();
    }

    await expect(page.getByText(/не нашлось фрагментов/)).toBeVisible();
  });

  test('[D46] 34-assistant-answer.html — answer citations and source cards match reference', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(context, '34-assistant-answer.html');
    const workspace = await seedDesignWorkspace({ withContent: false, withNotes: false });
    const seen = deferred<AskPayload>();
    const question = 'Какие требования к защите MVP и какие были трудности?';
    const answer =
      'Для защиты MVP команды представляют работающий репозиторий, автотесты с покрытием ≥70% и презентацию архитектуры [S1]. Среди основных трудностей отмечены настройка Docker Compose на macOS ARM64 [S2] и нехватка времени на проверку безопасности [S3].';
    const sources = [
      makeSource(workspace, {
        source_id: 'S1',
        material_id: workspace.materials[0]?.id ?? 1001,
        title: 'Тематический план модуля',
        page_number: 4,
      }),
      makeSource(workspace, {
        source_id: 'S2',
        material_id: workspace.materials[2]?.id ?? 1002,
        title: 'Практическое задание №2: REST API',
        page_number: 2,
      }),
      makeSource(workspace, {
        source_id: 'S3',
        material_id: workspace.materials[3]?.id ?? 1003,
        title: 'Чек-лист безопасности кода',
        page_number: 1,
      }),
    ];

    await interceptAsk(page, {
      response: { status: 'ok', answer, sources },
      seen: (payload) => seen.resolve(payload),
    });

    try {
      await openAssistant(page, workspace);
      await selectLaunch(page, workspace.sourceLaunch.title);
      await sendQuestion(page, question);

      const payload = await seen.promise;

      expect(payload).toEqual({
        module_id: workspace.module.id,
        launch_id: workspace.sourceLaunch.id,
        question,
      });

      const appReply = page.getByTestId('assistant-reply-1');
      const appBubble = page.getByTestId('assistant-user-bubble-1');
      const designBubble = designPage.locator('.user-bubble');

      await expect(appBubble).toBeVisible();
      await expect(appReply.getByText('Ассистент', { exact: true })).toBeVisible();
      await expect(appReply.getByText(/Для защиты MVP/)).toBeVisible();

      const appLinks = appReply.locator('a');
      const designLinks = designPage.locator('.source-ref-link');

      await expect(appLinks).toHaveCount(3);
      await expect(designLinks).toHaveCount(3);
      expect(await appLinks.allTextContents()).toEqual(['[S1]', '[S2]', '[S3]']);
      expect(await appLinks.evaluateAll((links) => links.map((link) => link.getAttribute('href')))).toEqual([
        '#src-1',
        '#src-2',
        '#src-3',
      ]);
      expect(await designLinks.allTextContents()).toEqual(['[S1]', '[S2]', '[S3]']);

      const appGrid = page.getByTestId('assistant-source-grid');
      const designGrid = designPage.locator('.source-cards-grid');
      const appCards = appGrid.getByRole('article');
      const designCards = designPage.locator('.source-card');

      await expect(appGrid).toBeVisible();
      await expect(appCards).toHaveCount(3);
      await expect(designCards).toHaveCount(3);

      const expectedCards = [
        { id: 'src-1', sourceId: 'S1', title: 'Тематический план модуля', page: 'Стр. 4' },
        { id: 'src-2', sourceId: 'S2', title: 'Практическое задание №2: REST API', page: 'Стр. 2' },
        { id: 'src-3', sourceId: 'S3', title: 'Чек-лист безопасности кода', page: 'Стр. 1' },
      ];

      for (const [index, expected] of expectedCards.entries()) {
        const card = appCards.nth(index);

        await expect(card).toHaveAttribute('id', expected.id);
        await expect(card).toContainText(expected.sourceId);
        await expect(card.getByRole('heading', { level: 3, name: expected.title })).toBeVisible();
        await expect(card).toContainText(expected.page);
        await expect(
          card.getByRole('button', { name: `Скачать источник ${expected.sourceId}` }),
        ).toBeVisible();
      }

      const appReplyHeader = appReply.getByText('Ассистент', { exact: true }).locator('..');
      const designReplyHeader = designPage.locator('.assistant-reply-header').first();
      const appAnswer = appReply.locator('p').filter({ hasText: 'Для защиты MVP' });
      const designAnswer = designPage.locator('.assistant-answer-text').first();
      const appFirstBadge = appCards.first().locator('span').first();
      const designFirstBadge = designPage.locator('.badge-source').first();
      const appFirstDownload = appCards.first().getByRole('button', { name: 'Скачать источник S1' });
      const designFirstDownload = designPage.locator('.icon-btn-bordered').first();
      const appFirstTitle = appCards.first().getByRole('heading', { level: 3 });
      const designFirstTitle = designPage.locator('.source-card-title').first();
      const appFirstPage = appCards.first().getByText('Стр. 4', { exact: true });
      const designFirstPage = designPage.locator('.source-card-page').first();

      await expectStyleParity(appReplyHeader, designReplyHeader, {
        props: [
          ...STYLE_GROUPS.layout,
          ...STYLE_GROUPS.typography,
          ...STYLE_GROUPS.spacing,
        ],
        label: 'answer reply header',
      });
      await expectStyleParity(appAnswer, designAnswer, {
        props: [...STYLE_GROUPS.typography, ...STYLE_GROUPS.spacing],
        label: 'answer text',
      });
      await expectStyleParity(appLinks.first(), designLinks.first(), {
        props: [
          ...STYLE_GROUPS.typography,
          'textDecorationLine',
          'textDecorationStyle',
          'textDecorationColor',
        ],
        label: 'source citation link',
      });
      await expectStyleParity(appCards.first(), designCards.first(), {
        props: [...STYLE_GROUPS.surface, ...STYLE_GROUPS.spacing, ...STYLE_GROUPS.layout, 'minHeight', 'justifyContent'],
        label: 'source card surface and layout',
      });
      await expectStyleParity(appFirstBadge, designFirstBadge, {
        props: [...STYLE_GROUPS.layout, ...STYLE_GROUPS.typography, ...STYLE_GROUPS.surface, 'height'],
        label: 'source badge',
      });
      await expectStyleParity(appFirstDownload, designFirstDownload, {
        props: [
          ...STYLE_GROUPS.surface,
          ...STYLE_GROUPS.layout,
          ...STYLE_GROUPS.spacing,
          'width',
          'height',
        ],
        label: 'source download button',
      });
      await expectStyleParity(appFirstTitle, designFirstTitle, {
        props: [...STYLE_GROUPS.typography, ...STYLE_GROUPS.spacing],
        label: 'source card title',
      });
      await expectStyleParity(appFirstPage, designFirstPage, {
        props: STYLE_GROUPS.typography,
        label: 'source card page label',
      });

      await expectGridParity(appGrid, designGrid, {
        minTracks: 3,
        maxTracks: 3,
        label: 'source cards three-column grid',
      });
      await expectBoxParity(appCards.first(), designCards.first(), {
        width: true,
        height: true,
        label: 'source card bounds',
      });
      await expectBoxParity(appFirstDownload, designFirstDownload, {
        width: true,
        height: true,
        label: 'source download button bounds',
      });
      await expectBoxParity(appFirstBadge, designFirstBadge, {
        width: false,
        height: true,
        label: 'source badge height',
      });
      await expectSameRow([appCards.nth(0), appCards.nth(1), appCards.nth(2)], {
        label: 'source cards share a row',
      });
      await expectVisualOrderParity(
        appCards.nth(0),
        appCards.nth(1),
        designCards.nth(0),
        designCards.nth(1),
        { axis: 'horizontal', label: 'source cards S1 before S2' },
      );
      await expectVisualOrderParity(
        appCards.nth(1),
        appCards.nth(2),
        designCards.nth(1),
        designCards.nth(2),
        { axis: 'horizontal', label: 'source cards S2 before S3' },
      );
      await expectLeftOf(appCards.nth(0), appCards.nth(1), {
        gap: await horizontalGap(designCards.nth(0), designCards.nth(1)),
        label: 'source card gap',
      });
      await expectAbove(appAnswer, appGrid, {
        gap: await verticalGap(designAnswer, designGrid),
        label: 'answer text above source cards',
      });
      await expectVisualOrderParity(
        appReplyHeader.locator('img'),
        appReplyHeader.locator('span'),
        designReplyHeader.locator('img'),
        designReplyHeader.locator('span'),
        { axis: 'horizontal', label: 'answer reply logo before label' },
      );
      await expectVisualOrderParity(
        appBubble,
        appReplyHeader,
        designBubble,
        designReplyHeader,
        { axis: 'vertical', label: 'user bubble above answer reply' },
      );
      await expectVisualOrderParity(
        appFirstBadge,
        appFirstDownload,
        designFirstBadge,
        designFirstDownload,
        { axis: 'horizontal', label: 'source badge before download action' },
      );
      await expectNoHorizontalOverflow(page);

      // 360px: source cards collapse to one column and nothing overflows the viewport.
      await page.setViewportSize(MOBILE_VIEWPORT);
      await expectAbove(appCards.nth(0), appCards.nth(1), {
        gap: 14,
        tolerancePx: 4,
        label: '360 source cards stack vertically',
      });
      const mobileCardBox = await boxOf(appCards.first());
      const mobileComposerBox = await boxOf(page.getByTestId('assistant-composer'));

      expect(mobileCardBox.x).toBeGreaterThanOrEqual(-2);
      expect(mobileCardBox.x + mobileCardBox.width).toBeLessThanOrEqual(MOBILE_VIEWPORT.width + 2);
      expect(mobileComposerBox.x).toBeGreaterThanOrEqual(-2);
      expect(mobileComposerBox.x + mobileComposerBox.width).toBeLessThanOrEqual(
        MOBILE_VIEWPORT.width + 2,
      );
      await expectNoHorizontalOverflow(page);
      await expectNoInnerHorizontalOverflow(
        [page.locator('#main-content'), page.getByTestId('assistant-page')],
        { label: '360 assistant inner overflow' },
      );
    } finally {
      await designPage.close();
    }
  });

  test('[D47] 34b-assistant-no-results.html — no-sources copy and composer match reference', async ({
    page,
    context,
  }) => {
    test.setTimeout(120_000);
    const designPage = await openReference(context, '34b-assistant-no-results.html');
    const workspace = await seedDesignWorkspace({ withContent: false, withNotes: false });
    const seen = deferred<AskPayload>();
    const question = 'Какие билеты были на экзамене по алгоритмам?';
    const expectedAnswer = `В проиндексированных материалах выбранной области («${workspace.module.title} • ${workspace.sourceLaunch.title}») не нашлось фрагментов по этому запросу. Попробуйте расширить область поиска до «Все запуски модуля» или выбрать другой модуль.`;

    await interceptAsk(page, {
      response: { status: 'no_sources', answer: '', sources: [] },
      seen: (payload) => seen.resolve(payload),
    });

    try {
      await openAssistant(page, workspace);
      await selectLaunch(page, workspace.sourceLaunch.title);
      await sendQuestion(page, question);

      const payload = await seen.promise;

      expect(payload).toEqual({
        module_id: workspace.module.id,
        launch_id: workspace.sourceLaunch.id,
        question,
      });

      const appAnswer = page.getByText(expectedAnswer, { exact: true });
      const designAnswer = designPage.locator('.assistant-answer-text');
      const appBubble = page.getByTestId('assistant-user-bubble-1');
      const designBubble = designPage.locator('.user-bubble');
      const appNewDialog = page.getByRole('button', { name: 'Новый диалог', exact: true });
      const designNewDialog = designPage.locator('.assistant-top-bar .btn-primary');
      const appReply = page.getByTestId('assistant-reply-1');
      const appReplyHeader = appReply.getByText('Ассистент', { exact: true }).locator('..');
      const designReplyHeader = designPage.locator('.assistant-reply-header').first();
      const appTextarea = page.getByTestId('assistant-question');
      const designTextarea = designPage.locator('.composer-input-card textarea');
      const appLaunchTrigger = page.getByTestId('assistant-launch-trigger');
      const designLaunchTrigger = designPage.locator('.scope-trigger').filter({
        hasText: workspace.sourceLaunch.title,
      });

      await expect(appAnswer).toBeVisible();
      await expect(appBubble).toHaveText(question);
      await expect(appNewDialog).toBeVisible();
      await expect(appReplyHeader).toContainText('Ассистент');
      await expect(appTextarea).toHaveAttribute('placeholder', 'Задайте другой вопрос...');
      await expect(designTextarea).toHaveAttribute('placeholder', 'Задайте другой вопрос...');
      await expect(appLaunchTrigger).toHaveAccessibleName(workspace.sourceLaunch.title);
      await expect(page.getByTestId('assistant-source-grid')).toHaveCount(0);
      await expect(page.getByTestId('assistant-source-grid').locator('article')).toHaveCount(0);
      await expect(appReply.locator('a')).toHaveCount(0);

      await expectStyleParity(appAnswer, designAnswer, {
        props: [...STYLE_GROUPS.typography, ...STYLE_GROUPS.spacing],
        label: 'no-sources answer text',
      });
      await expectStyleParity(appBubble, designBubble, {
        props: [
          ...STYLE_GROUPS.surface,
          ...STYLE_GROUPS.typography,
          ...STYLE_GROUPS.spacing,
        ],
        label: 'no-sources user bubble',
      });
      await expectStyleParity(appNewDialog, designNewDialog, {
        props: ACTION_BUTTON_PROPS,
        label: 'no-sources new dialog button',
      });
      await expectStyleParity(appTextarea, designTextarea, {
        props: [
          'fontFamily',
          'fontSize',
          'fontWeight',
          'lineHeight',
          'color',
          'backgroundColor',
          'borderTopWidth',
          'borderRightWidth',
          'borderBottomWidth',
          'borderLeftWidth',
          'borderTopStyle',
          'resize',
        ],
        label: 'no-sources composer textarea',
      });
      await expectStyleParity(appLaunchTrigger, designLaunchTrigger, {
        props: CONTROL_BOX_PROPS,
        label: 'no-sources launch trigger',
      });

      await expectBoxParity(appBubble, designBubble, {
        width: true,
        height: true,
        label: 'no-sources user bubble bounds',
      });
      await expectBoxParity(appNewDialog, designNewDialog, {
        width: true,
        height: true,
        label: 'no-sources new dialog button bounds',
      });
      await expectAbove(appBubble, appReplyHeader, {
        gap: await verticalGap(designBubble, designReplyHeader),
        label: 'no-sources user bubble above reply header',
      });
      await expectAbove(appReplyHeader, appAnswer, {
        gap: await verticalGap(designReplyHeader, designAnswer),
        label: 'no-sources reply header above answer text',
      });
      await expectVisualOrderParity(
        appReplyHeader.locator('img'),
        appReplyHeader.locator('span'),
        designReplyHeader.locator('img'),
        designReplyHeader.locator('span'),
        { axis: 'horizontal', label: 'no-sources reply logo before label' },
      );
      await expectIconBeforeLabel(
        appNewDialog,
        designNewDialog,
        'Новый диалог',
        'no-sources new dialog icon before label',
      );
      await expectIconBeforeLabel(
        appLaunchTrigger,
        designLaunchTrigger,
        workspace.sourceLaunch.title,
        'no-sources launch trigger icon before label',
      );
      await expectContained(appAnswer, page.getByTestId('assistant-page'), {
        label: 'no-sources answer contained in assistant page',
      });
      await expectNoHorizontalOverflow(page);
    } finally {
      await designPage.close();
    }
  });
});
