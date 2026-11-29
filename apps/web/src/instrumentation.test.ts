import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const loaded = vi.hoisted(() => ({ sdk: 0, exporter: 0, registered: 0 }));

vi.mock("@opentelemetry/sdk-trace-node", () => {
  loaded.sdk += 1;
  return {
    BatchSpanProcessor: class {},
    NodeTracerProvider: class {
      register() {
        loaded.registered += 1;
      }
    },
  };
});
vi.mock("@opentelemetry/exporter-trace-otlp-http", () => {
  loaded.exporter += 1;
  return { OTLPTraceExporter: class {} };
});

import { register } from "./instrumentation";

describe("instrumentation", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    loaded.sdk = loaded.exporter = loaded.registered = 0;
  });
  afterEach(() => vi.unstubAllEnvs());

  it("imports neither the SDK nor the exporter without an endpoint", async () => {
    vi.stubEnv("OTEL_EXPORTER_OTLP_ENDPOINT", "");
    await register();
    expect(loaded).toEqual({ sdk: 0, exporter: 0, registered: 0 });
  });

  it("imports both and registers a provider when an endpoint is set", async () => {
    vi.stubEnv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://localhost:4318");
    await register();
    expect(loaded.sdk).toBe(1);
    expect(loaded.exporter).toBe(1);
    expect(loaded.registered).toBe(1);
  });

  it("does nothing outside the node runtime", async () => {
    vi.stubEnv("NEXT_RUNTIME", "edge");
    vi.stubEnv("OTEL_EXPORTER_OTLP_ENDPOINT", "http://localhost:4318");
    await register();
    expect(loaded.registered).toBe(0);
  });
});
