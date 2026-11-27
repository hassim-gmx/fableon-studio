import type { FastifyError, FastifyInstance } from "fastify";
import { ZodError } from "zod";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

const TITLES: Record<number, string> = {
  400: "Bad request",
  401: "Unauthorised",
  403: "Forbidden",
  404: "Not found",
  409: "Conflict",
  422: "Unprocessable",
  429: "Too many requests",
  500: "Something went wrong",
  503: "Unavailable",
};

/** Every error leaves as application/problem+json. Internal details stay in the logs. */
export function registerErrorHandler(app: FastifyInstance, report?: (err: unknown) => void): void {
  app.setErrorHandler((err: FastifyError | HttpError | ZodError, req, reply) => {
    let status = 500;
    let detail = "Something went wrong on our side. Try again in a moment.";
    let issues: unknown;
    if (err instanceof HttpError) {
      status = err.status;
      detail = err.message;
    } else if (err instanceof ZodError) {
      status = 400;
      detail = "Some fields are missing or invalid.";
      issues = err.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    } else {
      const code = err.statusCode;
      if (typeof code === "number" && code < 500) {
        status = code;
        detail = err.message;
      }
    }
    if (status >= 500) {
      req.log.error({ err }, "Request failed");
      report?.(err);
    }
    void reply
      .status(status)
      .type("application/problem+json")
      .send({
        type: "about:blank",
        title: TITLES[status] ?? "Error",
        status,
        detail,
        instance: req.url,
        traceId: req.id,
        ...(issues ? { issues } : {}),
      });
  });

  app.setNotFoundHandler((req, reply) => {
    void reply.status(404).type("application/problem+json").send({
      type: "about:blank",
      title: "Not found",
      status: 404,
      detail: "Nothing lives at this address.",
      instance: req.url,
      traceId: req.id,
    });
  });
}
