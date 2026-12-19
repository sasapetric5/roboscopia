# Continuous Improvement — Security Review

## Scope

This review covers `agents/continuous-improvement.mjs`, a deterministic analyzer that receives explicitly supplied aggregate metric snapshots and returns advisory trend/threshold signals.

## Threat boundaries

- Input is restricted to a snapshot identifier, explicit UTC timestamp, and bounded metric records containing only metric ID, numeric value, and optional previous numeric value.
- Unknown properties, unknown metric identifiers, duplicate metrics, non-finite values, negative values, invalid percentages, malformed thresholds, and unsafe threshold ordering are rejected.
- Raw documents, user records, secrets, command strings, and execution directives are not accepted by the schema.
- The module has no runtime imports, network primitives, dynamic code execution, process/environment access, filesystem access, or credential access.
- Recommendations are static text selected from a finite metric vocabulary. They are not executable commands or tasks.
- Returned policy explicitly denies network, writes, credentials, catalog mutation, factual approval, rights decisions, publication, merge, deployment, and production mutation.

## Security regression coverage

`tests/continuous-improvement-security.test.mjs` checks the source for prohibited capability primitives, verifies the returned policy, verifies recommendations remain advisory, and confirms unexpected input fields are rejected.

The repository-wide Node test suite executes this file through `node --test tests/*.test.mjs`.

## Residual limitations

This focused regression is not a third-party SAST, dependency scanner, secret scanner, or SARIF report. It is a narrow capability-boundary test for this dependency-free module. Existing repository CI remains required, and no scanner coverage is claimed beyond the checks actually executed.
