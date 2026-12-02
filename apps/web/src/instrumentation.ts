// The OpenTelemetry SDK and the OTLP exporter are loaded only when an endpoint is configured, so
// a default run (and the deployed replay demo) pays nothing for them. `ai.call` spans come from the
// API-only calls in @churn/ai; without an SDK they are no-ops.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (!process.env.OTEL_EXPORTER_OTLP_ENDPOINT) return;
  if (process.env.PUBLIC_DEMO === "1") return; // the public demo makes no outbound calls
  const { NodeTracerProvider, BatchSpanProcessor } = await import("@opentelemetry/sdk-trace-node");
  const { OTLPTraceExporter } = await import("@opentelemetry/exporter-trace-otlp-http");
  // The exporter reads OTEL_EXPORTER_OTLP_ENDPOINT itself and appends /v1/traces.
  new NodeTracerProvider({
    spanProcessors: [new BatchSpanProcessor(new OTLPTraceExporter())],
  }).register();
}
