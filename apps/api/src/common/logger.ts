import { ConsoleLogger } from "@nestjs/common";
import { trace } from "@opentelemetry/api";
import { redactPersonalData } from "@workspace/shared";

/**
 * Production logger: one JSON line per message on stdout, with the trace and span of the request
 * that wrote it (`trace_id`, `span_id`), so CloudWatch can go from a log line to its trace and
 * count lines whose `level` is "error" (the error alarm, docs/OPERATIONS.md). Anything that looks like an
 * email address or a token is replaced first (`redactPersonalData`, docs/PRIVACY.md).
 */
export class JsonLogger extends ConsoleLogger {
  constructor() {
    super({ json: true });
  }

  protected override getJsonLogObject(
    message: unknown,
    options: Parameters<ConsoleLogger["getJsonLogObject"]>[1],
  ): ReturnType<ConsoleLogger["getJsonLogObject"]> {
    const line = JSON.parse(
      redactPersonalData(JSON.stringify(super.getJsonLogObject(message, options))),
    ) as ReturnType<ConsoleLogger["getJsonLogObject"]>;
    const span = trace.getActiveSpan()?.spanContext();
    return span ? { ...line, trace_id: span.traceId, span_id: span.spanId } : line;
  }
}
