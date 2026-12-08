import { randomUUID } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { expectNoSeriousA11yViolations } from './helpers.ts';

/** The Compose Mailpit: receives the API emails and shows them (and has an API to read them). */
const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025';

/** The text of the latest email to `to` with this subject (waits for it to arrive). */
async function latestEmail(request: APIRequestContext, to: string, subject: string) {
  let text = '';
  await expect
    .poll(
      async () => {
        const search = await request.get(`${MAILPIT}/api/v1/search`, {
          params: { query: `to:"${to}" subject:"${subject}"` },
        });
        const { messages } = (await search.json()) as { messages: { ID: string }[] };
        const id = messages[0]?.ID;
        if (!id) return false;
        text = (
          (await (await request.get(`${MAILPIT}/api/v1/message/${id}`)).json()) as {
            Text: string;
          }
        ).Text;
        return true;
      },
      { message: `email "${subject}" to ${to}`, timeout: 15_000 },
    )
    .toBe(true);
  return text;
}

test('resets a forgotten password: email, single-use link, sessions ended', async ({
  browser,
  request,
}) => {
  // A NEW person: the test ends their sessions (CLAUDE.md, shared accounts).
  const email = `recupera-${randomUUID().slice(0, 8)}@exemplo.pt`;
  const elsewhere = await browser.newContext(); // another device, with an open session
  const registered = await elsewhere.request.post('/api/auth/register', {
    data: { email, password: 'palavra-passe-antiga', name: 'Joana' },
  });
  expect(registered.status()).toBe(201);

  const page = await (
    await browser.newContext({ viewport: { width: 390, height: 844 } })
  ).newPage();
  await page.goto('/login');
  await page.getByRole('link', { name: 'Esqueci-me da palavra-passe' }).click();
  await expect(page.getByRole('heading', { name: 'Recuperar a palavra-passe' })).toBeVisible();
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Enviar o link' }).click();
  await expect(page.getByRole('status')).toContainText(`Se existir uma conta com ${email}`);
  await expectNoSeriousA11yViolations(page);

  // The email reached Mailpit, with the link on the public address and the token in the fragment.
  const text = await latestEmail(request, email, 'Recuperar a palavra-passe do Comanda');
  const link = /^(https?:\/\/\S+\/reset-password#token=[A-Za-z0-9_-]{43})$/m.exec(text)?.[1];
  expect(link, text).toBeDefined();

  await page.goto(link ?? '');
  // The token leaves the address as soon as the page reads it (history, copied links).
  await expect(page).toHaveURL(/\/reset-password$/);
  await page.getByLabel('Nova palavra-passe', { exact: true }).fill('palavra-passe-nova');
  await page.getByLabel('Repetir a nova palavra-passe').fill('outra-coisa');
  await page.getByRole('button', { name: 'Guardar a nova palavra-passe' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'não são iguais' })).toBeVisible();
  await page.getByLabel('Repetir a nova palavra-passe').fill('palavra-passe-nova');
  await page.getByRole('button', { name: 'Guardar a nova palavra-passe' }).click();
  await expect(page.getByRole('status')).toContainText('Palavra-passe alterada');
  await expectNoSeriousA11yViolations(page);

  // The other device's session ended, and the notice arrived.
  expect((await elsewhere.request.get('/api/auth/me')).status()).toBe(401);
  await latestEmail(request, email, 'A sua palavra-passe do Comanda foi alterada');

  // The same link again (as if from the email, in a new tab): no longer valid.
  const again = await page.context().newPage();
  await again.goto(link ?? '');
  await again.getByLabel('Nova palavra-passe', { exact: true }).fill('mais-uma-nova');
  await again.getByLabel('Repetir a nova palavra-passe').fill('mais-uma-nova');
  await again.getByRole('button', { name: 'Guardar a nova palavra-passe' }).click();
  await expect(
    again.getByRole('alert').filter({ hasText: 'Este link já não é válido' }),
  ).toBeVisible();
  await expect(again.getByRole('link', { name: 'Pedir um novo link' })).toBeVisible();
  await again.close();

  // Logs in with the new one.
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Palavra-passe').fill('palavra-passe-nova');
  await page.getByRole('button', { name: 'Entrar' }).click();
  await expect(page).toHaveURL(/\/admin$/);
  await elsewhere.close();
  await page.context().close();
});
