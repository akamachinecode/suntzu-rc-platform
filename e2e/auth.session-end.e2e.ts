import { expect, type Page, test } from "./fixtures.ts";
import { expectAccessible } from "./a11y.ts";
import { API, APP } from "./env.ts";
import { codeIn, waitForMail } from "./mail.ts";
import { signedIn } from "./people.ts";

// A session can end while a private page is open: signed out in another tab, revoked, expired. The next
// form sent from that page must lead to sign-in, not to an error page. A form posts to a Server Action,
// which can't follow a redirect from apps/app/src/proxy.ts: the proxy lets it through, the API answers
// the action 401, and the action sends the person to sign in, in a way the page follows.

const TITLE = "Written before the session ended";

/** Sends the form of /notes, open since before the session ended. */
async function sendNote(page: Page) {
  await page.getByLabel("Title").fill(TITLE);
  await page.getByRole("button", { name: "Add note" }).click();
}

/** The sign-in page, asked to come back to /notes. */
async function expectSignIn(page: Page) {
  await expect(page).toHaveURL(/\/sign-in\?next=(%2F|\/)notes$/);
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
}

/**
 * Signs in again, as a person does on SunTzu RC (no passwords): the email, then the code from it.
 * Back on /notes, where the note sent without a session wasn't saved.
 */
async function signInAgain(page: Page, email: string) {
  const since = new Date();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  const code = codeIn(await waitForMail(email, "sign-in", since));
  await page.getByLabel("Code from the email").fill(code);
  await page.getByRole("button", { name: "Sign in with the code" }).click();
  await expect(page).toHaveURL(/\/notes$/);
  await expect(page.getByRole("heading", { level: 1, name: "Notes" })).toBeVisible();
  await expect(page.getByText(TITLE)).toHaveCount(0);
}

/** Ends the session on the API, as another tab of this browser signing out does. */
async function signOutElsewhere(page: Page) {
  const response = await page.request.post(`${API}/auth/sign-out`, { headers: { origin: APP } });
  expect(response.ok(), `sign-out answered ${response.status()}`).toBe(true);
}

test.describe("auth.session-end", () => {
  test("a form sent after signing out in another tab leads to sign-in, then back", async ({
    page,
  }) => {
    const email = await signedIn(page, "session-end");
    await page.goto("/notes");
    await signOutElsewhere(page);
    // The browser no longer has the session cookie: apps/app/src/proxy.ts sees no session.
    expect(
      (await page.context().cookies()).filter((cookie) => cookie.name.includes("session")),
    ).toEqual([]);

    await sendNote(page);
    await expectSignIn(page);
    await expectAccessible(page);
    await signInAgain(page, email);
  });

  test("a form sent after the session was revoked leads to sign-in, then back", async ({
    page,
  }) => {
    const email = await signedIn(page, "session-end");
    await page.goto("/notes");
    // The session ends on the API while the browser keeps its cookie: only the API can tell.
    const cookies = await page.context().cookies();
    await signOutElsewhere(page);
    await page.context().addCookies(cookies);

    await sendNote(page);
    await expectSignIn(page);
    await expectAccessible(page);
    await signInAgain(page, email);
  });

  test.describe("before the page's JavaScript runs", () => {
    // The browser sends the form itself, to the same Server Action.
    test.use({ javaScriptEnabled: false });

    test("a form sent after the session ended leads to sign-in", async ({ page }) => {
      await signedIn(page, "session-end");
      await page.goto("/notes");
      await signOutElsewhere(page);

      await sendNote(page);
      await expectSignIn(page);
    });
  });
});
