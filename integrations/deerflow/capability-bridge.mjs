/**
 * Narrow, server-side capability boundary for a DeerFlow Gateway integration.
 *
 * This module is deliberately transport-agnostic. It does not open sockets,
 * read environment variables, access files, execute shell commands, or hold
 * credentials. The trusted host must authenticate the caller and supply the
 * principal context before calling handle().
 *
 * DeerFlow may read Roboscopia records and request the existing PAROL6
 * workflow. It cannot approve evidence, decide rights, mutate catalogs,
 * publish, deploy, or access Git operations through this bridge.
 */

import { createHash } from "node:crypto";

export const DEERFLOW_BRIDGE_PROTOCOL = "roboscopia.deerflow/v1";

const MAX_REQUEST_BYTES = 32 * 1024;
const MAX_RESPONSE_BYTES = 64 * 1024;
const ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const ENTITY_TYPES = new Set(["robot", "cnc"]);
const OPERATIONS = new Set([
  "catalog.read",
  "source.read",
  "evidence.read",
  "parol6.submit",
  "parol6.status",
]);

const POLICY = Object.freeze({
  catalogWrite: false,
  evidenceApproval: false,
  rightsDecision: false,
  publication: false,
  deployment: false,
  gitWrite: false,
  credentialAccess: false,
  arbitraryFilesystemAccess: false,
  arbitraryCommandExecution: false,
});

const isPlainObject = value =>
  value !== null &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  (Object.getPrototypeOf(value) === Object.prototype ||
    Object.getPrototypeOf(value) === null);

function byteLength(value) {
  return new TextEncoder().encode(value).byteLength;
}

function cloneBounded(value, limit) {
  try {
    const encoded = JSON.stringify(value);
    if (typeof encoded !== "string" || byteLength(encoded) > limit) return null;
    return JSON.parse(encoded);
  } catch {
    return null;
  }
}

function exactKeys(value, keys) {
  return isPlainObject(value) &&
    Object.keys(value).length === keys.length &&
    keys.every(key => Object.hasOwn(value, key));
}

function validId(value) {
  return typeof value === "string" && ID.test(value);
}

function failure(requestId, code) {
  return {
    protocol: DEERFLOW_BRIDGE_PROTOCOL,
    requestId: typeof requestId === "string" ? requestId : null,
    ok: false,
    code,
    policy: POLICY,
  };
}

function success(requestId, data) {
  return {
    protocol: DEERFLOW_BRIDGE_PROTOCOL,
    requestId,
    ok: true,
    data,
    policy: POLICY,
  };
}

function scopedIdempotencyKey(principal, requestId) {
  // The durable PAROL6 idempotency index has a global namespace.
  // Hash the trusted tenant/thread identity with the caller request ID so
  // identical request IDs from different users or threads cannot collide.
  const scope = JSON.stringify([principal.userId, principal.threadId, requestId]);
  return "df-" + createHash("sha256").update(scope, "utf8").digest("hex");
}

function validatePrincipal(principal) {
  return isPlainObject(principal) &&
    principal.authenticated === true &&
    validId(principal.userId) &&
    validId(principal.threadId);
}

function validateRequest(request) {
  if (!exactKeys(request, ["protocol", "requestId", "operation", "input"])) {
    return "INVALID_REQUEST_SHAPE";
  }
  if (request.protocol !== DEERFLOW_BRIDGE_PROTOCOL) return "UNSUPPORTED_PROTOCOL";
  if (!validId(request.requestId)) return "INVALID_REQUEST_ID";
  if (!OPERATIONS.has(request.operation)) return "OPERATION_NOT_ALLOWED";
  if (!isPlainObject(request.input)) return "INVALID_INPUT";
  return null;
}

function validateInput(operation, input) {
  switch (operation) {
    case "catalog.read":
    case "evidence.read":
      return exactKeys(input, ["entityType", "entityId"]) &&
        ENTITY_TYPES.has(input.entityType) && validId(input.entityId)
        ? null : "INVALID_ENTITY_QUERY";
    case "source.read":
      return exactKeys(input, ["sourceId"]) && validId(input.sourceId)
        ? null : "INVALID_SOURCE_QUERY";
    case "parol6.submit":
      return exactKeys(input, ["jobId", "sourceId"]) &&
        validId(input.jobId) && validId(input.sourceId)
        ? null : "INVALID_PAROL6_SUBMISSION";
    case "parol6.status":
      return exactKeys(input, ["jobId"]) && validId(input.jobId)
        ? null : "INVALID_PAROL6_STATUS_QUERY";
    default:
      return "OPERATION_NOT_ALLOWED";
  }
}

function unsafeWorkflowResult(value) {
  return !isPlainObject(value) ||
    value.ok !== true ||
    value.publicationPerformed === true ||
    value.catalogMutated === true ||
    value.automaticApproval === true ||
    value.rightsDecisionMade === true;
}

/**
 * @param {{
 *   catalog: { getRecord: Function },
 *   sources: { getSource: Function },
 *   evidence: { getForEntity: Function },
 *   parol6: { submit: Function, getStatus: Function }
 * }} services
 */
export function createDeerFlowCapabilityBridge({ catalog, sources, evidence, parol6 } = {}) {
  const dependencies = { catalog, sources, evidence, parol6 };
  for (const [name, service] of Object.entries(dependencies)) {
    if (!isPlainObject(service)) throw new TypeError("BRIDGE_SERVICE_REQUIRED:" + name);
  }
  const required = [
    ["catalog.getRecord", catalog.getRecord],
    ["sources.getSource", sources.getSource],
    ["evidence.getForEntity", evidence.getForEntity],
    ["parol6.submit", parol6.submit],
    ["parol6.getStatus", parol6.getStatus],
  ];
  for (const [name, fn] of required) {
    if (typeof fn !== "function") throw new TypeError("BRIDGE_HANDLER_REQUIRED:" + name);
  }

  return Object.freeze({
    async handle(request, { principal } = {}) {
      const requestCopy = cloneBounded(request, MAX_REQUEST_BYTES);
      if (!requestCopy) return failure(request?.requestId, "REQUEST_TOO_LARGE_OR_NOT_JSON");
      const shapeError = validateRequest(requestCopy);
      if (shapeError) return failure(requestCopy.requestId, shapeError);
      const inputError = validateInput(requestCopy.operation, requestCopy.input);
      if (inputError) return failure(requestCopy.requestId, inputError);
      if (!validatePrincipal(principal)) return failure(requestCopy.requestId, "AUTHENTICATED_PRINCIPAL_REQUIRED");

      const scopedPrincipal = Object.freeze({
        userId: principal.userId,
        threadId: principal.threadId,
      });
      const { operation, input } = requestCopy;
      let data;

      try {
        switch (operation) {
          case "catalog.read":
            data = await catalog.getRecord({
              entityType: input.entityType,
              entityId: input.entityId,
              principal: scopedPrincipal,
            });
            break;
          case "source.read":
            data = await sources.getSource({
              sourceId: input.sourceId,
              principal: scopedPrincipal,
            });
            break;
          case "evidence.read":
            data = await evidence.getForEntity({
              entityType: input.entityType,
              entityId: input.entityId,
              principal: scopedPrincipal,
            });
            break;
          case "parol6.submit":
            data = await parol6.submit({
              jobId: input.jobId,
              sourceId: input.sourceId,
              // The durable global idempotency index reserves this deterministic,
              // tenant-scoped key before any per-job record or queue delivery.
              idempotencyKey: scopedIdempotencyKey(principal, requestCopy.requestId),
              principal: scopedPrincipal,
            });
            if (unsafeWorkflowResult(data)) {
              return failure(requestCopy.requestId, "UNSAFE_WORKFLOW_RESULT");
            }
            break;
          case "parol6.status":
            data = await parol6.getStatus({
              jobId: input.jobId,
              principal: scopedPrincipal,
            });
            break;
          default:
            return failure(requestCopy.requestId, "OPERATION_NOT_ALLOWED");
        }
      } catch {
        return failure(requestCopy.requestId, "SERVICE_EXECUTION_FAILED");
      }

      const safeData = cloneBounded(data, MAX_RESPONSE_BYTES);
      if (safeData === null) return failure(requestCopy.requestId, "INVALID_OR_OVERSIZED_SERVICE_RESULT");
      return success(requestCopy.requestId, safeData);
    },
  });
}
