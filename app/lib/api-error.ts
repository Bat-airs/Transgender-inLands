import { businessErrorCodeFromDetail } from "~/lib/contracts/api-errors";
import { apiErrorMessage } from "~/lib/api-error-messages";

export interface FieldValidationError {
  field: string;
  location: string;
  code: string;
  message: string;
}

export class ApiClientError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly detail: string,
    public readonly retryAfterMs: number | null = null,
    fieldErrors: FieldValidationError[] = [],
    public readonly type: string | null = null,
    public readonly param: string | null = null,
  ) {
    const fields = fieldErrors.map((error) => ({
      ...error,
      message: apiErrorMessage(error.code, error.message),
    }));
    super(fields[0]?.message ?? apiErrorMessage(code, detail, retryAfterMs));
    this.fieldErrors = fields;
  }

  readonly fieldErrors: FieldValidationError[];
}

export async function parseApiError(response: Response): Promise<ApiClientError> {
  const { status } = response;
  const parsed: unknown = await response.json().catch(() => null);
  const retryAfterHeader = response.headers.get("Retry-After");
  const retrySec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
  let retryAfterMs =
    Number.isFinite(retrySec) && retrySec >= 0 ? retrySec * 1000 : null;

  if (parsed && typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if (retryAfterMs === null && typeof obj.retry_after_ms === "number" && obj.retry_after_ms > 0) {
      retryAfterMs = obj.retry_after_ms;
    }
    const rawErrors = Array.isArray(obj.errors)
      ? obj.errors.filter(
          (e): e is FieldValidationError =>
            Boolean(e) &&
            typeof e === "object" &&
            typeof (e as Record<string, unknown>).field === "string" &&
            typeof (e as Record<string, unknown>).message === "string",
        )
      : [];
    if (obj.error && typeof obj.error === "object") {
      const e = obj.error as Record<string, unknown>;
      const code = typeof e.code === "string" ? e.code : "request_failed";
      const message = typeof e.message === "string" ? e.message : code;
      const errType = typeof e.type === "string" ? e.type : null;
      const errParam = typeof e.param === "string" ? e.param : null;
      return new ApiClientError(status, code, message, retryAfterMs, rawErrors, errType, errParam);
    }
    if (typeof obj.detail === "string") {
      const code =
        rawErrors.length > 0
          ? "validation_error"
          : (businessErrorCodeFromDetail(obj.detail) ?? "request_failed");
      return new ApiClientError(status, code, obj.detail, retryAfterMs, rawErrors);
    }
  }
  return new ApiClientError(status, "request_failed", "请求失败", retryAfterMs);
}
