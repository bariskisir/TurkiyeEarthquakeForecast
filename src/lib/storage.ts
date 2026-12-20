/**
 * @fileoverview Exception-safe browser localStorage helpers for preferences,
 * map view persistence, and anonymous telemetry identity.
 */

export function readStoredValue(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function writeStoredValue(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function readStoredJson<T>(
  key: string,
  valid: (value: unknown) => value is T,
): T | null {
  const stored = readStoredValue(key);
  if (!stored) return null;
  try {
    const value = JSON.parse(stored) as unknown;
    return valid(value) ? value : null;
  } catch {
    return null;
  }
}

export function writeStoredJson(key: string, value: unknown): boolean {
  return writeStoredValue(key, JSON.stringify(value));
}
