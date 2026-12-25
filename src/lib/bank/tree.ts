/**
 * Question bank folders: categories form a tree through parent_id.
 * Pure helpers shared by the server and the pages.
 */

/** Shown between folder names in a full path, e.g. "MIS / บทที่ 2". */
export const PATH_SEPARATOR = " / ";
/** Same limit as the database trigger. */
export const MAX_FOLDER_DEPTH = 10;

export type TreeRow = { id: string; name: string; parentId: string | null; mine: boolean };

export type TreeNode<T extends TreeRow> = T & {
  /** The folder's own name. */
  leaf: string;
  /** Full path from the top folder the user can see. */
  path: string;
  /** 0 for a top folder. */
  depth: number;
};

const byName = (a: TreeRow, b: TreeRow) => a.name.localeCompare(b.name, "th");

/**
 * Orders categories as a tree (parent before its sub-folders, Thai-aware
 * names; the user's own top folders before shared ones). A folder whose
 * parent the user cannot see is shown as a top folder.
 */
export function buildTree<T extends TreeRow>(rows: T[]): TreeNode<T>[] {
  const ids = new Set(rows.map((r) => r.id));
  const children = new Map<string | null, T[]>();
  for (const r of rows) {
    const parent = r.parentId && ids.has(r.parentId) && r.parentId !== r.id ? r.parentId : null;
    const list = children.get(parent) ?? [];
    list.push(r);
    children.set(parent, list);
  }
  const out: TreeNode<T>[] = [];
  const seen = new Set<string>();
  const walk = (parent: string | null, depth: number, prefix: string) => {
    const list = [...(children.get(parent) ?? [])].sort(
      parent === null ? (a, b) => Number(b.mine) - Number(a.mine) || byName(a, b) : byName,
    );
    for (const r of list) {
      if (seen.has(r.id)) continue;
      seen.add(r.id);
      const path = prefix ? `${prefix}${PATH_SEPARATOR}${r.name}` : r.name;
      out.push({ ...r, leaf: r.name, path, depth });
      walk(r.id, depth + 1, path);
    }
  };
  walk(null, 0, "");
  // Rows caught in a loop (should not happen: the database refuses cycles).
  for (const r of rows) if (!seen.has(r.id)) out.push({ ...r, leaf: r.name, path: r.name, depth: 0 });
  return out;
}

/** The folder and every folder below it. */
export function subtreeIds(rows: { id: string; parentId: string | null }[], rootId: string): string[] {
  const kids = new Map<string, string[]>();
  for (const r of rows) {
    if (!r.parentId) continue;
    const list = kids.get(r.parentId) ?? [];
    list.push(r.id);
    kids.set(r.parentId, list);
  }
  const out: string[] = [];
  const stack = [rootId];
  const seen = new Set<string>();
  while (stack.length) {
    const id = stack.pop()!;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    stack.push(...(kids.get(id) ?? []));
  }
  return out;
}

/** Splits a typed path ("MIS/บทที่ 2" or "MIS / บทที่ 2") into clean folder names. */
export function splitPath(raw: string, maxLength = 300): string[] {
  return raw
    .split("/")
    .map((p) => p.trim().replace(/\s+/g, " ").slice(0, maxLength))
    .filter(Boolean)
    .slice(0, MAX_FOLDER_DEPTH);
}
