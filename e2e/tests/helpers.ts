import AxeBuilder from '@axe-core/playwright';
import { expect, type Browser, type Page } from '@playwright/test';

/** The `pnpm seed` accounts (test password). */
export const DEMO_PASSWORD = 'comanda-demo';

export async function expectNoSeriousA11yViolations(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  const serious = results.violations.filter(
    (v) => v.impact === 'serious' || v.impact === 'critical',
  );
  // With the missing elements, so you know where to fix.
  expect(
    serious.map((v) => `${v.id}: ${v.help} → ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([]);
}

/**
 * Recording the demo (`PW_TILE=1`, with `--headed`): each actor gets its own window, the
 * page follows the window size (no fixed viewport), and `tileWindows` sets them side by side.
 */
const TILE = process.env.PW_TILE === '1';

/** A context's options: the given viewport, or none when recording the demo. */
export function contextOptions(viewport?: { width: number; height: number }) {
  if (TILE) return { viewport: null };
  return viewport ? { viewport } : {};
}

/**
 * Sets the pages' windows side by side, filling the screen, in the given order (left to
 * right). Does nothing outside `PW_TILE=1`. Chromium only (the DevTools protocol).
 */
export async function tileWindows(pages: Page[]) {
  const [first] = pages;
  if (!TILE || !first) return;
  const screen = await first.evaluate(() => ({
    width: window.screen.availWidth,
    height: window.screen.availHeight,
  }));
  const width = Math.floor(screen.width / pages.length);
  for (const [i, page] of pages.entries()) {
    const cdp = await page.context().newCDPSession(page);
    const { windowId } = await cdp.send('Browser.getWindowForTarget');
    await cdp.send('Browser.setWindowBounds', {
      windowId,
      bounds: { left: i * width, top: 0, width, height: screen.height, windowState: 'normal' },
    });
    await cdp.detach();
  }
}

/** A new browser context (a "device"), already logged in with a seed account. */
export async function signedInPage(
  browser: Browser,
  email: string,
  viewport = { width: 1920, height: 1080 },
) {
  const context = await browser.newContext(contextOptions(viewport));
  const page = await context.newPage();
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Palavra-passe').fill(DEMO_PASSWORD);
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).toHaveURL(/\/admin$/);
  return page;
}

/**
 * Pairs a new screen the real way: the screen shows the code at `/pair`, and the owner
 * approves it in the backoffice with the requested type. Returns the screen (already in its
 * mode) and the owner's page, to revoke it at the end.
 */
export async function pairScreen(
  browser: Browser,
  kind: 'kiosk' | 'board',
  viewport: { width: number; height: number },
) {
  const screen = await (await browser.newContext({ viewport })).newPage();
  await screen.goto('/pair');
  const code = screen.getByLabel(/^Código \d/);
  await expect(code).toBeVisible();
  const userCode = ((await code.textContent()) ?? '').trim();

  const owner = await signedInPage(browser, 'dono@demo.comanda', { width: 1280, height: 900 });
  const devices = owner.locator('details', {
    has: owner.getByText('Dispositivos de Comanda Burgers Centro'),
  });
  await devices.getByText('Dispositivos de Comanda Burgers Centro').click();
  await devices.getByLabel('Código do ecrã').fill(userCode);
  const name = `${kind} ${userCode}`;
  await devices.getByLabel('Nome do ecrã').fill(name);
  await devices.getByLabel('Tipo').selectOption(kind);
  await devices.getByRole('button', { name: 'Emparelhar' }).click();

  const revoke = async () => {
    await devices.getByRole('button', { name: `Revogar ${name}` }).click();
    await owner.context().close();
    await screen.context().close();
  };
  return { screen, revoke };
}
