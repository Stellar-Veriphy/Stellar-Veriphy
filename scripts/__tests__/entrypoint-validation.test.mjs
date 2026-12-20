import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const entrypoint = fileURLToPath(new URL("../../docker/entrypoint.sh", import.meta.url));
const dataDir = mkdtempSync(join(tmpdir(), "veriphy-entrypoint-"));
after(() => rmSync(dataDir, { recursive: true, force: true }));

const contractId = `C${"A".repeat(55)}`;
const valid = {
  NEXT_PUBLIC_NETWORK: "testnet",
  NEXT_PUBLIC_TESTNET_RPC_URL: "https://soroban-testnet.stellar.org",
  NEXT_PUBLIC_ORACLE_CONTRACT_ID: contractId,
};

function start(env) {
  return spawnSync("sh", [entrypoint, "true"], {
    encoding: "utf8",
    env: { PATH: `${process.env.PATH}`, VERIPHY_DATA_DIR: dataDir, ...env },
  });
}

/** Outside the image there is no build output, which is the check after all configuration checks. */
function assertConfigurationAccepted(result) {
  assert.match(result.stdout, /frontend build output .* is missing|pre-flight checks passed/);
}

describe("container entrypoint validation", () => {
  it("accepts valid configuration, including unset optional values", () => {
    assertConfigurationAccepted(start(valid));
    assertConfigurationAccepted(start({ NEXT_PUBLIC_NETWORK: "testnet" }));
  });

  for (const [name, env, expected] of [
    ["a missing network", { NEXT_PUBLIC_NETWORK: "" }, /NEXT_PUBLIC_NETWORK is not set/],
    ["an unsupported network", { NEXT_PUBLIC_NETWORK: "hunter2" }, /NEXT_PUBLIC_NETWORK is not supported/],
    ["a malformed RPC URL", { NEXT_PUBLIC_TESTNET_RPC_URL: "hunter2" }, /NEXT_PUBLIC_TESTNET_RPC_URL is not/],
    ["a malformed contract ID", { NEXT_PUBLIC_REGISTRY_CONTRACT_ID: "hunter2" }, /REGISTRY_CONTRACT_ID is not/],
    ["a non-numeric port", { PORT: "hunter2" }, /PORT is not a number/],
    ["a mock wallet on mainnet", { NEXT_PUBLIC_NETWORK: "mainnet", NEXT_PUBLIC_MOCK_WALLET: "true" }, /MOCK_WALLET/],
  ]) {
    it(`stops on ${name} without printing the value`, () => {
      const result = start({ ...valid, ...env });
      assert.equal(result.status, 1);
      assert.match(result.stdout, expected);
      assert.doesNotMatch(result.stdout, /hunter2/);
    });
  }

  it("logs only the scheme and host of an RPC URL", () => {
    const result = start({
      ...valid,
      NEXT_PUBLIC_TESTNET_RPC_URL: "https://user:hunter2@rpc.example.com/v1/hunter2?key=hunter2",
    });
    assert.match(result.stdout, /NEXT_PUBLIC_TESTNET_RPC_URL=https:\/\/rpc\.example\.com\n/);
    assert.doesNotMatch(result.stdout, /hunter2/);
  });
});
