import { registerOTel } from "@vercel/otel";

/** Traces for every request. Set OTEL_EXPORTER_OTLP_ENDPOINT to send them somewhere. */
export const register = () => registerOTel({ serviceName: "crossbleed" });
