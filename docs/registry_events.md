# Registry Contract Events

This reference describes events currently emitted by `contracts/registry`.
Registry events use `env.events().publish(...)`: `topic[0]` is the event symbol,
remaining topic values (if any) are indexed fields, and `value` is the event data.
Event payloads do not contain a separate event ID.

## Identifier scope

Registry record identifiers and event identifiers refer to different things:

| Identifier | Identifies | Scope and uniqueness |
|---|---|---|
| TEE code hash (`BytesN<32>`) | One TEE hash record | Unique by value within a registry contract deployment; the same hash can be registered on another network or contract. |
| Legacy code hash (`Bytes`) | One legacy `register` entry | Scoped to the registry deployment; this legacy key is distinct from the typed `BytesN<32>` TEE hash record. |
| Provider key (`BytesN<32>`) | One provider record | Unique by value within a registry contract deployment; the same key can be registered on another network or contract. |
| `application_id` (`u64`) | One provider application | Assigned by the registry and scoped to that registry deployment. |
| `group_id` (`u64`) | One provider group | Assigned by the registry and scoped to that registry deployment. |
| RPC event `id` | One event occurrence in the event source's stream | Use with the network and registry contract ID. It is suitable for retry/replay deduplication from the same source; different RPC providers or reindexing may assign different IDs to the same on-chain event. |

Use the network and registry contract ID alongside a record key when storing
records. A record key is not an event ID: the same provider or TEE hash can
appear in many different event occurrences. A transaction hash identifies a
transaction, not one event within it. Do not construct event IDs from an event
symbol and record key.

For consumers of the shared event indexer, the raw RPC event `id` is exposed as
`IndexedEvent.id`. Persist `(network, contractId, id)` to recognize repeated
deliveries from the same source. If comparing events from different sources,
compare normalized event content as well; content equality is only a duplicate
heuristic, because two event occurrences can have the same record key and
payload. See [event deduplication](contracts/event-deduplication.md).

## Current event reference

The following are decoded topic and data shapes. `BytesN<32>` values are
32-byte identifiers; `u64` and `u32` values are integers.

| Topic symbol | Emitted by | Topics | `value` / data | Record identifier |
|---|---|---|---|---|
| `registered` | Legacy `register` entry point | `["registered"]` | TEE code hash (`Bytes`) | Legacy code hash |
| `tee_hash_added` | `add_tee_hash`; shared helper used by rotation | `["tee_hash_added"]` | TEE code hash (`BytesN<32>`) | Code hash |
| `tee_rot` | `rotate_tee_hash` | `["tee_rot"]` | `[old_hash, new_hash]` | Both code hashes |
| `deactiv` | `deactivate_provider` | `["deactiv"]` | `[provider, grace_end]` | Provider key |
| `removed` | `finalize_removal` | `["removed"]` | Provider key (`BytesN<32>`) | Provider key |
| `app_sub` | `submit_provider_application` | `["app_sub"]` | Application ID (`u64`) | `application_id` |
| `app_rev` | `review_application` | `["app_rev", application_id]` | Approval (`bool`) | `application_id` |
| `capacity_exceeded` | `increment_active_requests` | `["capacity_exceeded"]` | Provider key (`BytesN<32>`) | Provider key |
| `provider_blacklisted` | `blacklist_provider` | `["provider_blacklisted"]` | `[provider, reason_code]` | Provider key |
| `provider_whitelisted` | `whitelist_provider` | `["provider_whitelisted"]` | Provider key (`BytesN<32>`) | Provider key |
| `metadata` | Provider metadata update | `["metadata"]` | Provider key (`BytesN<32>`) | Provider key |
| `group_created` | Provider group creation | `["group_created"]` | Group ID (`u64`) | `group_id` |

`add_tee_hash` currently emits `tee_hash_added` both in its entry point and in
the shared storage helper. A successful call can therefore produce two event
occurrences with the same symbol and code hash. Their event IDs distinguish the
occurrences; do not deduplicate them using the code hash or payload alone.

There is no `provider_added`, `provider_removed`, `TeeHashRemoved`, or
`TeeHashAdded` contract-event type. Provider registration does not currently
emit an event. Provider removal is reported by the `removed` symbol when
`finalize_removal` completes, while TEE hash rotation is reported by `tee_rot`
and `tee_hash_added`.

## Example: record identifier versus event identifier

This schematic example shows one TEE record and two separate events referring
to it. The record key stays the same; each occurrence has its own RPC event
`id`.

```json
{
  "network": "testnet",
  "record": {
    "kind": "tee_hash",
    "id": "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  },
  "events": [
    {
      "id": "RPC_EVENT_ID_1",
      "contractId": "C_REGISTRY...",
      "topic": ["tee_hash_added"],
      "value": "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "txHash": "TX_HASH_1"
    },
    {
      "id": "RPC_EVENT_ID_2",
      "contractId": "C_REGISTRY...",
      "topic": ["tee_hash_added"],
      "value": "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "txHash": "TX_HASH_1"
    }
  ]
}
```

In this example, the record identifier is the 32-byte code hash. The two event
identifiers identify individual occurrences, even though the events refer to
the same record and share a transaction hash. The RPC `id` format is source
data; do not synthesize it from these example values.

## Example: interpreting event topics and payloads

Consumers should decode events from the published topic symbols and payload
shapes below, not from internal storage layout or helper call order. Each
example shows the decoded fields and what a consumer can rely on.

### TEE hash added

```json
{
  "topic": ["tee_hash_added"],
  "value": "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
}
```

- `topic[0]` = `tee_hash_added`: a TEE hash record was added.
- `value` = the 32-byte TEE code hash (`BytesN<32>`). Use it as the record
  identifier to look up or update the corresponding TEE hash record.

### TEE hash rotation

```json
{
  "topic": ["tee_rot"],
  "value": [
    "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  ]
}
```

- `topic[0]` = `tee_rot`: an existing TEE hash was rotated.
- `value[0]` = old code hash, `value[1]` = new code hash. Both are record
  identifiers; consumers typically mark the old record inactive and index the
  new one.

### Provider deactivation

```json
{
  "topic": ["deactiv"],
  "value": [
    "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    1700000000
  ]
}
```

- `topic[0]` = `deactiv`: a provider was deactivated.
- `value[0]` = provider key (`BytesN<32>`), the provider record identifier.
- `value[1]` = grace period end (integer ledger timestamp). Consumers should
  treat the provider as pending removal until that point.

### Provider removal finalized

```json
{
  "topic": ["removed"],
  "value": "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
}
```

- `topic[0]` = `removed`: removal of a provider completed.
- `value` = provider key (`BytesN<32>`). The provider record can be treated as
  removed.

### Application submitted and reviewed

```json
{
  "topic": ["app_sub"],
  "value": 42
}
```

```json
{
  "topic": ["app_rev", 42],
  "value": true
}
```

- `app_sub`: `value` is the assigned `application_id` (`u64`). Consumers use it
  to track the new application.
- `app_rev`: `topic[1]` is the `application_id` (`u64`) and `value` is the
  approval flag (`bool`). The application ID is indexed in the topic, not in
  the payload.

### Capacity and listing changes

```json
{
  "topic": ["capacity_exceeded"],
  "value": "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
}
```

```json
{
  "topic": ["provider_blacklisted"],
  "value": [
    "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
    7
  ]
}
```

```json
{
  "topic": ["provider_whitelisted"],
  "value": "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
}
```

- `capacity_exceeded`: `value` is the provider key whose active request limit
  was reached.
- `provider_blacklisted`: `value[0]` is the provider key, `value[1]` is the
  reason code (integer). Consumers should not assume a fixed reason-code
  enumeration beyond what the contract exposes.
- `provider_whitelisted`: `value` is the provider key that was restored.

### Provider metadata and groups

```json
{
  "topic": ["metadata"],
  "value": "0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
}
```

```json
{
  "topic": ["group_created"],
  "value": 9
}
```

- `metadata`: `value` is the provider key whose metadata changed. Consumers
  should re-read the provider record rather than expecting metadata contents in
  the event.
- `group_created`: `value` is the assigned `group_id` (`u64`).

### Legacy registration

```json
{
  "topic": ["registered"],
  "value": "0xdeadbeef"
}
```

- `registered`: `value` is the legacy code hash (`Bytes`). This is the legacy
  `register` entry point and is distinct from the typed `BytesN<32>` TEE hash
  record.

## Client guidance
=======

- Query Soroban RPC events using the registry contract ID and the desired topic
  symbols. Filter to successful contract calls before applying events as state
  changes; failed calls do not represent committed registry updates.
- Store event history keyed by `(network, contractId, event.id)` for replays
  from the same source. Use the record identifier to find or update the
  corresponding entity, not to deduplicate event history.
- Treat `txHash` as transaction-level grouping metadata. A transaction can
  contain multiple registry events.
- Keep a ledger cursor and tolerate overlapping pages. When reconciling sources,
  account for provider-specific event IDs and avoid collapsing distinct
  occurrences solely because their topic and payload match.

