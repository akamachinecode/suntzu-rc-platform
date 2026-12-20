import { expect, test } from "./fixtures";

// a11y: none — checks the test helpers themselves (e2e/fixtures.ts) on a blank page, not a screen of the project.
// An uncaught error in a page fails the test that opened it, and a test can allow the one it expects.

test("an uncaught page error fails the test", async ({ page }) => {
  test.fail(true, "e2e/fixtures.ts must fail this test: the page throws and nothing catches it");
  await page.setContent(`<script>throw new Error("broken on purpose")</script><h1>Looks fine</h1>`);
  await expect(page.getByRole("heading", { name: "Looks fine" })).toBeVisible();
});

test.describe("an error the test expects", () => {
  test.use({ allowedPageErrors: [/expected on purpose/] });

  test("is allowed", async ({ page }) => {
    await page.setContent(
      `<script>throw new Error("expected on purpose")</script><h1>Still works</h1>`,
    );
    await expect(page.getByRole("heading", { name: "Still works" })).toBeVisible();
  });
});
