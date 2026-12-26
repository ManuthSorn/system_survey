/**
 * Pure helpers for cascading tree selection (chapters → sub-chapters → questions).
 *
 * The selection is represented as a set/array of node ids (section ids and question
 * stableIds). Section ids are kept in the selection only when the whole section
 * subtree is selected; partially selected parents are derived dynamically so a
 * parent never accidentally participates in bulk delete/move when only some of
 * its children are selected.
 */

export interface TreeSelectionSection {
  id: string;
  parentId?: string | null;
  questions: Array<{ stableId: string }>;
}

interface SelectionIndex {
  byId: Map<string, TreeSelectionSection>;
  parentOf: Map<string, string | null>;
  childrenOf: Map<string, string[]>;
  questionsOf: Map<string, string[]>;
}

function buildIndex(sections: TreeSelectionSection[]): SelectionIndex {
  const byId = new Map<string, TreeSelectionSection>();
  for (const s of sections) byId.set(s.id, s);

  const parentOf = new Map<string, string | null>();
  for (const s of sections) {
    const rawParent = s.parentId && s.parentId !== s.id ? s.parentId : null;
    let parent = rawParent && byId.has(rawParent) ? rawParent : null;
    if (parent) {
      // Avoid cycles in malformed/imported definitions.
      const seen = new Set<string>([s.id]);
      let cur: string | null = parent;
      while (cur) {
        if (seen.has(cur)) {
          parent = null;
          break;
        }
        seen.add(cur);
        cur = parentOf.get(cur) ?? null;
      }
    }
    parentOf.set(s.id, parent);
  }

  const childrenOf = new Map<string, string[]>();
  const questionsOf = new Map<string, string[]>();
  for (const s of sections) {
    childrenOf.set(s.id, []);
    questionsOf.set(s.id, (s.questions || []).map((q) => q.stableId));
  }
  for (const s of sections) {
    const parent = parentOf.get(s.id) ?? null;
    if (parent) childrenOf.get(parent)!.push(s.id);
  }
  return { byId, parentOf, childrenOf, questionsOf };
}

/** Section ids below `sectionId` (does not include `sectionId` itself). */
export function getDescendantSectionIds(
  sections: TreeSelectionSection[],
  sectionId: string
): string[] {
  const index = buildIndex(sections);
  if (!index.byId.has(sectionId)) return [];
  const out: string[] = [];
  const seen = new Set<string>([sectionId]);
  const visit = (id: string) => {
    for (const child of index.childrenOf.get(id) || []) {
      if (seen.has(child)) continue;
      seen.add(child);
      out.push(child);
      visit(child);
    }
  };
  visit(sectionId);
  return out;
}

/** All child node ids below a section: descendant sections + questions at every level. */
export function getSectionDescendantNodeIds(
  sections: TreeSelectionSection[],
  sectionId: string,
  includeSelf = false
): string[] {
  const index = buildIndex(sections);
  if (!index.byId.has(sectionId)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (id: string) => {
    if (!seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  };
  if (includeSelf) add(sectionId);
  const visit = (id: string) => {
    for (const qid of index.questionsOf.get(id) || []) add(qid);
    for (const child of index.childrenOf.get(id) || []) {
      if (seen.has(child)) continue;
      add(child);
      visit(child);
    }
  };
  visit(sectionId);
  return out;
}

/** Full subtree ids, including the section itself. */
export function getSectionSubtreeIds(
  sections: TreeSelectionSection[],
  sectionId: string
): string[] {
  return getSectionDescendantNodeIds(sections, sectionId, true);
}

function isSectionFullySelectedWithIndex(
  index: SelectionIndex,
  sectionId: string,
  selected: Set<string>,
  visiting = new Set<string>()
): boolean {
  if (visiting.has(sectionId)) return false;
  visiting.add(sectionId);
  const qs = index.questionsOf.get(sectionId) || [];
  const children = index.childrenOf.get(sectionId) || [];
  if (qs.length === 0 && children.length === 0) {
    return selected.has(sectionId);
  }
  const questionsOk = qs.every((qid) => selected.has(qid));
  const childrenOk = children.every((cid) =>
    isSectionFullySelectedWithIndex(index, cid, selected, visiting)
  );
  return questionsOk && childrenOk;
}

export function isSectionFullySelected(
  sections: TreeSelectionSection[],
  selected: Set<string>,
  sectionId: string
): boolean {
  return isSectionFullySelectedWithIndex(buildIndex(sections), sectionId, selected);
}

export function isSectionPartiallySelected(
  sections: TreeSelectionSection[],
  selected: Set<string>,
  sectionId: string
): boolean {
  const index = buildIndex(sections);
  if (!index.byId.has(sectionId)) return false;
  if (isSectionFullySelectedWithIndex(index, sectionId, selected)) return false;
  const descendants = getSectionDescendantNodeIds(sections, sectionId);
  if (descendants.some((id) => selected.has(id))) return true;
  return selected.has(sectionId);
}

export type SectionSelectionState = 'checked' | 'partial' | 'unchecked';

export function getSectionSelectionState(
  sections: TreeSelectionSection[],
  selected: Set<string>,
  sectionId: string
): SectionSelectionState {
  if (isSectionFullySelected(sections, selected, sectionId)) return 'checked';
  if (isSectionPartiallySelected(sections, selected, sectionId)) return 'partial';
  return 'unchecked';
}

/**
 * Removes section ids that are no longer fully selected (e.g. after one child
 * question was unchecked). Leaf sections keep their id when selected.
 */
export function sanitizeTreeSelection(
  sections: TreeSelectionSection[],
  selected: Set<string>
): Set<string> {
  const index = buildIndex(sections);
  const next = new Set(selected);
  for (const sec of sections) {
    if (!next.has(sec.id)) continue;
    if (!isSectionFullySelectedWithIndex(index, sec.id, next)) {
      next.delete(sec.id);
    }
  }
  return next;
}

export function toggleSectionSelection(
  sections: TreeSelectionSection[],
  selectedIds: Iterable<string>,
  sectionId: string
): Set<string> {
  const selected = new Set(selectedIds);
  if (!sections.some((s) => s.id === sectionId)) return selected;
  const fullySelected = isSectionFullySelected(sections, selected, sectionId);
  const subtree = getSectionSubtreeIds(sections, sectionId);
  if (fullySelected) {
    for (const id of subtree) selected.delete(id);
  } else {
    for (const id of subtree) selected.add(id);
  }
  return sanitizeTreeSelection(sections, selected);
}

export function toggleQuestionSelection(
  sections: TreeSelectionSection[],
  selectedIds: Iterable<string>,
  stableId: string
): Set<string> {
  const selected = new Set(selectedIds);
  if (selected.has(stableId)) selected.delete(stableId);
  else selected.add(stableId);
  return sanitizeTreeSelection(sections, selected);
}

/** Select all descendants for any section ids in the input. */
export function expandTreeSelection(
  sections: TreeSelectionSection[],
  ids: Iterable<string>
): Set<string> {
  const selected = new Set(ids);
  for (const sec of sections) {
    if (selected.has(sec.id)) {
      for (const id of getSectionSubtreeIds(sections, sec.id)) selected.add(id);
    }
  }
  return sanitizeTreeSelection(sections, selected);
}

export function selectSectionSubtree(
  sections: TreeSelectionSection[],
  sectionId: string
): Set<string> {
  const selected = new Set<string>();
  for (const id of getSectionSubtreeIds(sections, sectionId)) selected.add(id);
  return sanitizeTreeSelection(sections, selected);
}

export interface SelectionSummary {
  selectedQuestionIds: string[];
  selectedSectionIds: string[];
  selectedRootSectionIds: string[];
  selectedSubSectionIds: string[];
}

/**
 * Deduplicated selection summary in survey order. A question or section can
 * never appear twice even if the selection was built by cascading a parent
 * and then explicitly toggling descendants.
 */
export function summarizeTreeSelection(
  sections: TreeSelectionSection[],
  selectedIds: Iterable<string>
): SelectionSummary {
  const selected = new Set(selectedIds);
  const sectionIdSet = new Set(sections.map((s) => s.id));
  const index = buildIndex(sections);

  const selectedQuestionIds: string[] = [];
  const seenQuestions = new Set<string>();
  for (const sec of sections) {
    for (const q of sec.questions || []) {
      if (selected.has(q.stableId) && !seenQuestions.has(q.stableId)) {
        seenQuestions.add(q.stableId);
        selectedQuestionIds.push(q.stableId);
      }
    }
  }

  const selectedSectionIds: string[] = [];
  const seenSections = new Set<string>();
  for (const sec of sections) {
    if (selected.has(sec.id) && sectionIdSet.has(sec.id) && !seenSections.has(sec.id)) {
      seenSections.add(sec.id);
      selectedSectionIds.push(sec.id);
    }
  }

  const selectedRootSectionIds = selectedSectionIds.filter((id) => !index.parentOf.get(id));
  const selectedSubSectionIds = selectedSectionIds.filter((id) => Boolean(index.parentOf.get(id)));

  return {
    selectedQuestionIds,
    selectedSectionIds,
    selectedRootSectionIds,
    selectedSubSectionIds,
  };
}
