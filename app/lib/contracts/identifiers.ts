export type ProjectIdentifierPrefix =
  | "user"
  | "sess"
  | "susp"
  | "svc"
  | "jti"
  | "rt"
  | "prof"
  | "file"
  | "post"
  | "cmt"
  | "tag"
  | "conv"
  | "msg"
  | "stkr"
  | "freq"
  | "creq"
  | "btl"
  | "intn"
  | "tkt"
  | "tmsg"
  | "qst"
  | "qatt"
  | "rpt"
  | "crss"
  | "mem"
  | "txn"
  | "task"
  | "noti"
  | "aud"
  | "err";

const PROJECT_IDENTIFIER_PATTERN = /^[a-z]{2,8}_[0-9a-zA-Z]{16,32}$/;

export function isProjectIdentifier(
  value: unknown,
  prefix: ProjectIdentifierPrefix,
): value is string {
  return (
    typeof value === "string" &&
    !value.includes("\n") &&
    !value.includes("\r") &&
    PROJECT_IDENTIFIER_PATTERN.test(value) &&
    value.startsWith(`${prefix}_`)
  );
}
