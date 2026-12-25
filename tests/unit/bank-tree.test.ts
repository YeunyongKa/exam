import { describe, expect, it } from "vitest";
import { buildTree, splitPath, subtreeIds } from "@/lib/bank/tree";

const row = (id: string, name: string, parentId: string | null = null, mine = true) => ({ id, name, parentId, mine });

describe("bank folders", () => {
  it("orders a tree: parent first, sub-folders by Thai name, own top folders first", () => {
    const tree = buildTree([
      row("s", "แชร์", null, false),
      row("c2", "บทที่ 2", "m"),
      row("m", "MIS"),
      row("c1", "บทที่ 1", "m"),
      row("e", "ง่าย", "c1"),
      row("a", "Algebra"),
    ]);
    expect(tree.map((n) => `${"-".repeat(n.depth)}${n.leaf}`)).toEqual([
      "Algebra",
      "MIS",
      "-บทที่ 1",
      "--ง่าย",
      "-บทที่ 2",
      "แชร์",
    ]);
    expect(tree.find((n) => n.id === "e")?.path).toBe("MIS / บทที่ 1 / ง่าย");
  });

  it("shows a folder whose parent is not visible as a top folder", () => {
    const tree = buildTree([row("x", "บทที่ 3", "hidden", false)]);
    expect(tree[0]).toMatchObject({ depth: 0, path: "บทที่ 3" });
  });

  it("never loops on bad data", () => {
    const tree = buildTree([row("a", "A", "b"), row("b", "B", "a")]);
    expect(tree).toHaveLength(2);
  });

  it("lists a folder with everything below it", () => {
    const rows = [row("m", "MIS"), row("c1", "1", "m"), row("e", "e", "c1"), row("o", "other")];
    expect(subtreeIds(rows, "m").sort()).toEqual(["c1", "e", "m"]);
    expect(subtreeIds(rows, "o")).toEqual(["o"]);
  });

  it("splits a typed path", () => {
    expect(splitPath(" MIS101 / บทที่  1 //ง่าย ")).toEqual(["MIS101", "บทที่ 1", "ง่าย"]);
    expect(splitPath("///")).toEqual([]);
  });
});
