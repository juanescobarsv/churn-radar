import { request as httpRequest } from "node:http";
import { expect, test } from "@playwright/test";

/** A raw request, because fetch and Playwright do not let a caller choose the Host header. */
const statusFor = (origin: string, method: string, path: string, host: string) =>
  new Promise<number | undefined>((resolve, reject) => {
    const req = httpRequest(
      `${origin}${path}`,
      { method, headers: { host, origin: `http://${host}` } },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      },
    );
    req.on("error", reject);
    req.end();
  });

test("a local instance answers only to a loopback host name", async ({ baseURL }) => {
  const { origin, port } = new URL(baseURL ?? "");
  for (const host of [`localhost:${port}`, `127.0.0.1:${port}`])
    expect(await statusFor(origin, "GET", "/", host), host).toBe(200);
  const other = `app.example:${port}`;
  expect(await statusFor(origin, "GET", "/", other)).toBe(403);
  expect(await statusFor(origin, "POST", "/api/ask", other)).toBe(403);
});
