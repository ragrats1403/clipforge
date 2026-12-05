import { randomUUID, timingSafeEqual } from "node:crypto";
import { Inject, Injectable, type NestMiddleware } from "@nestjs/common";
import type { Request, Response, NextFunction } from "express";
import pino from "pino";
import type { AppConfig } from "@clip/config";

type Labels = Record<string, string>;
const bounded = /^[A-Za-z0-9._:/-]{1,100}$/;
export function normalizeRouteLabel(value: unknown): string {
  const route =
    typeof value === "string" && bounded.test(value) ? value : "unmatched";
  return route
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/gi, ":id")
    .replace(/\/\d+(?=\/|$)/g, "/:id");
}
function labelText(labels: Labels): string {
  const entries = Object.entries(labels).sort(([a], [b]) => a.localeCompare(b));
  return entries.length
    ? `{${entries.map(([key, value]) => `${key}="${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`).join(",")}}`
    : "";
}
@Injectable()
export class MetricsRegistry {
  private readonly counters = new Map<string, number>();
  private readonly sums = new Map<string, { count: number; sum: number }>();
  increment(name: string, labels: Labels = {}, value = 1): void {
    const key = `${name}${labelText(labels)}`;
    this.counters.set(key, (this.counters.get(key) ?? 0) + value);
  }
  observe(name: string, labels: Labels, value: number): void {
    const key = `${name}${labelText(labels)}`,
      current = this.sums.get(key) ?? { count: 0, sum: 0 };
    current.count++;
    current.sum += value;
    this.sums.set(key, current);
  }
  render(gauges: Record<string, number> = {}): string {
    const lines = ["# Clip Platform operational metrics"];
    for (const [key, value] of [...this.counters].sort())
      lines.push(`${key} ${value}`);
    for (const [key, value] of [...this.sums].sort()) {
      const labelsAt = key.indexOf("{"),
        name = labelsAt < 0 ? key : key.slice(0, labelsAt),
        labels = labelsAt < 0 ? "" : key.slice(labelsAt);
      lines.push(`${name}_count${labels} ${value.count}`);
      lines.push(`${name}_sum${labels} ${value.sum}`);
    }
    for (const [key, value] of Object.entries(gauges).sort())
      lines.push(`${key} ${value}`);
    return `${lines.join("\n")}\n`;
  }
}
export function validRequestId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9._-]{8,100}$/.test(value);
}
export function authorizeMetrics(
  header: string | undefined,
  token: string | undefined
): boolean {
  if (!token) return true;
  const supplied = header?.startsWith("Bearer ") ? header.slice(7) : "";
  const left = Buffer.from(supplied),
    right = Buffer.from(token);
  return left.length === right.length && timingSafeEqual(left, right);
}
@Injectable()
export class RequestObservabilityMiddleware implements NestMiddleware {
  private readonly logger: pino.Logger;
  constructor(
    @Inject("CONFIG") private readonly config: AppConfig,
    @Inject(MetricsRegistry) private readonly metrics: MetricsRegistry
  ) {
    this.logger = pino({
      level: config.NODE_ENV === "test" ? "silent" : "info",
      redact: [
        "req.headers.authorization",
        "req.headers.cookie",
        "password",
        "token",
        "url"
      ]
    });
  }
  use(
    request: Request & { id?: string },
    response: Response,
    next: NextFunction
  ): void {
    const incoming = request.header("x-request-id");
    const requestId = validRequestId(incoming) ? incoming : randomUUID();
    request.id = requestId;
    response.setHeader("X-Request-Id", requestId);
    const started = process.hrtime.bigint();
    response.on("finish", () => {
      const durationSeconds = Number(process.hrtime.bigint() - started) / 1e9;
      const route = normalizeRouteLabel(
        (request.route as { path?: unknown } | undefined)?.path
      );
      const labels = {
        method: request.method,
        route,
        status_class: `${Math.floor(response.statusCode / 100)}xx`
      };
      this.metrics.increment("clip_http_requests_total", labels);
      this.metrics.observe(
        "clip_http_request_duration_seconds",
        { method: request.method, route },
        durationSeconds
      );
      this.logger.info({
        event: "http.request",
        requestId,
        method: request.method,
        route,
        statusCode: response.statusCode,
        durationMs: Math.round(durationSeconds * 1000)
      });
    });
    next();
  }
}
