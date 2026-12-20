import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { redactPersonalData } from "./redact.js";

describe("redactPersonalData", () => {
  it("removes any email address from any text around it", () => {
    fc.assert(
      fc.property(fc.emailAddress(), fc.string(), fc.string(), (email, before, after) => {
        expect(redactPersonalData(`${before} ${email} ${after}`)).not.toContain(email);
      }),
    );
  });

  it("removes bearer tokens and keeps the rest of the message", () => {
    expect(
      redactPersonalData(
        "User ana.garcia+test@example.com not found (Authorization: Bearer eyJhbGciOi.abc-123_x)",
      ),
    ).toBe("User [email] not found (Authorization: Bearer [token])");
  });

  it("leaves text without personal data as it was", () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[^@]*$/), (text) => {
        fc.pre(!/bearer/i.test(text));
        expect(redactPersonalData(text)).toBe(text);
      }),
    );
  });
});
