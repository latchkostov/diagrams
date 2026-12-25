import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { dockerOnline } from "../../scripts/docker-online.mjs";

beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

it("tries a download again when the registry fails, and stops at the first success", () => {
  const statuses = [1, 0];
  const spawn = vi.fn(() => ({ status: statuses.shift()! }));
  const wait = vi.fn();
  dockerOnline(["build", "."], { spawn, wait });
  expect(spawn).toHaveBeenCalledTimes(2);
  expect(wait).toHaveBeenCalledTimes(1);
});

it("fails after three attempts", () => {
  const spawn = vi.fn(() => ({ status: 1 }));
  expect(() => dockerOnline(["build", "."], { spawn, wait: () => {} })).toThrow("docker build failed: 1");
  expect(spawn).toHaveBeenCalledTimes(3);
});

it("doesn't wait for a docker that isn't there", () => {
  const spawn = vi.fn(() => ({ status: null, error: new Error("spawn docker ENOENT") }));
  expect(() => dockerOnline(["build", "."], { spawn, wait: () => {} })).toThrow("ENOENT");
  expect(spawn).toHaveBeenCalledTimes(1);
});
