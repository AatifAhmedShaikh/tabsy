import { describe, expect, it } from "vitest";
import { classifyAuthError } from "./auth-form";

describe("classifyAuthError", () => {
  it("separates rate limits from credential failures", () => {
    expect(classifyAuthError({ status: 429, message: "slow down" })).toBe(
      "rate_limited",
    );
    expect(
      classifyAuthError({ code: "over_email_send_rate_limit", status: 429 }),
    ).toBe("rate_limited");
    expect(classifyAuthError({ message: "Email rate limit exceeded" })).toBe(
      "rate_limited",
    );
  });

  it("separates network failures from credential failures", () => {
    // auth-js wraps fetch failures with status 0.
    expect(
      classifyAuthError({ status: 0, message: "Failed to fetch" }),
    ).toBe("network");
    expect(classifyAuthError({ message: "Network request failed" })).toBe(
      "network",
    );
    expect(classifyAuthError({ message: "Load failed" })).toBe("network");
  });

  it("separates server failures from credential failures", () => {
    expect(classifyAuthError({ status: 500, message: "boom" })).toBe(
      "server",
    );
    expect(
      classifyAuthError({ status: 503, message: "Service temporarily unavailable" }),
    ).toBe("server");
  });

  it("recognises invalid credentials and unconfirmed email", () => {
    expect(
      classifyAuthError({
        status: 400,
        code: "invalid_credentials",
        message: "Invalid login credentials",
      }),
    ).toBe("invalid_credentials");
    expect(
      classifyAuthError({ status: 403, code: "email_not_confirmed" }),
    ).toBe("email_not_confirmed");
  });

  it("does not call a weak or reused password an expired link", () => {
    expect(
      classifyAuthError({ status: 422, code: "weak_password" }),
    ).toBe("weak_password");
    expect(
      classifyAuthError({
        status: 422,
        message: "Password should be at least 8 characters",
      }),
    ).toBe("weak_password");
    expect(classifyAuthError({ status: 422, code: "same_password" })).toBe(
      "same_password",
    );
  });

  it("recognises expired links and dead recovery sessions", () => {
    expect(classifyAuthError({ status: 403, code: "otp_expired" })).toBe(
      "expired_link",
    );
    expect(classifyAuthError({ message: "Auth session missing!" })).toBe(
      "expired_link",
    );
    expect(classifyAuthError({ code: "session_not_found" })).toBe(
      "expired_link",
    );
  });

  it("falls back to unknown", () => {
    expect(classifyAuthError(null)).toBe("unknown");
    expect(classifyAuthError(undefined)).toBe("unknown");
    expect(classifyAuthError({ status: 400, message: "nope" })).toBe(
      "unknown",
    );
  });
});
