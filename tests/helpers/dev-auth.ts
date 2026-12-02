/**
 * Test helper: the dashboard passcode cookie that /dev and /api/dev now require.
 * Call stubDevPasscode() in beforeEach (vi.unstubAllEnvs() undoes it), then add
 * authHeaders() to each Request.
 */
import { vi } from "vitest";
import { DASHBOARD_COOKIE, deriveToken } from "@/lib/dashboard-auth";

export const TEST_PASSCODE = "test-passcode-value";

export function stubDevPasscode(): void {
  vi.stubEnv("DASHBOARD_PASSCODE", TEST_PASSCODE);
}

export function authCookie(passcode: string = TEST_PASSCODE): string {
  return `${DASHBOARD_COOKIE}=${deriveToken(passcode)}`;
}

export function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { cookie: authCookie(), ...extra };
}