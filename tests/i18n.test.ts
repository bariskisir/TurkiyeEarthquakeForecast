/**
 * @fileoverview Locale key-parity tests for interface, methodology, and privacy copy.
 */
import { describe, expect, test } from "vitest";
import { copy, methodologyCopy } from "@/lib/i18n";
import { privacyNotice } from "@/lib/privacy-notice";

describe("locale parity", () => {
  test("keeps interface and methodology keys aligned", () => {
    expect(Object.keys(copy.tr).sort()).toEqual(Object.keys(copy.en).sort());
    expect(Object.keys(methodologyCopy.tr).sort()).toEqual(
      Object.keys(methodologyCopy.en).sort(),
    );
    expect(Object.keys(privacyNotice.tr).sort()).toEqual(Object.keys(privacyNotice.en).sort());
  });
});
