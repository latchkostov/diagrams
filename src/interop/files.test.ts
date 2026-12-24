import { describe, expect, it, vi } from "vitest";
import { dataUrlToBlob, type FileHandle } from "./files";
import { FileHandleError, writeHandle } from "./fileHandle";

describe("dataUrlToBlob", () => {
  it("decodes base64 and percent-encoded data: URLs without fetch (the CSP's connect-src allows no data:)", async () => {
    const png = dataUrlToBlob("data:image/png;base64,iVBORw0KGgo=");
    expect(png.type).toBe("image/png");
    expect([...new Uint8Array(await png.arrayBuffer())]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const svg = dataUrlToBlob("data:image/svg+xml;charset=utf-8,%3Csvg%3E%E2%9C%93%3C%2Fsvg%3E");
    expect(svg.type).toBe("image/svg+xml;charset=utf-8");
    expect(await svg.text()).toBe("<svg>✓</svg>");
    expect(() => dataUrlToBlob("https://example.com/x.png")).toThrow(/data: URL/);
  });
});

describe("writeHandle", () => {
  const makeHandle = (overrides: Partial<FileHandle> = {}): FileHandle => ({
    kind: "file",
    name: "orders.diagram.json",
    getFile: async () => new File([], "orders.diagram.json"),
    createWritable: vi.fn(async () => ({ write: vi.fn(), close: vi.fn() })),
    ...overrides,
  });

  it("writes directly when readwrite permission is already granted without re-prompting", async () => {
    const write = vi.fn();
    const close = vi.fn();
    const requestPermission = vi.fn(async () => "granted" as const);
    const queryPermission = vi.fn(async () => "granted" as const);
    const handle = makeHandle({
      queryPermission,
      requestPermission,
      createWritable: vi.fn(async () => ({ write, close })),
    });
    await writeHandle(handle, '{"ok":true}');
    expect(queryPermission).toHaveBeenCalledWith({ mode: "readwrite" });
    expect(requestPermission).not.toHaveBeenCalled();
    expect(write).toHaveBeenCalledWith('{"ok":true}');
    expect(close).toHaveBeenCalledOnce();
  });

  it("requests readwrite permission when queryPermission returns prompt", async () => {
    const write = vi.fn();
    const requestPermission = vi.fn(async () => "granted" as const);
    const handle = makeHandle({
      queryPermission: vi.fn(async () => "prompt" as const),
      requestPermission,
      createWritable: vi.fn(async () => ({ write, close: vi.fn() })),
    });
    await writeHandle(handle, "hello");
    expect(requestPermission).toHaveBeenCalledWith({ mode: "readwrite" });
    expect(write).toHaveBeenCalledWith("hello");
  });

  it("throws FileHandleError('denied') with permission wording when permission is denied", async () => {
    const handle = makeHandle({
      queryPermission: vi.fn(async () => "prompt" as const),
      requestPermission: vi.fn(async () => "denied" as const),
    });
    await expect(writeHandle(handle, "hello")).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof FileHandleError && err.reason === "denied" && /Permission to save/.test(err.message),
    );
  });

  it.each(["NotFoundError", "InvalidStateError", "TypeMismatchError"])(
    "throws FileHandleError('stale') with its own unavailable-file message on %s",
    async (domErrorName) => {
      const handle = makeHandle({
        queryPermission: vi.fn(async () => "granted" as const),
        createWritable: vi.fn(async () => {
          throw new DOMException("stale", domErrorName);
        }),
      });
      await expect(writeHandle(handle, "hello")).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof FileHandleError &&
          err.reason === "stale" &&
          !/Permission to save/i.test(err.message) &&
          /orders\.diagram\.json/.test(err.message),
      );
    },
  );

  it("throws FileHandleError('stale') when a restored handle has lost its methods", async () => {
    const broken = { kind: "file", name: "broken.json" } as unknown as FileHandle;
    await expect(writeHandle(broken, "hello")).rejects.toSatisfy(
      (err: unknown) => err instanceof FileHandleError && err.reason === "stale",
    );
  });

  it("propagates non-handle I/O errors during write unchanged", async () => {
    const abort = vi.fn(async () => {});
    const handle = makeHandle({
      createWritable: vi.fn(async () => ({
        write: vi.fn(async () => {
          throw new Error("disk full");
        }),
        close: vi.fn(),
        abort,
      })),
    });
    await expect(writeHandle(handle, "hello")).rejects.toSatisfy(
      (err: unknown) => err instanceof Error && !(err instanceof FileHandleError) && err.message === "disk full",
    );
    expect(abort).toHaveBeenCalledOnce();
  });
});
