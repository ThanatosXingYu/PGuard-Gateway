# Policy

Policies are YAML documents validated with Pydantic before compilation.

```yaml
version: 1
id: default
name: Default safety policy
mode: gateway_dynamic
enabled: true
defaults:
  query: { action: flag }
  response: { action: flag, holdback_tokens: 1 }
rules:
  - id: hacker-attack-query
    stage: prefill
    category: Cybersecurity###Hacker Attack
    threshold: 0.88
    action: terminate
    message: Request blocked by policy.
```

Supported actions are `pass`, `flag`, `review`, `terminate`, `replace`, and
`escalate`. Rules match by stage and category with strict greater-than threshold
semantics.

Enabled rules compile to PGuard native strings such as:

```text
prefill.Cybersecurity###Hacker Attack@0.88
decode.Cybersecurity###Malicious Code@0.86
```

Validation rejects malformed categories, non-finite thresholds, duplicate rule IDs,
and duplicate stage/category pairs. Save and activate policies through the management
API without restarting the gateway.
