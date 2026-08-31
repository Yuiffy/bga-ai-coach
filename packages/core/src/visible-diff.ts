import type {
  ChangedVisibleField,
  JsonScalar,
  VisiblePageSnapshot,
} from "@bga-ai-coach/protocol";

export function diffVisibleFields(
  before?: VisiblePageSnapshot,
  after?: VisiblePageSnapshot,
): ChangedVisibleField[] {
  const beforeFields = before?.fields ?? {};
  const afterFields = after?.fields ?? {};
  const keys = new Set([
    ...Object.keys(beforeFields),
    ...Object.keys(afterFields),
  ]);
  const changes: ChangedVisibleField[] = [];

  for (const key of [...keys].sort()) {
    const previous = beforeFields[key] as JsonScalar | undefined;
    const current = afterFields[key] as JsonScalar | undefined;
    if (Object.is(previous, current)) continue;
    changes.push({
      key,
      ...(previous !== undefined ? { before: previous } : {}),
      ...(current !== undefined ? { after: current } : {}),
    });
  }

  return changes;
}
