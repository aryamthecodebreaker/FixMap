import { describe, expect, it } from "vitest";
import { compareContractInventories, inventoryContracts } from "../src/contracts.js";

// Feature bench 3 (now development cases): container-storage-interface/spec csi.proto nests enums
// named `Type` in several messages, and the flat regex parser threw "conflicting entries for
// field:Type#1". Six protobuf misses were go_package changes and one a json_name change.
const inventory = (content: string, sha = "a") => inventoryContracts([{ path: "api.proto", content, fingerprint: `git:${sha.repeat(40)}` }]);
const keys = (content: string) => inventory(content).surfaces[0]!.entries.map((entry) => entry.key);
const compare = (before: string, after: string) => compareContractInventories(inventory(before, "a"), inventory(after, "b"));
const breaking = (before: string, after: string) => compare(before, after).changes.filter((change) => change.compatibility === "breaking").map((change) => change.reason);

const NESTED = `syntax = "proto3";
package csi.v1;
option go_package = "github.com/container-storage-interface/spec/lib/go/csi";
message VolumeCapability {
  message BlockVolume {}
  message AccessMode {
    enum Mode { UNKNOWN = 0; SINGLE_NODE_WRITER = 1; }
    Mode mode = 1;
  }
  oneof access_type {
    BlockVolume block = 1;
  }
  AccessMode access_mode = 3;
}
message Topology {
  enum Type { UNKNOWN = 0; ZONE = 1; }
  map<string, string> segments = 1;
  Type type = 2 [json_name = "kind"];
}
message Snapshot {
  enum Type { UNKNOWN = 0; FULL = 1; }
  Type type = 1;
}
enum Alias {
  option allow_alias = true;
  A = 0;
  B = 0;
}
service Controller {
  rpc CreateVolume (VolumeCapability) returns (Topology) {
    option deprecated = false;
  }
  rpc Watch (stream Topology) returns (stream Snapshot);
}
`;

describe("protobuf contracts with nested scopes", () => {
  it("reads nested messages, enums, oneofs and maps without conflicting keys", () => {
    const entries = keys(NESTED);
    expect(entries).toEqual(expect.arrayContaining([
      "type:VolumeCapability.AccessMode", "type:VolumeCapability.AccessMode.Mode", "field:VolumeCapability.AccessMode.Mode#1",
      "field:VolumeCapability#1", "field:VolumeCapability#3", "type:Topology.Type", "type:Snapshot.Type",
      "field:Topology.Type#1", "field:Snapshot.Type#1", "field:Topology#1", "field:Topology#2",
      "operation:Controller.CreateVolume", "operation:Controller.Watch", "option:go_package", "package"
    ]));
  });

  it("calls a go_package or package change breaking, including setting one that was empty", () => {
    expect(breaking(NESTED, NESTED.replace("lib/go/csi", "lib/go/csiv2"))).toHaveLength(1);
    expect(breaking(NESTED.replace(/option go_package[^\n]*\n/, ""), NESTED)).toHaveLength(1);
    expect(breaking(NESTED, NESTED.replace("package csi.v1;", "package csi.v2;"))).toHaveLength(1);
  });

  it("calls a json_name change breaking and leaves an unchanged file unchanged", () => {
    expect(breaking(NESTED, NESTED.replace('json_name = "kind"', 'json_name = "type"'))).toHaveLength(1);
    expect(compare(NESTED, NESTED).changes).toEqual([]);
  });

  it("calls changing a nested field's type breaking only in its own message", () => {
    const reasons = breaking(NESTED, NESTED.replace("  Type type = 1;\n}", "  Mode type = 1;\n}"));
    expect(reasons).toEqual(["field field:Snapshot#1 changed signature from Type type to Mode type."]);
  });
});
