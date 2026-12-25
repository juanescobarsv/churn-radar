import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";
import { resetEnvCache } from "@/server/env";

const send = (host: string, extra: Record<string, string> = {}) =>
  proxy(
    new NextRequest("http://localhost:3000/api/x", {
      method: "POST",
      headers: { host, origin: `http://${host}`, ...extra },
    }),
  );

function mode(demo: "0" | "1", vercel: string) {
  vi.stubEnv("PUBLIC_DEMO", demo);
  vi.stubEnv("VERCEL", vercel);
  resetEnvCache();
}

afterEach(() => {
  vi.unstubAllEnvs();
  resetEnvCache();
});

describe("host check of a local instance", () => {
  it.each(["localhost:3000", "127.0.0.1:3000", "[::1]:3000", "LOCALHOST"])(
    "serves %s",
    async (host) => {
      mode("0", "");
      expect((await send(host)).headers.get("x-middleware-next")).toBe("1");
    },
  );

  it.each([
    "app.example:3000",
    "192.0.2.10:3000",
    "localhost.app.example",
    "127.0.0.1.app.example",
  ])("refuses %s", async (host) => {
    mode("0", "");
    const res = await send(host, { "x-forwarded-host": "localhost:3000" });
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: "forbidden_host" });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("does not apply on Vercel or in the public demo", async () => {
    mode("0", "1");
    expect((await send("app.example")).headers.get("x-middleware-next")).toBe("1");
    mode("1", "");
    expect(await (await send("app.example")).json()).toEqual({ error: "demo_read_only" });
  });
});
