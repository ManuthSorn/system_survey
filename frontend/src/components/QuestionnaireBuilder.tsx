'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type * as React from 'react';
import type { LucideIcon } from 'lucide-react';
import {
  AlertTriangle,
  AlignLeft,
  ArrowDown,
  ArrowUp,
  Award,
  Braces,
  Calendar,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  CircleDot,
  Clipboard,
  Code2,
  Copy,
  Eye,
  EyeOff,
  FileText,
  FolderKanban,
  Globe,
  Hash,
  Image as ImageIcon,
  ImagePlus,
  List,
  MapPin,
  Menu,
  Monitor,
  Plus,
  Redo2,
  Repeat,
  Rocket,
  Save,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  StickyNote,
  Table,
  Tablet,
  ToggleLeft,
  Trash2,
  Type,
  Undo2,
  Upload,
  X,
} from 'lucide-react';
import { LANGUAGES, useLanguage } from '@/lib/i18n';
import { apiFetch } from '@/lib/api';
import { getModelForPreview, type ResolvedTemplate } from '@/lib/templateModel';
import { compressOptionImage, uploadHeatmapImage, uploadOptionImage } from '@/lib/imageUtils';
import { cacheSingleMediaDataUrl, resolveApiMediaUrl } from '@/lib/offlineCache';
import { findQuestionUsages, moveQuestionsInDefinition } from '@/lib/questionOperations';
import {
  getSectionSelectionState,
  sanitizeTreeSelection,
  selectSectionSubtree,
  summarizeTreeSelection,
  toggleQuestionSelection,
  toggleSectionSelection,
  expandTreeSelection,
  getSectionSubtreeIds,
} from '@/lib/treeSelection';
import {
  describeSectionVisibility,
  detectOutOfOrderReferences,
  isReservedVariableName,
  planVariableRename,
  renameIdentifierInScript,
  simpleRulesToCode,
  type FlowOrderWarning,
} from '@/lib/surveyScript';
import {
  AnalysisTable,
  CodeValidationIssue,
  ConditionGroup,
  ConditionOperator,
  ConditionRuleItem,
  DistributionLink,
  FileAcceptCategory,
  HeatmapZone,
  LoopConfig,
  QuestionDef,
  QuestionnaireDefinition,
  QuestionOption,
  QuestionType,
  RenameChange,
  ScriptLibraryContext,
  SectionDef,
  SpecialAnswer,
  ValidationSeverity,
} from '@/lib/types';
import { CodeEditor } from './CodeEditor';
import { ShowHideRuleEditor } from './ShowHideRuleEditor';
import { SurveyRenderer } from './SurveyRenderer';
import { ValidationRulesEditor } from './ValidationRulesEditor';
import { RichTextEditButton } from './RichTextEditButton';

interface QuestionTypeMeta {
  type: QuestionType;
  label: string;
  description: string;
  icon: LucideIcon;
}

const QUESTION_TYPE_GROUPS: { label: string; items: QuestionTypeMeta[] }[] = [
  {
    label: 'Choice',
    items: [
      { type: 'SINGLE_CHOICE', label: 'Single Answer (SA)', description: 'Pick one option', icon: CircleDot },
      { type: 'MULTIPLE_CHOICE', label: 'Multiple Answer (MA)', description: 'Pick one or more options', icon: CheckSquare },
      { type: 'DROPDOWN', label: 'Dropdown', description: 'Pick from a select list', icon: List },
      { type: 'RATING', label: 'Rating / Scale', description: 'Numeric rating scale', icon: Award },
      { type: 'YES_NO', label: 'Yes / No', description: 'Binary answer with optional photos', icon: ToggleLeft },
    ],
  },
  {
    label: 'Text and number',
    items: [
      { type: 'SHORT_TEXT', label: 'Short text', description: 'Single-line answer', icon: Type },
      { type: 'LONG_TEXT', label: 'Long text', description: 'Multi-line answer', icon: AlignLeft },
      { type: 'NUMBER', label: 'Number', description: 'Numeric answer', icon: Hash },
    ],
  },
  {
    label: 'Date / Time',
    items: [
      { type: 'DATE', label: 'Date / Time', description: 'Date only, time only, or both', icon: Calendar },
    ],
  },
  {
    label: 'Media / Location',
    items: [
      { type: 'FILE_UPLOAD', label: 'Photo / Audio / File upload', description: 'Upload photos, audio, video or documents', icon: Upload },
      { type: 'GPS', label: 'GPS (map)', description: 'Capture or pin a map location', icon: MapPin },
      { type: 'PHOTO_HEATMAP', label: 'Photo heatmap', description: 'Tap points on a photo', icon: ImageIcon },
    ],
  },
  {
    label: 'Other',
    items: [
      { type: 'NOTE', label: 'Label / Instruction (no answer)', description: 'Read-only note block', icon: StickyNote },
      { type: 'GRID_SINGLE', label: 'Matrix / Grid (single)', description: 'One answer per row', icon: Table },
      { type: 'GRID_MULTI', label: 'Matrix / Grid (multiple)', description: 'Multiple answers per row', icon: Table },
    ],
  },
];

const QUESTION_TYPE_META: Record<QuestionType, QuestionTypeMeta> = QUESTION_TYPE_GROUPS.reduce(
  (acc, group) => {
    for (const item of group.items) acc[item.type] = item;
    return acc;
  },
  {} as Record<QuestionType, QuestionTypeMeta>
);

const QUESTION_TYPES: QuestionTypeMeta[] = QUESTION_TYPE_GROUPS.flatMap((g) => g.items);

const SYSTEM_TEXT_FIELDS: Array<{ key: 'back' | 'next' | 'submit' | 'submitting' | 'required'; label: string; fallback: string }> = [
  { key: 'back', label: 'Back button', fallback: 'Back' },
  { key: 'next', label: 'Next button', fallback: 'Next' },
  { key: 'submit', label: 'Submit button', fallback: 'Submit' },
  { key: 'submitting', label: 'Submitting label', fallback: 'Submitting...' },
  { key: 'required', label: 'Required answer message', fallback: 'This question is required.' },
];

const VALIDATION_SAMPLES: { label: string; code: string }[] = [
  {
    label: 'if Q3=1 {} else {}',
    code: `if Q3=1 {\n  if isEmpty(this) {\n    error("Please enter an answer when Q3 = 1");\n  }\n} else {}`,
  },
  {
    label: 'Numeric check',
    code: `if (this < 18 || this > 100) {\n  error("Value must be between 18 and 100");\n} else {\n  valid();\n}`,
  },
  {
    label: 'Cross-question check',
    code: `if (Q1 = 1 && this < 10) {\n  error("Must be at least 10 when Q1 is 1");\n} else {}`,
  },
];

const CONTROL_SAMPLES: { label: string; code: string }[] = [
  {
    label: 'Randomize answers (RandomAnswer)',
    code: `// Shuffle SA/MA options on THIS question; excluded codes [97, 99] keep their original positions\nRandomAnswer(this, [97, 99]);\nreturn true;`,
  },
  {
    label: 'Randomize grid columns (RandomGridChoice)',
    code: `// Shuffle grid columns on THIS question; excluded codes [2, 3, 6] keep their original positions\nRandomGridChoice(this, [2, 3, 6]);\nreturn true;`,
  },
  {
    label: 'Loop: filter by Q1',
    code: `// Loop over options and show only those selected in Q1\nloop(opt in options) {\n  if (Q1 contains opt.code) {\n    showOption(opt.code);\n  } else {\n    hideOption(opt.code);\n  }\n}`,
  },
  {
    label: 'For loop (1..5)',
    code: `// Hide option codes greater than numeric Q2\nfor (i = 1; i <= 5; i++) {\n  if (Q2 < i) {\n    hideOption(i);\n  } else {\n    showOption(i);\n  }\n}`,
  },
  {
    label: 'Show/Hide question',
    code: `if Q1=1 {\n  show();\n} else {\n  hide();\n}`,
  },
  {
    label: 'Hide options by code',
    code: `if Q1=2 {\n  hideOption(2, 3);\n} else {\n  showOption(2, 3);\n}`,
  },
];

function hasDisplayRandomizationCall(script?: string | null): boolean {
  return Boolean(script && /\b(?:randomanswer|randomgridchoice)\s*\(/i.test(script));
}

function RandomizationPlacementWarning({ script }: { script?: string | null }) {
  if (!hasDisplayRandomizationCall(script)) return null;
  return (
    <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
      <strong>RandomAnswer / RandomGridChoice has no effect in this script.</strong> These functions
      only change the display order before a question is shown. Move the call to the question&apos;s
      <em> Show / Hide &amp; Control Logic → Code Mode</em> editor, the chapter&apos;s
      <em> Editor Script: Start</em>, or the chapter&apos;s Show/Hide code.
    </div>
  );
}

function makeId(prefix: string): string {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`;
}

function hasOptions(type: QuestionType): boolean {
  return type === 'SINGLE_CHOICE' || type === 'MULTIPLE_CHOICE' || type === 'DROPDOWN';
}

function isGridType(type: QuestionType): boolean {
  return type === 'GRID_SINGLE' || type === 'GRID_MULTI';
}

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** Merge rich-text save output into a question's per-language translation map. */
function applyQuestionTranslationRich(
  existing: QuestionDef['translations'] | undefined,
  field: 'label' | 'helpText',
  plainMap: Record<string, string>,
  htmlMap: Record<string, string>
): QuestionDef['translations'] | undefined {
  const next: NonNullable<QuestionDef['translations']> = { ...(existing || {}) };
  const langs = new Set([
    ...Object.keys(next),
    ...Object.keys(plainMap || {}),
    ...Object.keys(htmlMap || {}),
  ]);
  for (const lang of langs) {
    const cur = { ...(next[lang] || {}) } as NonNullable<QuestionDef['translations']>[string];
    const plain = plainMap?.[lang] || '';
    const html = htmlMap?.[lang] || '';
    if (plain) cur[field] = plain;
    else delete cur[field];
    const htmlKey = field === 'label' ? 'labelHtml' : 'helpTextHtml';
    if (html) cur[htmlKey] = html;
    else delete cur[htmlKey];
    const hasAny =
      Boolean(cur.label) ||
      Boolean(cur.labelHtml) ||
      Boolean(cur.helpText) ||
      Boolean(cur.helpTextHtml) ||
      Boolean(cur.placeholder);
    if (hasAny) next[lang] = cur;
    else delete next[lang];
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

function applySectionTranslationRich(
  existing: SectionDef['translations'] | undefined,
  field: 'title' | 'description',
  plainMap: Record<string, string>,
  htmlMap: Record<string, string>
): SectionDef['translations'] | undefined {
  const next: NonNullable<SectionDef['translations']> = { ...(existing || {}) };
  const langs = new Set([
    ...Object.keys(next),
    ...Object.keys(plainMap || {}),
    ...Object.keys(htmlMap || {}),
  ]);
  for (const lang of langs) {
    const cur = { ...(next[lang] || {}) } as NonNullable<SectionDef['translations']>[string];
    const plain = plainMap?.[lang] || '';
    const html = htmlMap?.[lang] || '';
    if (plain) cur[field] = plain;
    else delete cur[field];
    const htmlKey = field === 'title' ? 'titleHtml' : 'descriptionHtml';
    if (html) cur[htmlKey] = html;
    else delete cur[htmlKey];
    if (cur.title || cur.titleHtml || cur.description || cur.descriptionHtml) next[lang] = cur;
    else delete next[lang];
  }
  return Object.keys(next).length > 0 ? next : undefined;
}

interface ChapterNode {
  section: SectionDef;
  index: number;
  children: Array<{ section: SectionDef; index: number }>;
}

function flattenChapterTree(tree: ChapterNode[]): SectionDef[] {
  return tree.flatMap((node) => [node.section, ...node.children.map((child) => child.section)]);
}

interface QuestionnaireBuilderProps {
  questionnaireId?: string;
  projectName?: string;
  title: string;
  description: string;
  thankYouMessage: string;
  redirectUrl: string | null;
  definition: QuestionnaireDefinition;
  scriptLibrary?: ScriptLibraryContext;
  template?: ResolvedTemplate | null;
  canEdit: boolean;
  isDirty: boolean;
  saving: boolean;
  onChangeDefinition: (next: QuestionnaireDefinition) => void;
  onSaveDraft: () => void;
  onOpenPublish: () => void;
  onValidateDefinition?: () => Promise<void>;
  validationIssues?: CodeValidationIssue[];
  onRenameVariable?: (
    stableId: string,
    newCode: string,
    updatedDefinition: QuestionnaireDefinition
  ) => Promise<void>;
}

type QuestionTab = 'general' | 'logic';
type SectionTab = 'general' | 'logic';
type PreviewDevice = 'phone' | 'tablet' | 'web';
type DragPayload =
  | { kind: 'question'; stableId: string; sectionId: string; stableIds?: string[] }
  | { kind: 'section'; sectionId: string };

const DRAG_MIME = 'application/x-survey-node';

export function QuestionnaireBuilder({
  questionnaireId,
  projectName,
  title,
  description,
  thankYouMessage,
  redirectUrl,
  definition,
  scriptLibrary,
  template,
  canEdit,
  isDirty,
  saving,
  onChangeDefinition,
  onSaveDraft,
  onOpenPublish,
  onValidateDefinition,
  validationIssues = [],
  onRenameVariable,
}: QuestionnaireBuilderProps) {
  const { t } = useLanguage();

  const [previewMode, setPreviewMode] = useState(false);
  const [previewDevice, setPreviewDevice] = useState<PreviewDevice>('phone');
  const [selectedSectionId, setSelectedSectionId] = useState<string | null>(null);
  const [selectedQuestionId, setSelectedQuestionId] = useState<string | null>(null);
  const [questionTab, setQuestionTab] = useState<QuestionTab>('general');
  const [sectionTab, setSectionTab] = useState<SectionTab>('general');
  const [collapsedSections, setCollapsedSections] = useState<Set<string>>(new Set());
  const [searchQuery, setSearchQuery] = useState('');
  const [multiSelected, setMultiSelected] = useState<string[]>([]);
  const [lastClickedId, setLastClickedId] = useState<string | null>(null);
  const [treeWidth, setTreeWidth] = useState(300);
  const [treeDrawerOpen, setTreeDrawerOpen] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [addMenuSearch, setAddMenuSearch] = useState('');
  const [addMenuPos, setAddMenuPos] = useState({ x: 0, y: 0 });
  const [addMenuTarget, setAddMenuTarget] = useState<{
    sectionId: string;
    afterStableId: string | null;
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    kind: 'section' | 'question' | 'empty';
    id?: string;
    sectionId?: string;
  } | null>(null);
  const [clipboard, setClipboard] = useState<
    { type: 'questions'; questions: QuestionDef[] } | { type: 'section'; section: SectionDef } | null
  >(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [undoStack, setUndoStack] = useState<QuestionnaireDefinition[]>([]);
  const [redoStack, setRedoStack] = useState<QuestionnaireDefinition[]>([]);
  const [editLang, setEditLang] = useState<string>('default');
  const [validatingCode, setValidatingCode] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameModal, setRenameModal] = useState<{
    stableId: string;
    oldCode: string;
    newCode: string;
    changes: RenameChange[];
    updatedDefinition: QuestionnaireDefinition;
  } | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState<{
    kind: 'question' | 'section';
    id: string;
    position?: 'before' | 'after';
  } | null>(null);
  const [moveToModal, setMoveToModal] = useState<{ questionIds: string[] } | null>(null);
  const [pendingMove, setPendingMove] = useState<{
    nextDefinition: QuestionnaireDefinition;
    historyKey: string;
    warnings: FlowOrderWarning[];
    description: string;
  } | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<{
    questionIds: string[];
    sectionIds: string[];
    usages: string[];
    loadingUsages: boolean;
  } | null>(null);

  const definitionRef = useRef(definition);
  const lastHistoryRef = useRef<{ time: number; key: string } | null>(null);
  const addButtonRef = useRef<HTMLButtonElement | null>(null);

  const sections = definition.sections;
  const supportedLanguages = definition.supportedLanguages?.length
    ? definition.supportedLanguages
    : ['en', 'km', 'zh', 'ko'];
  const defaultLanguage = definition.defaultLanguage || 'en';
  const allQuestions = useMemo(() => sections.flatMap((s) => s.questions), [sections]);

  const selectedQuestion = useMemo(() => {
    if (!selectedQuestionId) return null;
    for (const sec of sections) {
      const found = sec.questions.find((q) => q.stableId === selectedQuestionId);
      if (found) return found;
    }
    return null;
  }, [sections, selectedQuestionId]);

  const selectedQuestionSection = useMemo(() => {
    if (!selectedQuestion) return null;
    return sections.find((s) => s.questions.some((q) => q.stableId === selectedQuestion.stableId)) || null;
  }, [sections, selectedQuestion]);

  const currentSection =
    selectedQuestionSection || sections.find((s) => s.id === selectedSectionId) || sections[0];

  useEffect(() => {
    definitionRef.current = definition;
  }, [definition]);

  useEffect(() => {
    if (sections.length === 0) {
      if (selectedSectionId !== null) setSelectedSectionId(null);
      return;
    }
    if (!selectedSectionId || !sections.some((s) => s.id === selectedSectionId)) {
      setSelectedSectionId(selectedQuestionSection?.id || sections[0].id);
    }
  }, [sections, selectedSectionId, selectedQuestionSection]);

  useEffect(() => {
    if (selectedQuestionId && !selectedQuestion && sections.length > 0) {
      setSelectedQuestionId(null);
    }
  }, [selectedQuestionId, selectedQuestion, sections.length]);

  const flowWarnings = useMemo(() => detectOutOfOrderReferences(definition), [definition]);

  const chapterTree = useMemo<ChapterNode[]>(() => {
    const byId = new Map(sections.map((s) => [s.id, s]));
    const isRoot = (sec: SectionDef) => {
      if (!sec.parentId || sec.parentId === sec.id) return true;
      const parent = byId.get(sec.parentId);
      if (!parent) return true;
      if (parent.parentId && parent.parentId !== parent.id && byId.has(parent.parentId)) return true;
      return false;
    };
    const roots = sections.filter(isRoot);
    const rootIds = new Set(roots.map((s) => s.id));
    return roots.map((section) => ({
      section,
      index: sections.indexOf(section),
      children: sections
        .filter(
          (candidate) =>
            candidate.id !== section.id &&
            Boolean(candidate.parentId) &&
            candidate.parentId === section.id &&
            rootIds.has(candidate.parentId)
        )
        .map((child) => ({ section: child, index: sections.indexOf(child) })),
    }));
  }, [sections]);

  const pushHistory = (current: QuestionnaireDefinition, key: string) => {
    const now = Date.now();
    const last = lastHistoryRef.current;
    if (last && last.key === key && now - last.time < 600) {
      last.time = now;
      return;
    }
    lastHistoryRef.current = { time: now, key };
    setUndoStack((prev) => [...prev.slice(-79), current]);
    setRedoStack([]);
  };

  const commitDefinition = (next: QuestionnaireDefinition, historyKey = 'change') => {
    pushHistory(definitionRef.current, historyKey);
    definitionRef.current = next;
    onChangeDefinition(next);
  };

  const updateDefinition = (patch: Partial<QuestionnaireDefinition>) => {
    const next = { ...definitionRef.current, ...patch };
    commitDefinition(next, Object.keys(patch).sort().join(','));
  };

  const updateSections = (nextSections: SectionDef[]) => {
    updateDefinition({ sections: nextSections });
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    const current = definitionRef.current;
    setUndoStack((s) => s.slice(0, -1));
    setRedoStack((r) => [current, ...r].slice(0, 80));
    lastHistoryRef.current = null;
    definitionRef.current = prev;
    onChangeDefinition(prev);
  };

  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[0];
    const current = definitionRef.current;
    setRedoStack((r) => r.slice(1));
    setUndoStack((s) => [...s.slice(-79), current]);
    lastHistoryRef.current = null;
    definitionRef.current = next;
    onChangeDefinition(next);
  };

  const toggleSupportedLanguage = (code: string) => {
    const exists = supportedLanguages.includes(code);
    let next = exists ? supportedLanguages.filter((c) => c !== code) : [...supportedLanguages, code];
    if (next.length === 0) next = ['en'];
    updateDefinition({ supportedLanguages: next });
    if (exists && editLang === code) setEditLang('default');
  };

  const createBlankSection = (sectionTitle: string, parentId: string | null): SectionDef => ({
    id: makeId('sec'),
    title: sectionTitle,
    description: '',
    parentId,
    questions: [],
    startScript: null,
    endScript: null,
    validationScript: null,
    validationRules: [],
  });

  const selectSectionProgrammatic = (sectionId: string | null, cascade = false) => {
    setSelectedSectionId(sectionId);
    setSelectedQuestionId(null);
    if (sectionId) {
      if (cascade && sections.some((s) => s.id === sectionId)) {
        setMultiSelected(Array.from(selectSectionSubtree(sections, sectionId)));
      } else {
        setMultiSelected([sectionId]);
      }
      setLastClickedId(sectionId);
    }
  };

  const selectQuestionProgrammatic = (sectionId: string, stableId: string) => {
    setSelectedSectionId(sectionId);
    setSelectedQuestionId(stableId);
    setMultiSelected([stableId]);
    setLastClickedId(stableId);
  };

  const addSection = (afterSectionId?: string) => {
    if (!canEdit) return;
    const rootCount = sections.filter((s) => !s.parentId || s.parentId === s.id).length;
    const newSec = createBlankSection(`Chapter ${rootCount + 1}`, null);
    let nextTree: ChapterNode[];
    if (afterSectionId) {
      const nodeIdx = chapterTree.findIndex(
        (node) =>
          node.section.id === afterSectionId ||
          node.children.some((child) => child.section.id === afterSectionId)
      );
      nextTree = [...chapterTree];
      nextTree.splice(nodeIdx >= 0 ? nodeIdx + 1 : nextTree.length, 0, {
        section: newSec,
        index: sections.length,
        children: [],
      });
    } else {
      nextTree = [...chapterTree, { section: newSec, index: sections.length, children: [] }];
    }
    const next = flattenChapterTree(nextTree);
    updateSections(next);
    selectSectionProgrammatic(newSec.id);
    setSectionTab('general');
    setTreeDrawerOpen(false);
  };

  const addSubSection = (parentId: string) => {
    if (!canEdit) return;
    const parentNode = chapterTree.find((node) => node.section.id === parentId);
    if (!parentNode) return;
    const newSec = createBlankSection(`Sub-chapter ${parentNode.children.length + 1}`, parentId);
    const nextTree = chapterTree.map((node) =>
      node.section.id === parentId
        ? { ...node, children: [...node.children, { section: newSec, index: -1 }] }
        : node
    );
    const next = flattenChapterTree(nextTree);
    updateSections(next);
    selectSectionProgrammatic(newSec.id);
    setSectionTab('general');
    setCollapsedSections((prev) => {
      if (!prev.has(parentId)) return prev;
      const nextCollapsed = new Set(prev);
      nextCollapsed.delete(parentId);
      return nextCollapsed;
    });
  };

  const getSectionMoveState = (sectionId: string) => {
    for (let nodeIdx = 0; nodeIdx < chapterTree.length; nodeIdx++) {
      const node = chapterTree[nodeIdx];
      if (node.section.id === sectionId) {
        return {
          isRoot: true,
          canUp: nodeIdx > 0,
          canDown: nodeIdx < chapterTree.length - 1,
          childCount: node.children.length,
          rootIdx: nodeIdx,
          childIdx: -1,
        };
      }
      const childIdx = node.children.findIndex((c) => c.section.id === sectionId);
      if (childIdx >= 0) {
        return {
          isRoot: false,
          canUp: childIdx > 0,
          canDown: childIdx < node.children.length - 1,
          childCount: 0,
          rootIdx: nodeIdx,
          childIdx,
        };
      }
    }
    return { isRoot: true, canUp: false, canDown: false, childCount: 0, rootIdx: -1, childIdx: -1 };
  };

  const moveSection = (sectionId: string, direction: -1 | 1) => {
    if (!canEdit) return;
    const state = getSectionMoveState(sectionId);
    if (state.rootIdx < 0) return;
    const node = chapterTree[state.rootIdx];
    let nextTree: ChapterNode[];
    if (state.isRoot) {
      const targetIdx = state.rootIdx + direction;
      if (targetIdx < 0 || targetIdx >= chapterTree.length) return;
      nextTree = [...chapterTree];
      [nextTree[state.rootIdx], nextTree[targetIdx]] = [nextTree[targetIdx], nextTree[state.rootIdx]];
    } else {
      const targetIdx = state.childIdx + direction;
      if (targetIdx < 0 || targetIdx >= node.children.length) return;
      const nextChildren = [...node.children];
      [nextChildren[state.childIdx], nextChildren[targetIdx]] = [
        nextChildren[targetIdx],
        nextChildren[state.childIdx],
      ];
      nextTree = chapterTree.map((n, idx) => (state.rootIdx === idx ? { ...n, children: nextChildren } : n));
    }
    updateSections(flattenChapterTree(nextTree));
  };

  const moveSubSectionsToChapter = (sectionIds: string[], targetRootId: string) => {
    if (!canEdit || sectionIds.length === 0) return;
    const current = definitionRef.current;
    const rootIds = new Set(chapterTree.map((node) => node.section.id));
    if (!rootIds.has(targetRootId)) return;
    const selectedSubIds = new Set(
      sectionIds.filter(
        (id) => id !== targetRootId && !rootIds.has(id) && current.sections.some((s) => s.id === id)
      )
    );
    // If both a sub-chapter and one of its descendants are selected, move only
    // the top-most one so the same subtree is never processed twice.
    const parentById = new Map<string, string | null>();
    for (const sec of current.sections) {
      parentById.set(sec.id, sec.parentId && sec.parentId !== sec.id ? sec.parentId : null);
    }
    for (const id of Array.from(selectedSubIds)) {
      let cur = parentById.get(id) ?? null;
      let covered = false;
      while (cur) {
        if (selectedSubIds.has(cur)) {
          covered = true;
          break;
        }
        cur = parentById.get(cur) ?? null;
      }
      if (covered) selectedSubIds.delete(id);
    }
    const movingIds = selectedSubIds;
    if (movingIds.size === 0) return;
    const ordered = chapterTree.flatMap((node) =>
      node.children.filter((child) => movingIds.has(child.section.id)).map((child) => child.section)
    );
    if (ordered.length === 0) return;
    const nextTree = chapterTree.map((node) => {
      const remaining = node.children.filter((child) => !movingIds.has(child.section.id));
      if (node.section.id === targetRootId) {
        const added = ordered.map((sec) => ({
          section: { ...sec, parentId: targetRootId },
          index: -1,
        }));
        return { ...node, children: [...remaining, ...added] };
      }
      return { ...node, children: remaining };
    });
    updateSections(flattenChapterTree(nextTree));
  };

  const removeSection = (sectionId: string) => {
    if (!canEdit) return;
    const node = chapterTree.find(
      (n) =>
        n.section.id === sectionId || n.children.some((child) => child.section.id === sectionId)
    );
    if (!node) return;
    const isRoot = node.section.id === sectionId;
    const section = isRoot
      ? node.section
      : node.children.find((child) => child.section.id === sectionId)!.section;
    const removedCount = isRoot ? 1 + node.children.length : 1;
    if (sections.length - removedCount < 1) return;
    if (
      isRoot &&
      node.children.length > 0 &&
      !window.confirm(
        `Delete "${section.title}" and its ${node.children.length} sub-chapter${node.children.length === 1 ? '' : 's'}?`
      )
    ) {
      return;
    }
    const nextTree = chapterTree
      .filter((n) => n.section.id !== sectionId)
      .map((n) => ({
        ...n,
        children: n.children.filter((child) => child.section.id !== sectionId),
      }));
    const next = flattenChapterTree(nextTree);
    if (next.length === 0) return;
    updateSections(next);

    let nextSelected: string | undefined;
    const oldPos = chapterTree.findIndex((n) =>
      isRoot ? n.section.id === sectionId : n.children.some((c) => c.section.id === sectionId)
    );
    if (!isRoot) {
      nextSelected = chapterTree[oldPos]?.section.id;
    } else {
      nextSelected =
        chapterTree[oldPos - 1]?.section.id || chapterTree[oldPos + 1]?.section.id || next[0].id;
    }
    selectSectionProgrammatic(nextSelected || next[0].id);
    setMultiSelected((prev) => prev.filter((id) => id !== sectionId));
  };

  const updateSectionById = (sectionId: string, patch: Partial<SectionDef>) => {
    const current = definitionRef.current;
    const nextSections = current.sections.map((s) => (s.id === sectionId ? { ...s, ...patch } : s));
    commitDefinition(
      { ...current, sections: nextSections },
      `section-${sectionId}-${Object.keys(patch).sort().join(',')}`
    );
  };

  const updateCurrentSection = (patch: Partial<SectionDef>) => {
    if (!currentSection) return;
    updateSectionById(currentSection.id, patch);
  };

  const nextQuestionCode = (extraCodes?: Set<string>): string => {
    const used = new Set<string>();
    for (const q of allQuestions) used.add(q.code.toLowerCase());
    if (extraCodes) for (const c of Array.from(extraCodes)) used.add(c.toLowerCase());
    let max = 0;
    for (const q of allQuestions) {
      const m = /^Q(\d+)$/i.exec(q.code);
      if (m) max = Math.max(max, Number(m[1]));
    }
    let n = Math.max(max + 1, allQuestions.length + 1);
    while (used.has(`q${n}`)) n += 1;
    const code = `Q${n}`;
    extraCodes?.add(code);
    return code;
  };

  const buildNewQuestion = (type: QuestionType, code: string): QuestionDef => {
    const meta = QUESTION_TYPE_META[type];
    return {
      stableId: makeId('q'),
      code,
      type,
      label: type === 'NOTE' ? 'Instruction block: Please read carefully before continuing.' : `Untitled ${meta?.label || 'Question'}`,
      helpText: '',
      placeholder: '',
      required: type !== 'NOTE',
      allowOther: false,
      randomizeOptions: false,
      options: hasOptions(type)
        ? [
            { id: makeId('opt'), label: 'Option 1', code: 1, allowSpecify: false, isExclusive: false },
            { id: makeId('opt'), label: 'Option 2', code: 2, allowSpecify: false, isExclusive: false },
          ]
        : [],
      gridRows: isGridType(type)
        ? [
            { id: makeId('row'), label: 'Item 1', code: 1 },
            { id: makeId('row'), label: 'Item 2', code: 2 },
          ]
        : [],
      gridColumns: isGridType(type)
        ? [
            { id: makeId('col'), label: 'Poor', code: 1, allowSpecify: false, isExclusive: false },
            { id: makeId('col'), label: 'Fair', code: 2, allowSpecify: false, isExclusive: false },
            { id: makeId('col'), label: 'Good', code: 3, allowSpecify: false, isExclusive: false },
          ]
        : [],
      validation:
        type === 'RATING'
          ? { min: 1, max: 5 }
          : type === 'FILE_UPLOAD'
            ? { acceptTypes: ['image', 'video'], maxFileSizeMb: 25, maxFiles: 3 }
            : {},
      condition: null,
      conditionMode: 'simple',
      controlScript: null,
    };
  };

  const cloneQuestionWithNewIds = (q: QuestionDef, code: string): QuestionDef => {
    const clone = deepClone(q);
    clone.stableId = makeId('q');
    clone.code = code;
    if (clone.options) clone.options = clone.options.map((o) => ({ ...o, id: makeId('opt') }));
    if (clone.gridRows) clone.gridRows = clone.gridRows.map((o) => ({ ...o, id: makeId('row') }));
    if (clone.gridColumns) clone.gridColumns = clone.gridColumns.map((o) => ({ ...o, id: makeId('col') }));
    if (clone.specialAnswers) clone.specialAnswers = clone.specialAnswers.map((s) => ({ ...s, id: makeId('sp') }));
    if (clone.heatmapZones) clone.heatmapZones = clone.heatmapZones.map((z) => ({ ...z, id: makeId('zone') }));
    return clone;
  };

  const openAddQuestionMenu = (opts?: {
    sectionId?: string;
    afterStableId?: string | null;
    x?: number;
    y?: number;
  }) => {
    if (!canEdit) return;
    const secId = opts?.sectionId || selectedQuestionSection?.id || currentSection?.id;
    if (!secId) return;
    setAddMenuTarget({
      sectionId: secId,
      afterStableId:
        opts && 'afterStableId' in opts
          ? opts.afterStableId ?? null
          : selectedQuestion && selectedQuestionSection?.id === secId
            ? selectedQuestion.stableId
            : null,
    });
    setAddMenuSearch('');
    if (opts?.x != null && opts?.y != null) {
      setAddMenuPos({
        x: Math.max(8, Math.min(opts.x, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 328)),
        y: Math.max(8, Math.min(opts.y, (typeof window !== 'undefined' ? window.innerHeight : 800) - 440)),
      });
    } else if (addButtonRef.current) {
      const rect = addButtonRef.current.getBoundingClientRect();
      setAddMenuPos({
        x: Math.max(8, Math.min(rect.left, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 328)),
        y: rect.bottom + 4,
      });
    } else {
      setAddMenuPos({ x: 24, y: 120 });
    }
    setAddMenuOpen(true);
  };

  const addQuestion = (type: QuestionType, target?: { sectionId: string; afterStableId: string | null }) => {
    if (!canEdit) return;
    const targetSectionId =
      target?.sectionId || addMenuTarget?.sectionId || selectedQuestionSection?.id || currentSection?.id;
    if (!targetSectionId) return;
    const current = definitionRef.current;
    const targetSection = current.sections.find((s) => s.id === targetSectionId);
    if (!targetSection) return;
    let insertIdx = targetSection.questions.length;
    const afterId =
      target?.afterStableId ??
      addMenuTarget?.afterStableId ??
      (selectedQuestion && selectedQuestionSection?.id === targetSectionId ? selectedQuestion.stableId : null);
    if (afterId) {
      const idx = targetSection.questions.findIndex((q) => q.stableId === afterId);
      if (idx >= 0) insertIdx = idx + 1;
    }
    const q = buildNewQuestion(type, nextQuestionCode());
    const nextSections = current.sections.map((s) => {
      if (s.id !== targetSectionId) return s;
      const qs = [...s.questions];
      qs.splice(insertIdx, 0, q);
      return { ...s, questions: qs };
    });
    commitDefinition({ ...current, sections: nextSections }, `add-q-${targetSectionId}`);
    setSelectedSectionId(targetSectionId);
    setSelectedQuestionId(q.stableId);
    setMultiSelected([q.stableId]);
    setLastClickedId(q.stableId);
    setQuestionTab('general');
    setAddMenuOpen(false);
    setAddMenuTarget(null);
    setTreeDrawerOpen(false);
  };

  const updateQuestionById = (stableId: string, patch: Partial<QuestionDef>) => {
    const current = definitionRef.current;
    const nextSections = current.sections.map((s) => ({
      ...s,
      questions: s.questions.map((q) => (q.stableId === stableId ? { ...q, ...patch } : q)),
    }));
    commitDefinition(
      { ...current, sections: nextSections },
      `q-${stableId}-${Object.keys(patch).sort().join(',')}`
    );
  };

  const changeQuestionType = (q: QuestionDef, nextType: QuestionType) => {
    if (q.type === nextType) return;
    const patch: Partial<QuestionDef> = { type: nextType };
    if (hasOptions(nextType) && (!q.options || q.options.length === 0)) {
      patch.options = buildNewQuestion(nextType, q.code).options;
    }
    if (isGridType(nextType)) {
      if (!q.gridRows || q.gridRows.length === 0) patch.gridRows = buildNewQuestion(nextType, q.code).gridRows;
      if (!q.gridColumns || q.gridColumns.length === 0) {
        patch.gridColumns = buildNewQuestion(nextType, q.code).gridColumns;
      }
    }
    if (nextType === 'RATING' && (!q.validation || (q.validation.min == null && q.validation.max == null))) {
      patch.validation = { ...(q.validation || {}), min: 1, max: 5 };
    }
    if (nextType === 'FILE_UPLOAD' && !q.validation?.acceptTypes) {
      patch.validation = { ...(q.validation || {}), acceptTypes: ['image', 'video'], maxFileSizeMb: 25, maxFiles: 3 };
    }
    if (nextType === 'NOTE') patch.required = false;
    updateQuestionById(q.stableId, patch);
  };

  const locateQuestion = (list: SectionDef[], stableId: string) => {
    for (let sectionIndex = 0; sectionIndex < list.length; sectionIndex++) {
      const section = list[sectionIndex];
      const questionIndex = section.questions.findIndex((q) => q.stableId === stableId);
      if (questionIndex >= 0) {
        return {
          sectionIndex,
          sectionId: section.id,
          questionIndex,
          question: section.questions[questionIndex],
        };
      }
    }
    return null;
  };

  const openDeleteConfirm = (questionIds: string[], sectionIds: string[]) => {
    const localUsages = findQuestionUsages(definitionRef.current, questionIds);
    setDeleteConfirm({
      questionIds,
      sectionIds,
      usages: localUsages,
      loadingUsages: Boolean(questionnaireId),
    });
    if (!questionnaireId) return;
    const idSet = new Set(questionIds);
    const requestedKey = questionIds.join(',');
    void Promise.all([
      apiFetch<{ items: AnalysisTable[] }>(
        `/questionnaires/${questionnaireId}/data/tables`
      ).catch(() => ({ items: [] as AnalysisTable[] })),
      apiFetch<{ items: DistributionLink[] }>(
        `/questionnaires/${questionnaireId}/links`
      ).catch(() => ({ items: [] as DistributionLink[] })),
    ]).then(([tables, links]) => {
      const remoteUsages: string[] = [];
      for (const table of tables.items) {
        const refs = [
          ...(table.rowQuestions || []),
          ...(table.colQuestions || []),
          ...(table.splitBy || []),
          ...(table.questionStableId ? [table.questionStableId] : []),
        ];
        if (refs.some((id) => idSet.has(id))) {
          remoteUsages.push(`Analysis table "${table.name}"`);
        }
      }
      for (const link of links.items) {
        if ((link.quotas || []).some((q) => idSet.has(q.questionStableId))) {
          remoteUsages.push(`Quota on link "${link.name}"`);
        }
        if (
          (link.quotaConfig?.dimensions || []).some((d) => idSet.has(d.questionStableId))
        ) {
          remoteUsages.push(`Quota setup on link "${link.name}"`);
        }
      }
      setDeleteConfirm((prev) => {
        if (!prev || prev.questionIds.join(',') !== requestedKey) return prev;
        return {
          ...prev,
          usages: Array.from(new Set([...prev.usages, ...remoteUsages])),
          loadingUsages: false,
        };
      });
    });
  };

  const performDelete = (questionIds: string[], sectionIds: string[]) => {
    if (!canEdit) return;
    const current = definitionRef.current;
    const qSet = new Set(questionIds);
    const sSet = new Set(sectionIds);
    const removedSectionIds = new Set<string>();
    for (const sId of sSet) {
      if (removedSectionIds.has(sId)) continue;
      if (!current.sections.some((s) => s.id === sId)) continue;
      const subtreeSectionIds = getSectionSubtreeIds(current.sections, sId).filter((id) =>
        current.sections.some((s) => s.id === id)
      );
      for (const id of subtreeSectionIds) removedSectionIds.add(id);
    }
    const remainingSections = current.sections.filter((s) => !removedSectionIds.has(s.id));
    if (removedSectionIds.size > 0 && remainingSections.length === 0) return;

    const questionsInRemovedSections = new Set(
      current.sections
        .filter((s) => removedSectionIds.has(s.id))
        .flatMap((s) => s.questions.map((q) => q.stableId))
    );
    // Questions in removed chapters are already deleted with the chapter, so do
    // not process them a second time in the per-question deletion pass.
    const qOutsideRemoved = new Set(
      Array.from(qSet).filter((id) => !questionsInRemovedSections.has(id))
    );
    const nextSections = remainingSections.map((s) => {
      const filtered = s.questions.filter((q) => !qOutsideRemoved.has(q.stableId));
      return filtered.length === s.questions.length ? s : { ...s, questions: filtered };
    });
    const removedAnyQuestion = current.sections.some((s) =>
      s.questions.some((q) => qOutsideRemoved.has(q.stableId))
    );
    if (removedSectionIds.size === 0 && !removedAnyQuestion) return;

    commitDefinition(
      { ...current, sections: nextSections },
      `delete-${Array.from(qSet).join(',')}-${Array.from(removedSectionIds).join(',')}`
    );
    const removedIds = new Set([
      ...removedSectionIds,
      ...qSet,
      ...questionsInRemovedSections,
    ]);
    setMultiSelected((prev) => prev.filter((id) => !removedIds.has(id)));
    if (
      selectedQuestionId &&
      (qSet.has(selectedQuestionId) || questionsInRemovedSections.has(selectedQuestionId))
    ) {
      setSelectedQuestionId(null);
    }
    if (selectedSectionId && removedSectionIds.has(selectedSectionId)) {
      setSelectedSectionId(nextSections[0]?.id || null);
    }
  };

  const deleteQuestions = (ids: string[]) => {
    if (!canEdit || ids.length === 0) return;
    openDeleteConfirm(ids, []);
  };

  const deleteSelectedNodes = () => {
    if (!canEdit) return;
    const current = definitionRef.current;
    const summary = summarizeTreeSelection(current.sections, multiSelected);
    const qToDelete = new Set(summary.selectedQuestionIds);
    const sToDelete = new Set(summary.selectedSectionIds);
    if (qToDelete.size === 0 && sToDelete.size === 0) {
      if (selectedQuestionId) qToDelete.add(selectedQuestionId);
      else if (currentSection) sToDelete.add(currentSection.id);
    }
    if (qToDelete.size === 0 && sToDelete.size === 0) return;

    const removedSectionIds = new Set<string>();
    const rootsWithChildren: Array<{ title: string; count: number }> = [];
    // Process root chapters first so child chapters covered by a root are skipped
    // (each section is added to removedSectionIds at most once).
    const orderedSectionIds = [
      ...summary.selectedRootSectionIds,
      ...summary.selectedSubSectionIds,
    ].filter((id) => sToDelete.has(id));
    if (orderedSectionIds.length === 0) {
      for (const id of Array.from(sToDelete)) orderedSectionIds.push(id);
    }
    for (const sId of Array.from(new Set(orderedSectionIds))) {
      if (removedSectionIds.has(sId)) continue;
      const sec = current.sections.find((s) => s.id === sId);
      if (!sec) continue;
      const subtreeSectionIds = getSectionSubtreeIds(current.sections, sId).filter((id) =>
        current.sections.some((s) => s.id === id)
      );
      for (const id of subtreeSectionIds) removedSectionIds.add(id);
      const childSections = subtreeSectionIds.filter((id) => id !== sId);
      if (childSections.length > 0) {
        rootsWithChildren.push({ title: sec.title, count: childSections.length });
      }
    }
    const remainingSections = current.sections.filter((s) => !removedSectionIds.has(s.id));
    if (removedSectionIds.size > 0 && remainingSections.length === 0) return;

    const questionsInRemovedSections = new Set(
      current.sections
        .filter((s) => removedSectionIds.has(s.id))
        .flatMap((s) => s.questions.map((q) => q.stableId))
    );
    const qToDeleteOutsideRemoved = Array.from(qToDelete).filter(
      (id) => !questionsInRemovedSections.has(id)
    );
    const allDeletedQuestionIds = Array.from(
      new Set([...questionsInRemovedSections, ...qToDeleteOutsideRemoved])
    );
    if (allDeletedQuestionIds.length > 0) {
      openDeleteConfirm(allDeletedQuestionIds, Array.from(removedSectionIds));
      return;
    }
    if (rootsWithChildren.length > 0) {
      const detail = rootsWithChildren
        .map((r) => `"${r.title}" (${r.count} sub-chapter${r.count === 1 ? '' : 's'})`)
        .join(', ');
      if (!window.confirm(`Delete ${detail} and their questions?`)) return;
    }
    performDelete([], Array.from(removedSectionIds));
  };

  const warningKey = (w: FlowOrderWarning) =>
    `${w.scope}|${w.sectionId}|${w.questionStableId || ''}|${w.referencedQuestionStableId}|${w.message}`;

  const commitMoveWithWarning = (
    next: QuestionnaireDefinition | null,
    historyKey: string,
    description: string
  ): boolean => {
    if (!next) return false;
    const existing = new Set(
      detectOutOfOrderReferences(definitionRef.current).map(warningKey)
    );
    const newWarnings = detectOutOfOrderReferences(next).filter(
      (w) => !existing.has(warningKey(w))
    );
    if (newWarnings.length > 0) {
      setPendingMove({ nextDefinition: next, historyKey, warnings: newWarnings, description });
      return false;
    }
    commitDefinition(next, historyKey);
    return true;
  };

  const moveQuestionBy = (stableId: string, direction: -1 | 1) => {
    if (!canEdit) return;
    const current = definitionRef.current;
    const loc = locateQuestion(current.sections, stableId);
    if (!loc) return;
    const section = current.sections[loc.sectionIndex];
    const targetIdx = loc.questionIndex + direction;
    if (targetIdx < 0 || targetIdx >= section.questions.length) return;
    const insertIndex = direction < 0 ? loc.questionIndex - 1 : loc.questionIndex + 2;
    const next = moveQuestionsInDefinition(current, [stableId], section.id, insertIndex);
    commitMoveWithWarning(
      next,
      `move-q-${stableId}`,
      `Move ${loc.question.code} ${direction < 0 ? 'up' : 'down'}`
    );
  };

  const moveQuestionsToPosition = (
    stableIds: string[],
    targetSectionId: string,
    insertIndex: number | undefined,
    description: string
  ) => {
    if (!canEdit || stableIds.length === 0) return;
    const current = definitionRef.current;
    const next = moveQuestionsInDefinition(current, stableIds, targetSectionId, insertIndex);
    if (!next) return;
    const committed = commitMoveWithWarning(
      next,
      `move-q-${stableIds.join(',')}-${targetSectionId}`,
      description
    );
    if (committed) setSelectedSectionId(targetSectionId);
  };

  const moveQuestionsToSection = (stableIds: string[], targetSectionId: string) => {
    moveQuestionsToPosition(
      stableIds,
      targetSectionId,
      undefined,
      `Move ${stableIds.length} question${stableIds.length === 1 ? '' : 's'} to chapter`
    );
  };

  const openMoveToModal = (ids: string[]) => {
    const valid = ids.filter((id) => allQuestions.some((q) => q.stableId === id));
    if (valid.length === 0) return;
    setMoveToModal({ questionIds: valid });
  };

  const parseDragPayload = (e: React.DragEvent): DragPayload | null => {
    try {
      const raw = e.dataTransfer.getData(DRAG_MIME);
      if (!raw) return null;
      return JSON.parse(raw) as DragPayload;
    } catch {
      return null;
    }
  };

  const reorderRootSections = (sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    const sourceIdx = chapterTree.findIndex((n) => n.section.id === sourceId);
    const targetIdx = chapterTree.findIndex((n) => n.section.id === targetId);
    if (sourceIdx < 0 || targetIdx < 0) return;
    const nextTree = [...chapterTree];
    const [moved] = nextTree.splice(sourceIdx, 1);
    const insertAt = sourceIdx < targetIdx ? targetIdx : targetIdx;
    nextTree.splice(insertAt, 0, moved);
    updateSections(flattenChapterTree(nextTree));
  };

  const handleDropOnQuestion = (
    e: React.DragEvent,
    targetSectionId: string,
    targetStableId: string,
    position: 'before' | 'after'
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(null);
    const payload = parseDragPayload(e);
    if (!payload) return;
    if (payload.kind === 'section') {
      const targetIsRoot = chapterTree.some((n) => n.section.id === targetSectionId);
      const targetRootId = targetIsRoot
        ? targetSectionId
        : chapterTree.find((n) => n.children.some((c) => c.section.id === targetSectionId))?.section.id;
      if (targetRootId) reorderRootSections(payload.sectionId, targetRootId);
      return;
    }
    const current = definitionRef.current;
    const targetSection = current.sections.find((s) => s.id === targetSectionId);
    if (!targetSection) return;
    const targetIdx = targetSection.questions.findIndex((q) => q.stableId === targetStableId);
    if (targetIdx < 0) return;
    const ids =
      payload.stableIds && payload.stableIds.length > 0
        ? payload.stableIds
        : [payload.stableId];
    if (ids.includes(targetStableId)) return;
    const insertIndex = position === 'after' ? targetIdx + 1 : targetIdx;
    moveQuestionsToPosition(
      ids,
      targetSectionId,
      insertIndex,
      `Move ${ids.length} question${ids.length === 1 ? '' : 's'}`
    );
  };

  const handleDropOnSection = (e: React.DragEvent, targetSectionId: string) => {
    e.preventDefault();
    e.stopPropagation();
    setDragOver(null);
    const payload = parseDragPayload(e);
    if (!payload) return;
    if (payload.kind === 'question') {
      const ids =
        payload.stableIds && payload.stableIds.length > 0
          ? payload.stableIds
          : [payload.stableId];
      moveQuestionsToSection(ids, targetSectionId);
      return;
    }
    const sourceState = getSectionMoveState(payload.sectionId);
    const targetState = getSectionMoveState(targetSectionId);
    if (sourceState.rootIdx < 0 || targetState.rootIdx < 0) return;
    if (sourceState.isRoot && targetState.isRoot) {
      reorderRootSections(payload.sectionId, targetSectionId);
    } else if (!sourceState.isRoot && !targetState.isRoot && sourceState.rootIdx === targetState.rootIdx) {
      const node = chapterTree[sourceState.rootIdx];
      const nextChildren = [...node.children];
      const [moved] = nextChildren.splice(sourceState.childIdx, 1);
      const targetIdx = sourceState.childIdx < targetState.childIdx ? targetState.childIdx - 1 : targetState.childIdx;
      nextChildren.splice(Math.max(0, targetIdx), 0, moved);
      const nextTree = chapterTree.map((n, idx) => (idx === sourceState.rootIdx ? { ...n, children: nextChildren } : n));
      updateSections(flattenChapterTree(nextTree));
    }
  };

  const copySelection = () => {
    if (!canEdit) return;
    const selectedIds = multiSelected.length > 0 ? multiSelected : selectedQuestionId ? [selectedQuestionId] : [];
    const qIds = selectedIds.filter((id) => allQuestions.some((q) => q.stableId === id));
    if (qIds.length > 0) {
      const ordered = allQuestions.filter((q) => qIds.includes(q.stableId));
      setClipboard({ type: 'questions', questions: ordered.map((q) => deepClone(q)) });
      return;
    }
    if (currentSection) {
      setClipboard({ type: 'section', section: deepClone(currentSection) });
    }
  };

  const cloneSectionWithNewIds = (sec: SectionDef, usedCodes: Set<string>): SectionDef => {
    const clone = deepClone(sec);
    clone.id = makeId('sec');
    if (clone.parentId) {
      clone.parentId = sec.parentId === sec.id ? null : sec.parentId;
    }
    clone.questions = sec.questions.map((q) => cloneQuestionWithNewIds(q, nextQuestionCode(usedCodes)));
    return clone;
  };

  const duplicateSection = (sectionId: string) => {
    if (!canEdit) return;
    const source = definitionRef.current.sections.find((s) => s.id === sectionId);
    if (!source) return;
    const usedCodes = new Set<string>();
    const clone = cloneSectionWithNewIds(source, usedCodes);
    clone.title = `${source.title} (copy)`;
    const sourceState = getSectionMoveState(sectionId);
    let nextTree = [...chapterTree];
    if (sourceState.rootIdx >= 0) {
      if (sourceState.isRoot) {
        const sourceNode = chapterTree[sourceState.rootIdx];
        const clonedChildren = sourceNode.children.map((child) => {
          const childClone = cloneSectionWithNewIds(child.section, usedCodes);
          childClone.parentId = clone.id;
          return { section: childClone, index: -1 };
        });
        nextTree.splice(sourceState.rootIdx + 1, 0, {
          section: clone,
          index: -1,
          children: clonedChildren,
        });
      } else {
        const node = nextTree[sourceState.rootIdx];
        const nextChildren = [...node.children];
        nextChildren.splice(sourceState.childIdx + 1, 0, { section: clone, index: -1 });
        nextTree = nextTree.map((n, i) => (i === sourceState.rootIdx ? { ...n, children: nextChildren } : n));
      }
    } else {
      nextTree.push({ section: clone, index: -1, children: [] });
    }
    updateSections(flattenChapterTree(nextTree));
    selectSectionProgrammatic(clone.id);
    setSectionTab('general');
  };

  const pasteClipboard = () => {
    if (!canEdit || !clipboard) return;
    if (clipboard.type === 'questions') {
      const targetSectionId = selectedQuestionSection?.id || currentSection?.id;
      if (!targetSectionId) return;
      const current = definitionRef.current;
      const targetSection = current.sections.find((s) => s.id === targetSectionId);
      if (!targetSection) return;
      const usedCodes = new Set<string>();
      const clones = clipboard.questions.map((q) => cloneQuestionWithNewIds(q, nextQuestionCode(usedCodes)));
      let insertIdx = targetSection.questions.length;
      if (selectedQuestion && selectedQuestionSection?.id === targetSectionId) {
        const idx = targetSection.questions.findIndex((q) => q.stableId === selectedQuestion.stableId);
        if (idx >= 0) insertIdx = idx + 1;
      }
      const nextSections = current.sections.map((s) => {
        if (s.id !== targetSectionId) return s;
        const qs = [...s.questions];
        qs.splice(insertIdx, 0, ...clones);
        return { ...s, questions: qs };
      });
      commitDefinition({ ...current, sections: nextSections }, `paste-q-${targetSectionId}`);
      if (clones[0]) {
        selectQuestionProgrammatic(targetSectionId, clones[0].stableId);
        setMultiSelected(clones.map((c) => c.stableId));
      }
      return;
    }
    const usedCodes = new Set<string>();
    const clone = cloneSectionWithNewIds(clipboard.section, usedCodes);
    clone.title = `${clipboard.section.title} (copy)`;
    const sourceId = clipboard.section.id;
    let nextTree = [...chapterTree];
    const rootIdx = chapterTree.findIndex(
      (n) => n.section.id === sourceId || n.children.some((c) => c.section.id === sourceId)
    );
    if (rootIdx >= 0) {
      const node = chapterTree[rootIdx];
      const childIdx = node.children.findIndex((c) => c.section.id === sourceId);
      if (childIdx >= 0) {
        const nextChildren = [...node.children];
        nextChildren.splice(childIdx + 1, 0, { section: clone, index: -1 });
        nextTree = nextTree.map((n, i) => (i === rootIdx ? { ...n, children: nextChildren } : n));
      } else {
        nextTree.splice(rootIdx + 1, 0, { section: clone, index: -1, children: [] });
      }
    } else {
      nextTree.push({ section: clone, index: -1, children: [] });
    }
    updateSections(flattenChapterTree(nextTree));
    selectSectionProgrammatic(clone.id);
    setSectionTab('general');
  };

  const duplicateSelection = () => {
    if (!canEdit) return;
    const selectedIds = multiSelected.length > 0 ? multiSelected : selectedQuestionId ? [selectedQuestionId] : [];
    const qIds = selectedIds.filter((id) => allQuestions.some((q) => q.stableId === id));
    if (qIds.length === 0) {
      if (currentSection) duplicateSection(currentSection.id);
      return;
    }
    const idSet = new Set(qIds);
    const usedCodes = new Set<string>();
    const newIds: string[] = [];
    const current = definitionRef.current;
    const nextSections = current.sections.map((s) => {
      const qs: QuestionDef[] = [];
      for (const q of s.questions) {
        qs.push(q);
        if (idSet.has(q.stableId)) {
          const clone = cloneQuestionWithNewIds(q, nextQuestionCode(usedCodes));
          newIds.push(clone.stableId);
          qs.push(clone);
        }
      }
      return { ...s, questions: qs };
    });
    commitDefinition({ ...current, sections: nextSections }, `duplicate-${qIds.join(',')}`);
    if (newIds.length > 0) {
      const loc = locateQuestion(nextSections, newIds[0]);
      if (loc) {
        setSelectedSectionId(loc.sectionId);
        setSelectedQuestionId(newIds[0]);
        setMultiSelected(newIds);
        setLastClickedId(newIds[0]);
      }
    }
  };

  const requestRenameVariable = (stableId: string, newCodeRaw: string) => {
    const newCode = newCodeRaw.trim();
    const q = allQuestions.find((x) => x.stableId === stableId);
    if (!q || !newCode || q.code === newCode) return;
    if (isReservedVariableName(newCode) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(newCode)) return;
    if (allQuestions.some((x) => x.stableId !== stableId && x.code.toLowerCase() === newCode.toLowerCase())) return;
    const plan = planVariableRename(definition, stableId, newCode);
    const changes: RenameChange[] = [...plan.changes];
    const privateScript = scriptLibrary?.privateScript || '';
    if (privateScript) {
      const res = renameIdentifierInScript(privateScript, plan.oldCode, newCode);
      if (res.count > 0) {
        changes.push({
          scope: 'project-script',
          field: 'privateScript',
          description: `Project private functions (${res.count} reference${res.count === 1 ? '' : 's'})`,
          count: res.count,
        });
      }
    }
    setRenameError(null);
    setRenameModal({
      stableId,
      oldCode: plan.oldCode,
      newCode,
      changes,
      updatedDefinition: plan.updated,
    });
  };

  const confirmRenameVariable = async () => {
    if (!renameModal) return;
    setRenaming(true);
    setRenameError(null);
    try {
      if (onRenameVariable) {
        await onRenameVariable(renameModal.stableId, renameModal.newCode, renameModal.updatedDefinition);
      } else {
        definitionRef.current = renameModal.updatedDefinition;
        onChangeDefinition(renameModal.updatedDefinition);
      }
      setRenameModal(null);
    } catch (err: unknown) {
      setRenameError((err as { message?: string }).message || 'Failed to rename variable');
    } finally {
      setRenaming(false);
    }
  };

  const handleValidateCode = async () => {
    if (!onValidateDefinition) return;
    setValidatingCode(true);
    try {
      await onValidateDefinition();
    } finally {
      setValidatingCode(false);
    }
  };

  const focusVariableInput = () => {
    setQuestionTab('general');
    setTimeout(() => {
      const el = document.getElementById('variable-name-input') as HTMLInputElement | null;
      if (el) {
        el.focus();
        el.select();
      }
    }, 60);
  };

  const toggleCollapsedSection = (sectionId: string) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(sectionId)) next.delete(sectionId);
      else next.add(sectionId);
      return next;
    });
  };

  const toggleNodeChecked = (e: React.SyntheticEvent, id: string) => {
    e.stopPropagation();
    if (!canEdit) return;
    const isSection = sections.some((sec) => sec.id === id);
    setMultiSelected((prev) =>
      Array.from(
        isSection
          ? toggleSectionSelection(sections, prev, id)
          : toggleQuestionSelection(sections, prev, id)
      )
    );
    setLastClickedId(id);
  };

  const selectSingleNode = (nodeId: string) => {
    const sec = sections.find((s) => s.id === nodeId);
    if (sec) {
      selectSectionProgrammatic(sec.id, true);
    } else {
      const loc = locateQuestion(sections, nodeId);
      if (loc) selectQuestionProgrammatic(loc.sectionId, nodeId);
    }
  };

  const handleNodeClick = (
    e: React.MouseEvent,
    kind: 'section' | 'question',
    id: string,
    sectionId?: string
  ) => {
    e.stopPropagation();
    const wasSelected = multiSelected.includes(id);
    if (kind === 'question') {
      setSelectedSectionId(sectionId || selectedSectionId);
      setSelectedQuestionId(id);
      setTreeDrawerOpen(false);
    } else {
      setSelectedSectionId(id);
      setSelectedQuestionId(null);
      setTreeDrawerOpen(false);
    }
    if (e.shiftKey && lastClickedId) {
      const start = visibleNodeIds.indexOf(lastClickedId);
      const end = visibleNodeIds.indexOf(id);
      if (start >= 0 && end >= 0) {
        const [lo, hi] = start < end ? [start, end] : [end, start];
        setMultiSelected(Array.from(expandTreeSelection(sections, visibleNodeIds.slice(lo, hi + 1))));
        setLastClickedId(id);
        return;
      }
    }
    if (e.ctrlKey || e.metaKey) {
      setMultiSelected((prev) =>
        Array.from(
          kind === 'section'
            ? toggleSectionSelection(sections, prev, id)
            : toggleQuestionSelection(sections, prev, id)
        )
      );
      setLastClickedId(id);
      // If the active question was Ctrl-clicked off, fall back to its section.
      if (wasSelected && kind === 'question' && selectedQuestionId === id) {
        setSelectedQuestionId(null);
      }
    } else {
      setMultiSelected(
        kind === 'section'
          ? Array.from(selectSectionSubtree(sections, id))
          : Array.from(sanitizeTreeSelection(sections, new Set([id])))
      );
      setLastClickedId(id);
    }
  };

  const handleNodeContextMenu = (
    e: React.MouseEvent,
    kind: 'section' | 'question',
    id: string,
    sectionId?: string
  ) => {
    e.preventDefault();
    e.stopPropagation();
    if (kind === 'question') {
      setSelectedSectionId(sectionId || selectedSectionId);
      setSelectedQuestionId(id);
    } else {
      setSelectedSectionId(id);
      setSelectedQuestionId(null);
    }
    if (!multiSelected.includes(id)) {
      setMultiSelected(
        kind === 'section'
          ? Array.from(selectSectionSubtree(sections, id))
          : Array.from(sanitizeTreeSelection(sections, new Set([id])))
      );
      setLastClickedId(id);
    }
    setContextMenu({
      x: Math.max(8, Math.min(e.clientX, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 232)),
      y: Math.max(8, Math.min(e.clientY, (typeof window !== 'undefined' ? window.innerHeight : 800) - 360)),
      kind,
      id,
      sectionId,
    });
  };

  const searchActive = Boolean(searchQuery.trim());

  const visibleTree = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const matchesQ = (q: QuestionDef) =>
      !query ||
      q.code.toLowerCase().includes(query) ||
      q.label.toLowerCase().includes(query) ||
      q.type.toLowerCase().includes(query);
    const matchesSec = (sec: SectionDef) =>
      !query ||
      sec.title.toLowerCase().includes(query) ||
      (sec.description || '').toLowerCase().includes(query);
    return chapterTree
      .map((node) => {
        const rootAll = matchesSec(node.section);
        const rootQuestions = rootAll ? node.section.questions : node.section.questions.filter(matchesQ);
        const children = node.children
          .map((child) => {
            const childAll = rootAll || matchesSec(child.section);
            const childQuestions = childAll ? child.section.questions : child.section.questions.filter(matchesQ);
            return {
              section: child.section,
              questions: childQuestions,
              visible: !query || childAll || childQuestions.length > 0,
            };
          })
          .filter((c) => c.visible);
        return {
          section: node.section,
          originalNode: node,
          questions: rootQuestions,
          children,
          visible: !query || rootAll || rootQuestions.length > 0 || children.length > 0,
        };
      })
      .filter((row) => row.visible);
  }, [chapterTree, searchQuery]);

  const visibleNodeIds = useMemo(() => {
    const ids: string[] = [];
    for (const row of visibleTree) {
      ids.push(row.section.id);
      const rootCollapsed = !searchActive && collapsedSections.has(row.section.id);
      if (rootCollapsed) continue;
      for (const q of row.questions) ids.push(q.stableId);
      for (const child of row.children) {
        ids.push(child.section.id);
        const childCollapsed = !searchActive && collapsedSections.has(child.section.id);
        if (childCollapsed) continue;
        for (const q of child.questions) ids.push(q.stableId);
      }
    }
    return ids;
  }, [visibleTree, collapsedSections, searchActive]);

  const handleTreeKeyDown = (e: React.KeyboardEvent) => {
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
    ) {
      return;
    }
    const currentId = selectedQuestionId || currentSection?.id || null;
    const currentIdx = currentId ? visibleNodeIds.indexOf(currentId) : -1;
    if (e.key === 'ArrowDown' && visibleNodeIds.length > 0) {
      e.preventDefault();
      const nextIdx = currentIdx < visibleNodeIds.length - 1 ? currentIdx + 1 : 0;
      selectSingleNode(visibleNodeIds[nextIdx]);
    } else if (e.key === 'ArrowUp' && visibleNodeIds.length > 0) {
      e.preventDefault();
      const prevIdx = currentIdx > 0 ? currentIdx - 1 : visibleNodeIds.length - 1;
      selectSingleNode(visibleNodeIds[prevIdx]);
    } else if (e.key === 'ArrowRight' && currentId) {
      const sec = sections.find((s) => s.id === currentId);
      if (sec) {
        if (collapsedSections.has(sec.id)) {
          e.preventDefault();
          toggleCollapsedSection(sec.id);
        } else if (sec.questions.length > 0) {
          e.preventDefault();
          selectSingleNode(sec.questions[0].stableId);
        }
      }
    } else if (e.key === 'ArrowLeft' && currentId) {
      const sec = sections.find((s) => s.id === currentId);
      if (sec) {
        if (!collapsedSections.has(sec.id)) {
          e.preventDefault();
          toggleCollapsedSection(sec.id);
        } else if (sec.parentId) {
          e.preventDefault();
          selectSingleNode(sec.parentId);
        }
      } else {
        const loc = locateQuestion(sections, currentId);
        if (loc) {
          e.preventDefault();
          const parentSec = sections.find((s) => s.id === loc.sectionId);
          selectSingleNode(parentSec?.parentId || loc.sectionId);
        }
      }
    }
  };

  const renderQuestionProperties = (q: QuestionDef) => {
    const meta = QUESTION_TYPE_META[q.type];
    const TypeIcon = meta?.icon || Type;
    const questionTabs: { id: QuestionTab; label: string }[] = [
      { id: 'general', label: 'General · Answers · Appearance' },
      { id: 'logic', label: 'Logic · Validation · Script' },
    ];
    const updateQ = (patch: Partial<QuestionDef>) => updateQuestionById(q.stableId, patch);
    const qIssue = findQuestionIssue(q);
    const qWarn = flowWarnings.some((w) => w.questionStableId === q.stableId);
    const sectionOfQ = selectedQuestionSection;

    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="border-b border-slate-200 px-4 pb-0 pt-3">
          <div className="mb-1 flex items-center gap-1 text-[11px] text-slate-500">
            <FolderKanban className="h-3 w-3" />
            <span>{sectionOfQ?.title || 'Section'}</span>
            <ChevronRight className="h-3 w-3" />
            <span className="font-mono">{q.code}</span>
          </div>
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                <TypeIcon className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-slate-900">{q.label || 'Untitled question'}</div>
                <div className="text-[11px] text-slate-500">
                  {meta?.label || q.type} · <span className="font-mono">{q.stableId}</span>
                </div>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {qIssue && (
                <span title={qIssue.message} className="inline-flex items-center gap-1 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                  <ShieldAlert className="h-3 w-3" /> Error
                </span>
              )}
              {qWarn && (
                <span title="Flow warning" className="inline-flex items-center rounded bg-amber-50 px-1.5 py-0.5 text-amber-700">
                  <AlertTriangle className="h-3 w-3" />
                </span>
              )}
            </div>
          </div>
          <div className="mt-3 flex gap-1 overflow-x-auto">
            {questionTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setQuestionTab(tab.id)}
                className={`shrink-0 rounded-t-lg border-b-2 px-2.5 py-2 text-xs font-semibold transition ${
                  questionTab === tab.id
                    ? 'border-indigo-600 text-indigo-700'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {questionTab === 'general' && (
            <>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <VariableNameInput
                    question={q}
                    allQuestions={allQuestions}
                    canEdit={canEdit}
                    onCommit={(newCode) => requestRenameVariable(q.stableId, newCode)}
                  />
                </div>
                <div className="flex items-end pb-1.5">
                  {q.type !== 'NOTE' && (
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={q.required}
                        onChange={(e) => updateQ({ required: e.target.checked })}
                        className="h-4 w-4 rounded text-indigo-600"
                      />
                      Required
                    </label>
                  )}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-600">Question text</label>
                  <RichTextEditButton
                    title="Question Text"
                    canEdit={canEdit}
                    html={q.labelHtml}
                    plain={q.label}
                    translationsHtml={Object.fromEntries(
                      Object.entries(q.translations || {})
                        .map(([lang, tr]) => [lang, tr.labelHtml || ''])
                        .filter(([, html]) => Boolean(html))
                    )}
                    translationsPlain={Object.fromEntries(
                      Object.entries(q.translations || {})
                        .map(([lang, tr]) => [lang, tr.label || ''])
                        .filter(([, plain]) => Boolean(plain))
                    )}
                    defaultLanguage={defaultLanguage}
                    supportedLanguages={supportedLanguages}
                    initialLanguage={editLang}
                    questionnaireId={questionnaireId}
                    onSave={(value) => {
                      const next: Partial<QuestionDef> = {
                        label: value.plain,
                        labelHtml: value.html || undefined,
                        translations: applyQuestionTranslationRich(
                          q.translations,
                          'label',
                          value.translationsPlain,
                          value.translationsHtml
                        ),
                      };
                      updateQ(next);
                    }}
                  />
                </div>
                <textarea
                  rows={3}
                  disabled={!canEdit}
                  value={q.label}
                  onChange={(e) => updateQ({ label: e.target.value, labelHtml: undefined })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm focus:border-indigo-500 focus:outline-none"
                />
                {q.labelHtml && (
                  <p className="mt-1 text-[10px] text-indigo-600">
                    Rich formatting saved. Edit manually to replace plain text and clear formatting.
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600">Type</label>
                <select
                  disabled={!canEdit}
                  value={q.type}
                  onChange={(e) => changeQuestionType(q, e.target.value as QuestionType)}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm"
                >
                  {QUESTION_TYPE_GROUPS.map((group) => (
                    <optgroup key={group.label} label={group.label}>
                      {group.items.map((item) => (
                        <option key={item.type} value={item.type}>
                          {item.label}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>
            </>
          )}

          {questionTab === 'general' && (
            <>
              <div className="flex items-center gap-2 border-t border-slate-100 pt-3 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Answers &amp; Settings
              </div>
              {hasOptions(q.type) && (
                <>
                  <OptionListEditor
                    title="Options, Photos & Numeric Codes"
                    items={q.options || []}
                    canEdit={canEdit}
                    questionnaireId={questionnaireId}
                    showExclusive={q.type === 'MULTIPLE_CHOICE' || q.type === 'SINGLE_CHOICE' || q.type === 'DROPDOWN'}
                    showSpecify
                    showPoints={Boolean(definition.scoring?.enabled)}
                    editLang={editLang}
                    defaultLanguage={defaultLanguage}
                    supportedLanguages={supportedLanguages}
                    onChange={(next) => updateQ({ options: next })}
                  />
                  <div className="flex flex-col gap-1.5 rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-xs text-slate-700">
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={Boolean(q.allowOther)}
                        onChange={(e) => updateQ({ allowOther: e.target.checked })}
                      />
                      Include extra &quot;Other (specify)&quot; option at bottom
                    </label>
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={Boolean(q.randomizeOptions)}
                        onChange={(e) => updateQ({ randomizeOptions: e.target.checked })}
                      />
                      Randomize option order
                    </label>
                  </div>
                </>
              )}

              {q.type === 'YES_NO' && (
                <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                  <div className="text-xs font-semibold text-slate-600">Yes / No Option Photos (Optional)</div>
                  <div className="grid grid-cols-2 gap-2">
                    {(['yesImageUrl', 'noImageUrl'] as const).map((field) => {
                      const label = field === 'yesImageUrl' ? 'Yes Photo' : 'No Photo';
                      const url = q[field];
                      return (
                        <div key={field} className="rounded-lg border border-slate-200 bg-white p-2 space-y-1.5">
                          <div className="text-[11px] font-medium text-slate-600">{label}</div>
                          {url ? (
                            <div className="relative inline-block">
                              <img
                                src={resolveApiMediaUrl(url)}
                                alt={label}
                                className="h-14 w-14 rounded object-cover border border-slate-200"
                              />
                              {canEdit && (
                                <button
                                  type="button"
                                  onClick={() => updateQ({ [field]: null })}
                                  className="absolute -right-1.5 -top-1.5 rounded-full bg-rose-600 p-0.5 text-white"
                                >
                                  <X className="h-3 w-3" />
                                </button>
                              )}
                            </div>
                          ) : (
                            canEdit && (
                              <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50">
                                <ImagePlus className="h-3.5 w-3.5 text-indigo-600" />
                                Add Photo
                                <input
                                  type="file"
                                  accept="image/*"
                                  className="hidden"
                                  onChange={async (e) => {
                                    const file = e.target.files?.[0];
                                    e.target.value = '';
                                    if (!file) return;
                                    try {
                                      if (questionnaireId) {
                                        const res = await uploadOptionImage(questionnaireId, file);
                                        await cacheSingleMediaDataUrl(res.url, res.dataUrl);
                                        updateQ({ [field]: res.url });
                                      } else {
                                        const comp = await compressOptionImage(file);
                                        updateQ({ [field]: comp.dataUrl });
                                      }
                                    } catch (err) {
                                      alert(err instanceof Error ? err.message : 'Failed to process image');
                                    }
                                  }}
                                />
                              </label>
                            )
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {isGridType(q.type) && (
                <div className="space-y-4 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                  <OptionListEditor
                    title="Grid Rows (Statements / Items)"
                    items={q.gridRows || []}
                    canEdit={canEdit}
                    questionnaireId={questionnaireId}
                    showExclusive={false}
                    showSpecify={false}
                    defaultPrefix="Item"
                    idPrefix="row"
                    editLang={editLang}
                    defaultLanguage={defaultLanguage}
                    supportedLanguages={supportedLanguages}
                    onChange={(next) => updateQ({ gridRows: next })}
                  />
                  <OptionListEditor
                    title="Grid Columns (Choices)"
                    items={q.gridColumns || []}
                    canEdit={canEdit}
                    questionnaireId={questionnaireId}
                    showExclusive
                    showSpecify
                    defaultPrefix="Choice"
                    idPrefix="col"
                    editLang={editLang}
                    defaultLanguage={defaultLanguage}
                    supportedLanguages={supportedLanguages}
                    onChange={(next) => updateQ({ gridColumns: next })}
                  />
                </div>
              )}

              {q.type === 'FILE_UPLOAD' && (
                <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                  <div className="text-xs font-semibold text-slate-600">Allowed File Types (Photo / Audio / Video / Docs)</div>
                  <div className="grid grid-cols-2 gap-2 text-xs text-slate-700">
                    {(
                      [
                        { key: 'image', label: 'Photo / Image' },
                        { key: 'video', label: 'Video' },
                        { key: 'audio', label: 'Audio' },
                        { key: 'document', label: 'Documents (PDF/Word)' },
                      ] as { key: FileAcceptCategory; label: string }[]
                    ).map((cat) => {
                      const current = q.validation?.acceptTypes ?? ['image', 'video'];
                      const checked = current.includes(cat.key);
                      return (
                        <label key={cat.key} className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            disabled={!canEdit}
                            checked={checked}
                            onChange={(e) => {
                              const next = e.target.checked
                                ? [...current, cat.key]
                                : current.filter((x) => x !== cat.key);
                              updateQ({
                                validation: {
                                  ...q.validation,
                                  acceptTypes: next.length > 0 ? next : ['image'],
                                },
                              });
                            }}
                          />
                          {cat.label}
                        </label>
                      );
                    })}
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-600">Max Size (MB)</label>
                      <input
                        type="number"
                        min={1}
                        max={200}
                        disabled={!canEdit}
                        value={q.validation?.maxFileSizeMb ?? 25}
                        onChange={(e) =>
                          updateQ({ validation: { ...q.validation, maxFileSizeMb: Number(e.target.value) || 25 } })
                        }
                        className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600">Max Files</label>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        disabled={!canEdit}
                        value={q.validation?.maxFiles ?? 3}
                        onChange={(e) =>
                          updateQ({ validation: { ...q.validation, maxFiles: Number(e.target.value) || 1 } })
                        }
                        className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-sm"
                      />
                    </div>
                  </div>
                </div>
              )}

              {(q.type === 'NUMBER' || q.type === 'RATING') && (
                <div className="grid grid-cols-2 gap-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-600">Min</label>
                    <input
                      type="number"
                      disabled={!canEdit}
                      value={q.validation?.min ?? ''}
                      onChange={(e) =>
                        updateQ({ validation: { ...q.validation, min: e.target.value === '' ? null : Number(e.target.value) } })
                      }
                      className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600">Max</label>
                    <input
                      type="number"
                      disabled={!canEdit}
                      value={q.validation?.max ?? ''}
                      onChange={(e) =>
                        updateQ({ validation: { ...q.validation, max: e.target.value === '' ? null : Number(e.target.value) } })
                      }
                      className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-sm"
                    />
                  </div>
                </div>
              )}

              {(q.type === 'SHORT_TEXT' || q.type === 'LONG_TEXT') && (
                <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-medium text-slate-600">Min Length</label>
                      <input
                        type="number"
                        disabled={!canEdit}
                        value={q.validation?.minLength ?? ''}
                        onChange={(e) =>
                          updateQ({ validation: { ...q.validation, minLength: e.target.value === '' ? null : Number(e.target.value) } })
                        }
                        className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600">Max Length</label>
                      <input
                        type="number"
                        disabled={!canEdit}
                        value={q.validation?.maxLength ?? ''}
                        onChange={(e) =>
                          updateQ({ validation: { ...q.validation, maxLength: e.target.value === '' ? null : Number(e.target.value) } })
                        }
                        className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-sm"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600">Regex Pattern</label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      placeholder="e.g. ^[A-Z0-9]+$"
                      value={q.validation?.pattern ?? ''}
                      onChange={(e) =>
                        updateQ({ validation: { ...q.validation, pattern: e.target.value || null } })
                      }
                      className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-sm font-mono"
                    />
                  </div>
                </div>
              )}

              {(q.type === 'NUMBER' || q.type === 'SHORT_TEXT' || q.type === 'LONG_TEXT') && (
                <SpecialAnswersEditor
                  items={q.specialAnswers || []}
                  canEdit={canEdit}
                  editLang={editLang}
                  defaultLanguage={defaultLanguage}
                  supportedLanguages={supportedLanguages}
                  questionnaireId={questionnaireId}
                  onChange={(next) => updateQ({ specialAnswers: next })}
                />
              )}

              {q.type === 'DATE' && (
                <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                  <div className="text-xs font-semibold text-slate-600">Date / Time Settings</div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[11px] font-medium text-slate-600">
                      Format
                      <select
                        disabled={!canEdit}
                        value={q.dateMode || 'date'}
                        onChange={(e) => updateQ({ dateMode: e.target.value as 'date' | 'time' | 'datetime' })}
                        className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      >
                        <option value="date">Date only</option>
                        <option value="time">Time only</option>
                        <option value="datetime">Date and Time</option>
                      </select>
                    </label>
                    <label className="text-[11px] font-medium text-slate-600">
                      Default value
                      <select
                        disabled={!canEdit}
                        value={q.dateDefault || 'none'}
                        onChange={(e) => updateQ({ dateDefault: e.target.value as 'none' | 'today' | 'now' })}
                        className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      >
                        <option value="none">No default</option>
                        <option value="today">Today</option>
                        <option value="now">Now</option>
                      </select>
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[11px] font-medium text-slate-600">
                      Min limit
                      <input
                        type="text"
                        disabled={!canEdit}
                        placeholder={q.dateMode === 'time' ? 'HH:MM' : q.dateMode === 'datetime' ? 'YYYY-MM-DDTHH:MM' : 'YYYY-MM-DD'}
                        value={q.dateMin || ''}
                        onChange={(e) => updateQ({ dateMin: e.target.value || null })}
                        className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                      />
                    </label>
                    <label className="text-[11px] font-medium text-slate-600">
                      Max limit
                      <input
                        type="text"
                        disabled={!canEdit}
                        placeholder={q.dateMode === 'time' ? 'HH:MM' : q.dateMode === 'datetime' ? 'YYYY-MM-DDTHH:MM' : 'YYYY-MM-DD'}
                        value={q.dateMax || ''}
                        onChange={(e) => updateQ({ dateMax: e.target.value || null })}
                        className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                      />
                    </label>
                  </div>
                  <p className="text-[11px] text-slate-500">
                    Saved/exported format: date <code>YYYY-MM-DD</code>, time <code>HH:MM</code>, date &amp; time <code>YYYY-MM-DDTHH:MM</code>.
                  </p>
                </div>
              )}

              {q.type === 'GPS' && (
                <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-3">
                  <div className="text-xs font-semibold text-slate-600">GPS Settings</div>
                  <label className="block text-[11px] font-medium text-slate-600">
                    Capture mode
                    <select
                      disabled={!canEdit}
                      value={q.gpsMode || 'auto'}
                      onChange={(e) => updateQ({ gpsMode: e.target.value as 'auto' | 'manual' })}
                      className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      <option value="auto">Auto — capture device location</option>
                      <option value="manual">Manual — drop / move a pin on the map</option>
                    </select>
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[11px] font-medium text-slate-600">
                      Accuracy limit (m)
                      <input
                        type="number"
                        min={1}
                        disabled={!canEdit}
                        value={q.gpsAccuracyLimit ?? ''}
                        onChange={(e) =>
                          updateQ({ gpsAccuracyLimit: e.target.value === '' ? null : Number(e.target.value) || null })
                        }
                        className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                      />
                    </label>
                    <label className="flex items-end gap-2 pb-1 text-[11px] font-medium text-slate-600">
                      <input
                        type="checkbox"
                        disabled={!canEdit}
                        checked={Boolean(q.gpsRequireAccuracy)}
                        onChange={(e) => updateQ({ gpsRequireAccuracy: e.target.checked })}
                      />
                      Require accuracy
                    </label>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[11px] font-medium text-slate-600">
                      Default latitude
                      <input
                        type="number"
                        step="any"
                        disabled={!canEdit}
                        value={q.gpsDefaultLat ?? ''}
                        onChange={(e) =>
                          updateQ({ gpsDefaultLat: e.target.value === '' ? null : Number(e.target.value) })
                        }
                        className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                      />
                    </label>
                    <label className="text-[11px] font-medium text-slate-600">
                      Default longitude
                      <input
                        type="number"
                        step="any"
                        disabled={!canEdit}
                        value={q.gpsDefaultLng ?? ''}
                        onChange={(e) =>
                          updateQ({ gpsDefaultLng: e.target.value === '' ? null : Number(e.target.value) })
                        }
                        className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                      />
                    </label>
                  </div>
                </div>
              )}

              {q.type === 'PHOTO_HEATMAP' && (
                <HeatmapQuestionSettings
                  question={q}
                  questionnaireId={questionnaireId}
                  canEdit={canEdit}
                  onChange={(patch) => updateQ(patch)}
                />
              )}

              {definition.scoring?.enabled &&
                !hasOptions(q.type) &&
                !isGridType(q.type) &&
                q.type !== 'FILE_UPLOAD' &&
                q.type !== 'NOTE' &&
                q.type !== 'GPS' &&
                q.type !== 'PHOTO_HEATMAP' && (
                  <div className="space-y-2 rounded-lg border border-amber-200 bg-amber-50/50 p-3">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                      <Award className="h-3.5 w-3.5" />
                      Question Answer Scoring
                    </div>
                    {q.type === 'YES_NO' ? (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] text-slate-600">Points for Yes</label>
                          <input
                            type="number"
                            disabled={!canEdit}
                            value={q.scoring?.yesPoints ?? 0}
                            onChange={(e) =>
                              updateQ({ scoring: { ...(q.scoring || {}), yesPoints: Number(e.target.value) || 0 } })
                            }
                            className="mt-0.5 w-full rounded border border-amber-200 bg-white px-2 py-1 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-600">Points for No</label>
                          <input
                            type="number"
                            disabled={!canEdit}
                            value={q.scoring?.noPoints ?? 0}
                            onChange={(e) =>
                              updateQ({ scoring: { ...(q.scoring || {}), noPoints: Number(e.target.value) || 0 } })
                            }
                            className="mt-0.5 w-full rounded border border-amber-200 bg-white px-2 py-1 text-xs"
                          />
                        </div>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] text-slate-600">Correct Answer</label>
                          <input
                            type="text"
                            disabled={!canEdit}
                            placeholder="Exact answer..."
                            value={q.scoring?.correctAnswer ?? ''}
                            onChange={(e) =>
                              updateQ({ scoring: { ...(q.scoring || {}), correctAnswer: e.target.value } })
                            }
                            className="mt-0.5 w-full rounded border border-amber-200 bg-white px-2 py-1 text-xs"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-600">Points</label>
                          <input
                            type="number"
                            disabled={!canEdit}
                            value={q.scoring?.points ?? 0}
                            onChange={(e) =>
                              updateQ({ scoring: { ...(q.scoring || {}), points: Number(e.target.value) || 0 } })
                            }
                            className="mt-0.5 w-full rounded border border-amber-200 bg-white px-2 py-1 text-xs"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

              {!hasOptions(q.type) &&
                q.type !== 'YES_NO' &&
                !isGridType(q.type) &&
                q.type !== 'FILE_UPLOAD' &&
                q.type !== 'DATE' &&
                q.type !== 'GPS' &&
                q.type !== 'PHOTO_HEATMAP' &&
                q.type !== 'NUMBER' &&
                q.type !== 'RATING' &&
                q.type !== 'SHORT_TEXT' &&
                q.type !== 'LONG_TEXT' && (
                  <p className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                    No answer settings for this question type.
                  </p>
                )}
            </>
          )}

          {questionTab === 'logic' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-100 bg-indigo-50/50 p-3">
                <div className="text-xs text-indigo-900">
                  Show/hide &amp; control scripts, validation rules and validation scripts. Full-screen editors include syntax checks; saving is blocked automatically when code validation reports errors.
                </div>
                {canEdit && onValidateDefinition && (
                  <button
                    type="button"
                    onClick={() => void handleValidateCode()}
                    disabled={validatingCode}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {validatingCode ? 'Validating...' : 'Validate'}
                  </button>
                )}
              </div>
              {qIssue && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
                  {qIssue.field}: {qIssue.message}
                  {qIssue.line ? ` (line ${qIssue.line}${qIssue.column ? `, col ${qIssue.column}` : ''})` : ''}
                </div>
              )}
              <ShowHideRuleEditor
                question={q}
                allQuestions={allQuestions}
                canEdit={canEdit}
                scriptLibrary={scriptLibrary}
                controlSamples={CONTROL_SAMPLES}
                onUpdate={(patch) => updateQ(patch)}
              />
            </>
          )}

          {questionTab === 'logic' && (
            <>
              {q.type === 'NOTE' ? (
                <p className="rounded-lg border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                  Label / instruction blocks do not need validation.
                </p>
              ) : (
                <>
                  <ValidationRulesEditor
                    title="Validation Rules (Soft / Hard)"
                    rules={q.validation?.rules || []}
                    canEdit={canEdit}
                    supportedLanguages={supportedLanguages}
                    defaultLanguage={defaultLanguage}
                    questionnaireId={questionnaireId}
                    questions={allQuestions}
                    scriptLibrary={scriptLibrary}
                    samples={VALIDATION_SAMPLES}
                    onChange={(nextRules) =>
                      updateQ({ validation: { ...q.validation, rules: nextRules } })
                    }
                  />

                  <div className="space-y-2 border-t border-slate-100 pt-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-700">
                        Validation Code Editor (Advanced)
                      </span>
                      <select
                        disabled={!canEdit}
                        value={q.validation?.customErrorSeverity || 'HARD'}
                        onChange={(e) =>
                          updateQ({
                            validation: {
                              ...q.validation,
                              customErrorSeverity: e.target.value as ValidationSeverity,
                            },
                          })
                        }
                        className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium"
                      >
                        <option value="HARD">Default: Hard (Error)</option>
                        <option value="SOFT">Default: Soft (Warning)</option>
                      </select>
                    </div>
                    <CodeEditor
                      value={q.validation?.customScript ?? ''}
                      onChange={(next) =>
                        updateQ({ validation: { ...q.validation, customScript: next || null } })
                      }
                      disabled={!canEdit}
                      rows={4}
                      samples={VALIDATION_SAMPLES}
                      questions={allQuestions}
                      scriptLibrary={scriptLibrary}
                      accentColor="purple"
                      placeholder={'if Q3=1 {\n  error("Message");\n} else {}'}
                      helperHint="Supports: error(...), warn(...), valid(), this, format('{0}', Q1), loops, try/catch, filter/map, public & private functions. RandomAnswer / RandomGridChoice do not work in validation scripts — use Control Script or Section Start."
                    />
                    <RandomizationPlacementWarning script={q.validation?.customScript} />
                  </div>
                </>
              )}
            </>
          )}

          {questionTab === 'general' && (
            <>
              <div className="flex items-center gap-2 border-t border-slate-100 pt-3 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Appearance &amp; Translation
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={Boolean(q.hidden)}
                  onChange={(e) => updateQ({ hidden: e.target.checked })}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>Hide question</span>
              </label>
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-600">Help Text</label>
                  <RichTextEditButton
                    title="Help Text"
                    canEdit={canEdit}
                    html={q.helpTextHtml}
                    plain={q.helpText}
                    translationsHtml={Object.fromEntries(
                      Object.entries(q.translations || {})
                        .map(([lang, tr]) => [lang, tr.helpTextHtml || ''])
                        .filter(([, html]) => Boolean(html))
                    )}
                    translationsPlain={Object.fromEntries(
                      Object.entries(q.translations || {})
                        .map(([lang, tr]) => [lang, tr.helpText || ''])
                        .filter(([, plain]) => Boolean(plain))
                    )}
                    defaultLanguage={defaultLanguage}
                    supportedLanguages={supportedLanguages}
                    initialLanguage={editLang}
                    questionnaireId={questionnaireId}
                    onSave={(value) =>
                      updateQ({
                        helpText: value.plain,
                        helpTextHtml: value.html || undefined,
                        translations: applyQuestionTranslationRich(
                          q.translations,
                          'helpText',
                          value.translationsPlain,
                          value.translationsHtml
                        ),
                      })
                    }
                  />
                </div>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={q.helpText || ''}
                  onChange={(e) => updateQ({ helpText: e.target.value, helpTextHtml: undefined })}
                  placeholder="Shown below the question..."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600">Placeholder</label>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={q.placeholder || ''}
                  onChange={(e) => updateQ({ placeholder: e.target.value })}
                  placeholder="Input placeholder text..."
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                />
              </div>

              {editLang !== 'default' && (
                <div className="space-y-2 rounded-lg border border-indigo-100 bg-indigo-50/40 p-3">
                  <div className="text-[11px] font-semibold text-indigo-900">
                    Question Translation ({editLang})
                  </div>
                  <input
                    type="text"
                    disabled={!canEdit}
                    placeholder={`Question text (${editLang}): ${q.label}`}
                    value={q.translations?.[editLang]?.label || ''}
                    onChange={(e) =>
                      updateQ({
                        translations: {
                          ...(q.translations || {}),
                          [editLang]: {
                            ...(q.translations?.[editLang] || {}),
                            label: e.target.value,
                            labelHtml: undefined,
                          },
                        },
                      })
                    }
                    className="w-full rounded border border-indigo-200 bg-white px-2.5 py-1 text-xs"
                  />
                  <input
                    type="text"
                    disabled={!canEdit}
                    placeholder={`Help text (${editLang})`}
                    value={q.translations?.[editLang]?.helpText || ''}
                    onChange={(e) =>
                      updateQ({
                        translations: {
                          ...(q.translations || {}),
                          [editLang]: {
                            ...(q.translations?.[editLang] || {}),
                            helpText: e.target.value,
                            helpTextHtml: undefined,
                          },
                        },
                      })
                    }
                    className="w-full rounded border border-indigo-200 bg-white px-2.5 py-1 text-xs"
                  />
                  <input
                    type="text"
                    disabled={!canEdit}
                    placeholder={`Placeholder (${editLang})`}
                    value={q.translations?.[editLang]?.placeholder || ''}
                    onChange={(e) =>
                      updateQ({
                        translations: {
                          ...(q.translations || {}),
                          [editLang]: { ...(q.translations?.[editLang] || {}), placeholder: e.target.value },
                        },
                      })
                    }
                    className="w-full rounded border border-indigo-200 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
              )}

              <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 text-xs text-slate-600">
                <div className="font-semibold text-slate-700">Layout summary</div>
                <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                  <span>Type:</span>
                  <span className="font-medium text-slate-800">{meta?.label}</span>
                  <span>Required:</span>
                  <span className="font-medium text-slate-800">{q.required && q.type !== 'NOTE' ? 'Yes' : 'No'}</span>
                  <span>Options:</span>
                  <span className="font-medium text-slate-800">{hasOptions(q.type) ? (q.options || []).length : '—'}</span>
                  <span>Photos:</span>
                  <span className="font-medium text-slate-800">
                    {hasOptions(q.type)
                      ? (q.options || []).filter((o) => o.imageUrl).length
                      : q.type === 'PHOTO_HEATMAP' && q.heatmapImageUrl
                        ? 1
                        : q.type === 'YES_NO' && (q.yesImageUrl || q.noImageUrl)
                          ? 1
                          : 0}
                  </span>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    );
  };

  const renderSectionProperties = (sec: SectionDef) => {
    const moveState = getSectionMoveState(sec.id);
    const sectionTabs: { id: SectionTab; label: string }[] = [
      { id: 'general', label: 'General · Loop Settings' },
      { id: 'logic', label: 'Logic · Validation · Script' },
    ];
    const updateSec = (patch: Partial<SectionDef>) => updateSectionById(sec.id, patch);
    const secIssue = findSectionIssue(sec);
    const visibilityText = getVisibilityText(sec);

    return (
      <div className="flex h-full min-h-0 flex-col">
        <div className="border-b border-slate-200 px-4 pb-0 pt-3">
          <div className="mb-1 flex items-center gap-1 text-[11px] text-slate-500">
            <FolderKanban className="h-3 w-3" />
            <span>{moveState.isRoot ? 'Chapter / Section' : 'Sub-chapter'}</span>
            {!moveState.isRoot && sec.parentId && (
              <>
                <ChevronRight className="h-3 w-3" />
                <span>{sections.find((s) => s.id === sec.parentId)?.title || 'Chapter'}</span>
              </>
            )}
          </div>
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-violet-50 text-violet-600">
                <FolderKanban className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-slate-900">{sec.title}</div>
                <div className="text-[11px] text-slate-500">
                  {sec.questions.length} question{sec.questions.length === 1 ? '' : 's'}
                  {sec.loop?.enabled ? ' · Loop' : ''}
                </div>
              </div>
            </div>
            {secIssue && (
              <span title={secIssue.message} className="inline-flex items-center gap-1 rounded bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700">
                <ShieldAlert className="h-3 w-3" /> Error
              </span>
            )}
          </div>
          <div className="mt-3 flex gap-1 overflow-x-auto">
            {sectionTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setSectionTab(tab.id)}
                className={`shrink-0 rounded-t-lg border-b-2 px-2.5 py-2 text-xs font-semibold transition ${
                  sectionTab === tab.id
                    ? 'border-indigo-600 text-indigo-700'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {sectionTab === 'general' && (
            <>
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-600">Section / Chapter title</label>
                  <RichTextEditButton
                    title="Section Title"
                    canEdit={canEdit}
                    html={sec.titleHtml}
                    plain={sec.title}
                    translationsHtml={Object.fromEntries(
                      Object.entries(sec.translations || {})
                        .map(([lang, tr]) => [lang, tr.titleHtml || ''])
                        .filter(([, html]) => Boolean(html))
                    )}
                    translationsPlain={Object.fromEntries(
                      Object.entries(sec.translations || {})
                        .map(([lang, tr]) => [lang, tr.title || ''])
                        .filter(([, plain]) => Boolean(plain))
                    )}
                    defaultLanguage={defaultLanguage}
                    supportedLanguages={supportedLanguages}
                    initialLanguage={editLang}
                    questionnaireId={questionnaireId}
                    onSave={(value) =>
                      updateSec({
                        title: value.plain,
                        titleHtml: value.html || undefined,
                        translations: applySectionTranslationRich(
                          sec.translations,
                          'title',
                          value.translationsPlain,
                          value.translationsHtml
                        ),
                      })
                    }
                  />
                </div>
                <input
                  type="text"
                  disabled={!canEdit}
                  value={sec.title}
                  onChange={(e) => updateSec({ title: e.target.value, titleHtml: undefined })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-medium"
                />
              </div>
              <div>
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-xs font-medium text-slate-600">Description</label>
                  <RichTextEditButton
                    title="Section Description"
                    canEdit={canEdit}
                    html={sec.descriptionHtml}
                    plain={sec.description || ''}
                    translationsHtml={Object.fromEntries(
                      Object.entries(sec.translations || {})
                        .map(([lang, tr]) => [lang, tr.descriptionHtml || ''])
                        .filter(([, html]) => Boolean(html))
                    )}
                    translationsPlain={Object.fromEntries(
                      Object.entries(sec.translations || {})
                        .map(([lang, tr]) => [lang, tr.description || ''])
                        .filter(([, plain]) => Boolean(plain))
                    )}
                    defaultLanguage={defaultLanguage}
                    supportedLanguages={supportedLanguages}
                    initialLanguage={editLang}
                    questionnaireId={questionnaireId}
                    onSave={(value) =>
                      updateSec({
                        description: value.plain,
                        descriptionHtml: value.html || undefined,
                        translations: applySectionTranslationRich(
                          sec.translations,
                          'description',
                          value.translationsPlain,
                          value.translationsHtml
                        ),
                      })
                    }
                  />
                </div>
                <textarea
                  rows={2}
                  disabled={!canEdit}
                  value={sec.description || ''}
                  placeholder="Optional section description..."
                  onChange={(e) => updateSec({ description: e.target.value, descriptionHtml: undefined })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                />
              </div>

              {editLang !== 'default' && (
                <div className="space-y-2 rounded-lg border border-indigo-100 bg-indigo-50/40 p-3">
                  <div className="text-[11px] font-semibold text-indigo-900">
                    Section Translation ({editLang})
                  </div>
                  <input
                    type="text"
                    disabled={!canEdit}
                    placeholder={`Section title (${editLang}): ${sec.title}`}
                    value={sec.translations?.[editLang]?.title || ''}
                    onChange={(e) =>
                      updateSec({
                        translations: {
                          ...(sec.translations || {}),
                          [editLang]: {
                            ...(sec.translations?.[editLang] || {}),
                            title: e.target.value,
                            titleHtml: undefined,
                          },
                        },
                      })
                    }
                    className="w-full rounded border border-indigo-200 bg-white px-2.5 py-1 text-xs"
                  />
                  <input
                    type="text"
                    disabled={!canEdit}
                    placeholder={`Section description (${editLang})`}
                    value={sec.translations?.[editLang]?.description || ''}
                    onChange={(e) =>
                      updateSec({
                        translations: {
                          ...(sec.translations || {}),
                          [editLang]: {
                            ...(sec.translations?.[editLang] || {}),
                            description: e.target.value,
                            descriptionHtml: undefined,
                          },
                        },
                      })
                    }
                    className="w-full rounded border border-indigo-200 bg-white px-2.5 py-1 text-xs"
                  />
                </div>
              )}

              <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-3 space-y-2 text-xs text-slate-600">
                <div className="font-semibold text-slate-700">Section status</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <span>Questions:</span>
                  <span className="font-medium text-slate-800">{sec.questions.length}</span>
                  <span>Loop chapter:</span>
                  <span className="font-medium text-slate-800">{sec.loop?.enabled ? 'Yes' : 'No'}</span>
                  <span>Show/Hide rule:</span>
                  <span className="truncate font-medium text-slate-800" title={visibilityText || 'None'}>
                    {visibilityText || 'None'}
                  </span>
                </div>
                {canEdit && moveState.isRoot && (
                  <button
                    type="button"
                    onClick={() => addSubSection(sec.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add sub-chapter
                  </button>
                )}
              </div>
            </>
          )}

          {sectionTab === 'logic' && (
            <SectionVisibilityEditor
              section={sec}
              allQuestions={allQuestions}
              canEdit={canEdit}
              scriptLibrary={scriptLibrary}
              onUpdate={(patch) => updateSec(patch)}
            />
          )}

          {sectionTab === 'general' && (
            <div className="space-y-3 rounded-lg border border-sky-100 bg-sky-50/30 p-3">
              <div className="text-xs font-semibold text-slate-700">Chapter Loop</div>
              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  disabled={!canEdit}
                  checked={Boolean(sec.loop?.enabled)}
                  onChange={(e) =>
                    updateSec({
                      loop: {
                        enabled: e.target.checked,
                        source: sec.loop?.source || 'fixed',
                        fixedCount: sec.loop?.fixedCount ?? 1,
                        questionStableId: sec.loop?.questionStableId ?? null,
                        code: sec.loop?.code ?? '',
                        maxIterations: sec.loop?.maxIterations ?? 20,
                      },
                    })
                  }
                />
                Repeat this chapter (loop questions by iteration)
              </label>
              {sec.loop?.enabled && (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <label className="text-[11px] font-medium text-slate-600">
                      Loop source
                      <select
                        disabled={!canEdit}
                        value={sec.loop.source}
                        onChange={(e) =>
                          updateSec({ loop: { ...sec.loop!, source: e.target.value as LoopConfig['source'] } })
                        }
                        className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      >
                        <option value="fixed">Fixed number</option>
                        <option value="question">Answer of a previous question</option>
                        <option value="maOptions">Selected items of an MA question</option>
                        <option value="code">Code / function</option>
                      </select>
                    </label>
                    <label className="text-[11px] font-medium text-slate-600">
                      Max iterations
                      <input
                        type="number"
                        min={1}
                        max={500}
                        disabled={!canEdit}
                        value={sec.loop.maxIterations ?? 20}
                        onChange={(e) =>
                          updateSec({
                            loop: { ...sec.loop!, maxIterations: Number(e.target.value) || 20 },
                          })
                        }
                        className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
                      />
                    </label>
                  </div>
                  {sec.loop.source === 'fixed' && (
                    <label className="block text-[11px] font-medium text-slate-600">
                      Fixed number of iterations
                      <input
                        type="number"
                        min={1}
                        max={500}
                        disabled={!canEdit}
                        value={sec.loop.fixedCount ?? 1}
                        onChange={(e) =>
                          updateSec({ loop: { ...sec.loop!, fixedCount: Number(e.target.value) || 1 } })
                        }
                        className="mt-1 w-32 rounded border border-slate-300 px-2 py-1 text-xs"
                      />
                    </label>
                  )}
                  {(sec.loop.source === 'question' || sec.loop.source === 'maOptions') && (
                    <label className="block text-[11px] font-medium text-slate-600">
                      Source question
                      <select
                        disabled={!canEdit}
                        value={sec.loop.questionStableId || ''}
                        onChange={(e) =>
                          updateSec({
                            loop: { ...sec.loop!, questionStableId: e.target.value || null },
                          })
                        }
                        className="mt-1 w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                      >
                        <option value="">Select question...</option>
                        {allQuestions
                          .filter((q) => q.stableId !== '' && q.type !== 'NOTE')
                          .map((q) => (
                            <option key={q.stableId} value={q.stableId}>
                              {q.code}: {q.label.slice(0, 40)}
                            </option>
                          ))}
                      </select>
                    </label>
                  )}
                  {sec.loop.source === 'code' && (
                    <>
                      <CodeEditor
                        label="Loop Source Code (return array or number)"
                        value={sec.loop.code ?? ''}
                        onChange={(next) => updateSec({ loop: { ...sec.loop!, code: next } })}
                        disabled={!canEdit}
                        rows={4}
                        questions={allQuestions}
                        scriptLibrary={scriptLibrary}
                        placeholder={'// Return an array (items) or number of iterations\nreturn Q2;'}
                        helperHint="Inside this chapter use {0} for the current loop item and {index} / loopIndex in code or text piping."
                      />
                      <RandomizationPlacementWarning script={sec.loop.code} />
                    </>
                  )}
                  <p className="text-[11px] text-slate-500">
                    Inside a loop, pipe the current item with <code>{'{0}'}</code> and the 1-based loop index with{' '}
                    <code>{'{index}'}</code>. Loop data is saved as numbered iteration values and exported per iteration.
                  </p>
                </div>
              )}
            </div>
          )}

          {sectionTab === 'logic' && (
            <>
              <ValidationRulesEditor
                title="Section Validation Rules (Soft / Hard)"
                rules={sec.validationRules || []}
                canEdit={canEdit}
                supportedLanguages={supportedLanguages}
                defaultLanguage={defaultLanguage}
                questionnaireId={questionnaireId}
                questions={allQuestions}
                scriptLibrary={scriptLibrary}
                onChange={(next) => updateSec({ validationRules: next })}
              />
              <div className="border-t border-slate-100 pt-3">
                <CodeEditor
                  label="Section Validation Script (Advanced)"
                  value={sec.validationScript ?? ''}
                  onChange={(next) => updateSec({ validationScript: next || null })}
                  disabled={!canEdit}
                  rows={4}
                  questions={allQuestions}
                  scriptLibrary={scriptLibrary}
                  accentColor="purple"
                  placeholder={'// Optional section-level validation\n// error("Hard stop") or warn("Soft warning")'}
                  helperHint="Runs only on Next/Submit. Use Editor Script: Start for RandomAnswer / RandomGridChoice."
                />
                <RandomizationPlacementWarning script={sec.validationScript} />
              </div>
            </>
          )}

          {sectionTab === 'logic' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-indigo-100 bg-indigo-50/50 p-3">
                <div className="text-xs text-indigo-900">
                  Section editor scripts run when the chapter opens (Start) and finishes (End).
                </div>
                {canEdit && onValidateDefinition && (
                  <button
                    type="button"
                    onClick={() => void handleValidateCode()}
                    disabled={validatingCode}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    {validatingCode ? 'Validating...' : 'Validate'}
                  </button>
                )}
              </div>
              {secIssue && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-2.5 text-xs text-rose-800">
                  {secIssue.field}: {secIssue.message}
                  {secIssue.line ? ` (line ${secIssue.line}${secIssue.column ? `, col ${secIssue.column}` : ''})` : ''}
                </div>
              )}
              <CodeEditor
                label="Editor Script: Start (runs when section opens)"
                value={sec.startScript ?? ''}
                onChange={(next) => updateSec({ startScript: next || null })}
                disabled={!canEdit}
                rows={6}
                questions={allQuestions}
                scriptLibrary={scriptLibrary}
                samples={[
                  { label: 'Skip section if Q1=2', code: 'if (Q1 == 2) {\n  hide();\n}' },
                  { label: 'Hide question in section', code: 'if (Q1 == 1) {\n  hideQuestion("Q3");\n}' },
                  {
                    label: 'Randomize answer options (RandomAnswer)',
                    code: '// Shuffle SA/MA options; excluded codes keep their original positions\nRandomAnswer("Q1", [97, 99]);',
                  },
                  {
                    label: 'Randomize grid columns (RandomGridChoice)',
                    code: '// Shuffle Grid SA/MA columns; excluded codes keep their original positions\nRandomGridChoice("Q13", [2, 3, 6]);',
                  },
                ]}
                placeholder={'// Runs when section opens\n// Use hide() to skip section, hideQuestion("Q2"), setVar("x", 1)'}
              />
              <CodeEditor
                label="Editor Script: End (runs when section finishes)"
                value={sec.endScript ?? ''}
                onChange={(next) => updateSec({ endScript: next || null })}
                disabled={!canEdit}
                rows={6}
                questions={allQuestions}
                scriptLibrary={scriptLibrary}
                samples={[
                  { label: 'Compute & store variable', code: 'let total = Q1 + Q2;\nsetVar("sectionTotal", total);' },
                ]}
                placeholder={'// Runs when respondent finishes this section\n// Use setAnswer("Q4", val), setVar("key", val), error("...")'}
                helperHint="Runs after the respondent leaves this chapter. Use Editor Script: Start or a question Control Script for RandomAnswer / RandomGridChoice."
              />
              <RandomizationPlacementWarning script={sec.endScript} />
            </>
          )}
        </div>
      </div>
    );
  };

  const renderSectionTreeHeader = (
    sec: SectionDef,
    opts: { isChild: boolean; hiddenAncestor: boolean; hasChildren: boolean; visibleQuestionCount: number }
  ) => {
    const hidden = opts.hiddenAncestor || isSectionHiddenByLogic(sec);
    const isCollapsed = !searchActive && collapsedSections.has(sec.id);
    const selected = selectedNodeId === sec.id;
    const selectionState = getSectionSelectionState(sections, selectedSet, sec.id);
    const isMulti = selectionState === 'checked';
    const isPartial = selectionState === 'partial';
    const visibilityText = getVisibilityText(sec);
    const hasToggle = sec.questions.length > 0 || opts.hasChildren;
    return (
      <div
        key={sec.id}
        role="treeitem"
        aria-selected={selected}
        draggable={canEdit}
        onDragStart={(e) => {
          e.stopPropagation();
          setDragOver(null);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData(
            DRAG_MIME,
            JSON.stringify({ kind: 'section', sectionId: sec.id } satisfies DragPayload)
          );
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setDragOver({ kind: 'section', id: sec.id });
        }}
        onDragLeave={(e) => {
          const related = e.relatedTarget as Node | null;
          if (related && !e.currentTarget.contains(related)) {
            setDragOver((prev) =>
              prev && prev.kind === 'section' && prev.id === sec.id ? null : prev
            );
          }
        }}
        onDragEnd={() => setDragOver(null)}
        onDrop={(e) => handleDropOnSection(e, sec.id)}
        onClick={(e) => handleNodeClick(e, 'section', sec.id)}
        onContextMenu={(e) => handleNodeContextMenu(e, 'section', sec.id)}
        style={{ paddingLeft: `${opts.isChild ? 20 : 6}px` }}
        className={`group flex cursor-pointer select-none items-center gap-1 rounded-lg py-1.5 pr-1.5 text-left transition ${
          selected
            ? 'bg-indigo-600 text-white shadow-sm'
            : isMulti
              ? 'bg-indigo-50 text-indigo-900'
              : hidden
                ? 'bg-slate-50/80 text-slate-400 hover:bg-slate-100'
                : 'text-slate-700 hover:bg-slate-100'
        } ${
          dragOver?.kind === 'section' && dragOver.id === sec.id
            ? 'ring-2 ring-indigo-400 ring-offset-1'
            : ''
        }`}
      >
        <input
          type="checkbox"
          checked={isMulti}
          ref={(el) => {
            if (el) el.indeterminate = isPartial;
          }}
          disabled={!canEdit}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => toggleNodeChecked(e, sec.id)}
          aria-label={`Select chapter ${sec.title}`}
          aria-checked={isPartial ? 'mixed' : isMulti}
          title={isPartial ? 'Partially selected for bulk actions' : 'Select for bulk actions'}
          className="h-3.5 w-3.5 shrink-0 cursor-pointer rounded accent-indigo-600 disabled:cursor-not-allowed"
        />
        {hasToggle ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              toggleCollapsedSection(sec.id);
            }}
            title={isCollapsed ? 'Expand' : 'Collapse'}
            className={`shrink-0 rounded p-0.5 ${
              selected ? 'text-indigo-100 hover:bg-indigo-500' : 'text-slate-400 hover:bg-slate-200 hover:text-slate-700'
            }`}
          >
            {isCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        ) : (
          <span className="w-[18px] shrink-0" />
        )}
        <FolderKanban className={`h-3.5 w-3.5 shrink-0 ${selected ? 'text-indigo-100' : hidden ? 'text-slate-400' : 'text-indigo-500'}`} />
        <span className={`min-w-0 flex-1 truncate text-xs font-semibold ${hidden ? 'italic' : ''}`}>{sec.title}</span>
        <span
          className={`shrink-0 rounded px-1 text-[10px] font-semibold ${
            selected ? 'bg-indigo-500 text-indigo-50' : 'bg-white text-slate-500 ring-1 ring-slate-200'
          }`}
          title={searchActive ? `${opts.visibleQuestionCount} matching / ${sec.questions.length} total` : undefined}
        >
          {searchActive ? `${opts.visibleQuestionCount}/${sec.questions.length}` : sec.questions.length}
        </span>
        {renderChapterBadges(sec, selected)}
        {hidden && visibilityText && (
          <span className="sr-only">{visibilityText}</span>
        )}
      </div>
    );
  };

  const renderQuestionTreeRow = (
    q: QuestionDef,
    section: SectionDef,
    opts: { muted: boolean; depth: number }
  ) => {
    const meta = QUESTION_TYPE_META[q.type];
    const TypeIcon = meta?.icon || Type;
    const selected = selectedNodeId === q.stableId;
    const isMulti = selectedSet.has(q.stableId);
    const issue = findQuestionIssue(q);
    const legacyCondition = Boolean(
      q.condition?.questionStableId ||
        (q.conditionGroup?.rules && q.conditionGroup.rules.length > 0) ||
        q.controlScript?.trim()
    );
    const hasVal = questionHasValidation(q);
    const hasScript = questionHasScript(q);
    const hasWarn = flowWarnings.some((w) => w.questionStableId === q.stableId);
    const muted = opts.muted || isSectionHiddenByLogic(section);
    return (
      <div
        key={q.stableId}
        role="treeitem"
        aria-selected={selected}
        draggable={canEdit}
        onDragStart={(e) => {
          e.stopPropagation();
          setDragOver(null);
          e.dataTransfer.effectAllowed = 'move';
          const checkedQuestions = summarizeTreeSelection(sections, multiSelected).selectedQuestionIds;
          const ids =
            checkedQuestions.includes(q.stableId) && checkedQuestions.length > 1
              ? checkedQuestions
              : [q.stableId];
          e.dataTransfer.setData(
            DRAG_MIME,
            JSON.stringify({
              kind: 'question',
              stableId: q.stableId,
              sectionId: section.id,
              stableIds: ids,
            } satisfies DragPayload)
          );
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
          const rect = e.currentTarget.getBoundingClientRect();
          const position = e.clientY > rect.top + rect.height / 2 ? 'after' : 'before';
          setDragOver({ kind: 'question', id: q.stableId, position });
        }}
        onDragLeave={(e) => {
          const related = e.relatedTarget as Node | null;
          if (related && !e.currentTarget.contains(related)) {
            setDragOver((prev) =>
              prev && prev.kind === 'question' && prev.id === q.stableId ? null : prev
            );
          }
        }}
        onDragEnd={() => setDragOver(null)}
        onDrop={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const position = e.clientY > rect.top + rect.height / 2 ? 'after' : 'before';
          handleDropOnQuestion(e, section.id, q.stableId, position);
        }}
        onClick={(e) => handleNodeClick(e, 'question', q.stableId, section.id)}
        onContextMenu={(e) => handleNodeContextMenu(e, 'question', q.stableId, section.id)}
        style={{ paddingLeft: `${opts.depth * 14 + 14}px` }}
        className={`group relative flex cursor-pointer select-none items-center gap-1.5 rounded-lg py-1.5 pr-1.5 text-left transition ${
          selected
            ? 'bg-indigo-50 text-indigo-900 ring-1 ring-indigo-200'
            : isMulti
              ? 'bg-indigo-50/60 text-indigo-900'
              : muted
                ? 'text-slate-400 opacity-70 hover:bg-slate-100'
                : 'text-slate-700 hover:bg-slate-100'
        } ${
          dragOver?.kind === 'question' && dragOver.id === q.stableId
            ? 'bg-indigo-50/80 ring-1 ring-indigo-300'
            : ''
        }`}
      >
        <input
          type="checkbox"
          checked={isMulti}
          disabled={!canEdit}
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => toggleNodeChecked(e, q.stableId)}
          aria-label={`Select question ${q.code}`}
          title="Select for bulk actions"
          className="h-3.5 w-3.5 shrink-0 cursor-pointer rounded accent-indigo-600 disabled:cursor-not-allowed"
        />
        <span
          title={meta?.label || q.type}
          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded ${
            selected
              ? 'bg-white text-indigo-600'
              : issue
                ? 'bg-rose-50 text-rose-600'
                : 'bg-slate-100 text-slate-500'
          }`}
        >
          <TypeIcon className="h-3 w-3" />
        </span>
        {issue && (
          <span title={issue.message} className="shrink-0 text-rose-500">
            <ShieldAlert className="h-3.5 w-3.5" />
          </span>
        )}
        <span className={`shrink-0 rounded px-1 py-0.5 font-mono text-[10px] font-semibold ${selected ? 'bg-white text-indigo-700' : 'bg-slate-100 text-slate-600'}`}>
          {q.code}
        </span>
        <span className="min-w-0 flex-1 truncate text-xs">{q.label || 'Untitled question'}</span>
        {q.hidden && (
          <span title="Hidden question" aria-label="Hidden" className="shrink-0 text-slate-400">
            <EyeOff className="h-3 w-3" />
          </span>
        )}
        {q.required && q.type !== 'NOTE' && <span className="shrink-0 text-[11px] font-bold text-rose-500">*</span>}
        {legacyCondition && (
          <span title="Has show/hide logic" className="shrink-0 text-amber-600">
            <Code2 className="h-3 w-3" />
          </span>
        )}
        {hasVal && (
          <span title="Has validation" className="shrink-0 text-purple-600">
            <ShieldCheck className="h-3 w-3" />
          </span>
        )}
        {hasScript && (
          <span title="Has script" className="shrink-0 text-sky-600">
            <Braces className="h-3 w-3" />
          </span>
        )}
        {hasWarn && (
          <span title="Out-of-order flow reference" className="shrink-0 text-amber-500">
            <AlertTriangle className="h-3 w-3" />
          </span>
        )}
        {dragOver?.kind === 'question' && dragOver.id === q.stableId && (
          <span
            aria-hidden="true"
            className={`pointer-events-none absolute left-1 right-1 h-0.5 rounded-full bg-indigo-500 ${
              dragOver.position === 'after' ? 'bottom-0' : 'top-0'
            }`}
          />
        )}
      </div>
    );
  };

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isEditable = Boolean(
        target &&
          (target.tagName === 'INPUT' ||
            target.tagName === 'TEXTAREA' ||
            target.tagName === 'SELECT' ||
            target.isContentEditable)
      );
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (canEdit && !saving) onSaveDraft();
        return;
      }
      if (deleteConfirm || moveToModal || pendingMove) {
        if (e.key === 'Escape') {
          setDeleteConfirm(null);
          setMoveToModal(null);
          setPendingMove(null);
        }
        return;
      }
      if (isEditable) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((mod && e.key.toLowerCase() === 'y') || (mod && e.shiftKey && e.key.toLowerCase() === 'z')) {
        e.preventDefault();
        handleRedo();
      } else if (mod && e.key.toLowerCase() === 'c') {
        if (multiSelected.length > 0 || selectedQuestionId || currentSection) {
          e.preventDefault();
          copySelection();
        }
      } else if (mod && e.key.toLowerCase() === 'v') {
        if (clipboard) {
          e.preventDefault();
          pasteClipboard();
        }
      } else if (e.key === 'Delete') {
        if (selectedQuestionId || currentSection) {
          e.preventDefault();
          deleteSelectedNodes();
        }
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  });

  useEffect(() => {
    setUndoStack([]);
    setRedoStack([]);
    lastHistoryRef.current = null;
  }, [questionnaireId]);

  const startTreeResize = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = treeWidth;
    const onMove = (ev: MouseEvent) => {
      setTreeWidth(Math.max(220, Math.min(520, startWidth + ev.clientX - startX)));
    };
    const onUp = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const getVisibilityText = (sec: SectionDef) =>
    describeSectionVisibility(sec, allQuestions) ||
    (sec.condition?.questionStableId ? 'Show/Hide condition' : '') ||
    (sec.conditionGroup?.rules?.length ? 'Show/Hide conditions' : '') ||
    (sec.visibilityScript?.trim() ? `Show/Hide code: ${sec.visibilityScript.trim()}` : '');

  const isSectionHiddenByLogic = (sec: SectionDef) => Boolean(getVisibilityText(sec));

  const findQuestionIssue = (q: QuestionDef) =>
    validationIssues.find(
      (i) =>
        i.questionStableId === q.stableId ||
        (i.questionCode && i.questionCode.toLowerCase() === q.code.toLowerCase())
    );

  const findSectionIssue = (sec: SectionDef) =>
    validationIssues.find((i) => i.sectionId === sec.id || (i.sectionTitle && i.sectionTitle === sec.title));

  const questionHasLogic = (q: QuestionDef) =>
    Boolean(
      q.condition?.questionStableId ||
        (q.conditionGroup?.rules && q.conditionGroup.rules.length > 0) ||
        q.controlScript?.trim()
    );

  const questionHasScript = (q: QuestionDef) => Boolean(q.controlScript?.trim() || q.validation?.customScript?.trim());

  const questionHasValidation = (q: QuestionDef) =>
    Boolean(
      q.validation?.customScript?.trim() ||
        (q.validation?.rules && q.validation.rules.length > 0) ||
        q.validation?.min != null ||
        q.validation?.max != null ||
        q.validation?.minLength != null ||
        q.validation?.maxLength != null ||
        q.validation?.pattern
    );

  const renderChapterBadges = (sec: SectionDef, active: boolean) => {
    const hasSecWarn = flowWarnings.some((w) => w.sectionId === sec.id);
    const issue = findSectionIssue(sec);
    const hasSecLogic = Boolean(
      sec.startScript?.trim() ||
        sec.endScript?.trim() ||
        sec.validationScript?.trim() ||
        (sec.validationRules && sec.validationRules.length > 0)
    );
    const visibilityRuleText = getVisibilityText(sec);
    const hasVisibilityRule = Boolean(visibilityRuleText);
    return (
      <>
        {issue && (
          <span title={issue.message} className="inline-flex shrink-0 items-center text-rose-500">
            <ShieldAlert className="h-3 w-3" />
          </span>
        )}
        {hasSecLogic && (
          <span
            title="Has section scripts / validation"
            className={`shrink-0 rounded px-1 text-[10px] font-bold ${
              active ? 'bg-indigo-500 text-white' : 'bg-amber-100 text-amber-800'
            }`}
          >
            fx
          </span>
        )}
        {sec.loop?.enabled && (
          <span title="Loop chapter" className={active ? 'text-indigo-100' : 'text-sky-600'}>
            <Repeat className="h-3 w-3" />
          </span>
        )}
        {hasVisibilityRule && (
          <span
            title={'Show/Hide rule: ' + visibilityRuleText}
            className={`inline-flex shrink-0 items-center rounded px-1 py-0.5 ${
              active ? 'bg-indigo-500 text-indigo-50' : 'bg-violet-100 text-violet-700'
            }`}
          >
            <EyeOff className="h-3 w-3" />
          </span>
        )}
        {hasSecWarn && (
          <span title="Out-of-order flow reference">
            <AlertTriangle className="h-3 w-3 shrink-0 text-amber-500" />
          </span>
        )}
      </>
    );
  };

  const selectedNodeId = selectedQuestionId || currentSection?.id || null;
  const selectedSet = useMemo(() => new Set(multiSelected), [multiSelected]);
  const selectedSummary = useMemo(
    () => summarizeTreeSelection(sections, multiSelected),
    [sections, multiSelected]
  );
  const selectedQuestionIds = selectedSummary.selectedQuestionIds;
  const selectedSectionIds = selectedSummary.selectedSectionIds;
  const selectedSubSectionIds = selectedSummary.selectedSubSectionIds;
  const selectedTreeCount = selectedQuestionIds.length + selectedSectionIds.length;
  const deleteConfirmQuestion =
    deleteConfirm && deleteConfirm.questionIds.length === 1
      ? allQuestions.find((q) => q.stableId === deleteConfirm.questionIds[0]) || null
      : null;
  const deleteConfirmMessage = deleteConfirm
    ? deleteConfirm.questionIds.length === 1
      ? `Are you sure you want to delete question ${deleteConfirmQuestion?.code || ''}?`
      : `Are you sure you want to delete ${deleteConfirm.questionIds.length} questions?`
    : '';
  const moveSelectedQuestionsTo = (targetSectionId: string) => {
    if (selectedQuestionIds.length > 0) moveQuestionsToSection(selectedQuestionIds, targetSectionId);
  };
  const moveSelectedSubSectionsTo = (targetRootId: string) => {
    if (selectedSubSectionIds.length > 0) moveSubSectionsToChapter(selectedSubSectionIds, targetRootId);
  };
  const selectedQMoveState = selectedQuestion
    ? (() => {
        const loc = locateQuestion(sections, selectedQuestion.stableId);
        if (!loc) return { canUp: false, canDown: false };
        const sec = sections[loc.sectionIndex];
        return { canUp: loc.questionIndex > 0, canDown: loc.questionIndex < sec.questions.length - 1 };
      })()
    : null;
  const currentSectionMoveState = currentSection ? getSectionMoveState(currentSection.id) : null;
  const canDeleteSelection =
    canEdit &&
    (selectedQuestionIds.length > 0 ||
      selectedSectionIds.length > 0 ||
      Boolean(selectedQuestionId) ||
      (Boolean(currentSection) && sections.length > 1));
  const canMoveUp = selectedQuestion
    ? Boolean(selectedQMoveState?.canUp)
    : Boolean(currentSectionMoveState?.canUp);
  const canMoveDown = selectedQuestion
    ? Boolean(selectedQMoveState?.canDown)
    : Boolean(currentSectionMoveState?.canDown);
  const moveSelected = (direction: -1 | 1) => {
    if (selectedQuestion) moveQuestionBy(selectedQuestion.stableId, direction);
    else if (currentSection) moveSection(currentSection.id, direction);
  };

  const filteredTypeGroups = QUESTION_TYPE_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => {
      const q = addMenuSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        item.label.toLowerCase().includes(q) ||
        item.type.toLowerCase().includes(q) ||
        group.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q)
      );
    }),
  })).filter((group) => group.items.length > 0);

  if (previewMode) {
    const previewDevices: Array<{
      id: PreviewDevice;
      label: string;
      icon: LucideIcon;
      hint: string;
    }> = [
      { id: 'phone', label: 'Phone', icon: Smartphone, hint: 'Phone width (approx. 430px)' },
      { id: 'tablet', label: 'Tablet', icon: Tablet, hint: 'Tablet width (approx. 820px)' },
      { id: 'web', label: 'Web', icon: Monitor, hint: 'Desktop / web width' },
    ];
    const activePreviewDevice =
      previewDevices.find((device) => device.id === previewDevice) || previewDevices[0];
    const previewFrameClass =
      previewDevice === 'phone'
        ? 'max-w-[430px] rounded-[2rem] border-[10px] border-slate-900 bg-white shadow-2xl'
        : previewDevice === 'tablet'
          ? 'max-w-[820px] rounded-[1.75rem] border-[12px] border-slate-900 bg-white shadow-2xl'
          : 'max-w-6xl rounded-xl border border-slate-300 bg-white shadow-xl';
    const previewTemplate: ResolvedTemplate | null = template
      ? { ...template, model: getModelForPreview(template.model, previewDevice) }
      : null;
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
          <div>
            <div className="text-sm font-semibold text-slate-800">
              Preview — {activePreviewDevice.label.toLowerCase()} view
            </div>
            <div className="text-xs text-slate-500">
              Interactive respondent experience. Submissions are not saved.
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Preview screen size"
              className="inline-flex items-center gap-0.5 rounded-lg border border-slate-200 bg-slate-50 p-0.5"
            >
              {previewDevices.map((device) => {
                const Icon = device.icon;
                const active = device.id === previewDevice;
                return (
                  <button
                    key={device.id}
                    type="button"
                    onClick={() => setPreviewDevice(device.id)}
                    aria-pressed={active}
                    title={device.hint}
                    className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                      active
                        ? 'bg-white text-indigo-700 shadow-sm ring-1 ring-slate-200'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {device.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => setPreviewMode(false)}
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              {t('builder.backToEditor')}
            </button>
          </div>
        </div>
        <div className="flex justify-center rounded-2xl bg-slate-100 p-4 lg:p-8">
          <div className={`w-full overflow-hidden transition-all ${previewFrameClass}`}>
            {previewDevice === 'web' ? (
              <div className="flex items-center gap-2 border-b border-slate-200 bg-slate-100 px-4 py-2">
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-rose-400" />
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-400" />
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
                </span>
                <div className="mx-auto flex max-w-md flex-1 items-center justify-center rounded-md border border-slate-200 bg-white px-3 py-1 text-[10px] font-medium text-slate-500">
                  Preview — respondent view
                </div>
                <span className="w-12" />
              </div>
            ) : (
              <div className="flex items-center justify-between bg-slate-900 px-4 py-1.5 text-[10px] font-medium text-slate-300">
                <span>9:41</span>
                <span className="rounded bg-slate-800 px-2 py-0.5">
                  {previewDevice === 'tablet' ? 'Tablet preview' : 'Preview'}
                </span>
                <span>100%</span>
              </div>
            )}
            <div className="survey-light">
              <div
                data-sv-preview-device={previewDevice}
                className={`overflow-y-auto ${
                  previewDevice === 'web'
                    ? 'max-h-[82vh] bg-slate-50 px-4 py-6 sm:px-8'
                    : previewDevice === 'tablet'
                      ? 'max-h-[80vh] bg-slate-50 px-4 py-5'
                      : 'max-h-[78vh]'
                }`}
              >
                <SurveyRenderer
                  title={title}
                  description={description}
                  definition={definition}
                  scriptLibrary={scriptLibrary}
                  template={previewTemplate}
                  thankYouMessage={thankYouMessage}
                  redirectUrl={redirectUrl}
                  previewMode
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const renderTreePanel = (inDrawer: boolean) => (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div className="space-y-2 border-b border-slate-200 p-2.5">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex min-w-0 items-center gap-1.5 text-xs font-semibold text-slate-600">
            <List className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
            <span className="truncate">Tree List</span>
            <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-500">
              {sections.length} / {allQuestions.length}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={() => setCollapsedSections(new Set())}
              title="Expand all"
              className="rounded px-1.5 py-1 text-[10px] font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            >
              Expand all
            </button>
            <button
              type="button"
              onClick={() =>
                setCollapsedSections(
                  new Set(chapterTree.flatMap((node) => [node.section.id, ...node.children.map((c) => c.section.id)]))
                )
              }
              title="Collapse all"
              className="rounded px-1.5 py-1 text-[10px] font-semibold text-slate-500 hover:bg-slate-100 hover:text-slate-800"
            >
              Collapse all
            </button>
            {inDrawer && (
              <button
                type="button"
                onClick={() => setTreeDrawerOpen(false)}
                title="Close tree"
                className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search sections, questions, variables..."
            className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-7 text-xs text-slate-700 focus:border-indigo-400 focus:bg-white focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              title="Clear search"
              className="absolute right-2 top-1.5 rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-700"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {selectedTreeCount > 0 && (
        <div className="space-y-1.5 border-b border-indigo-100 bg-indigo-50/70 px-2.5 py-2 text-[11px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-indigo-900">
              {selectedTreeCount} checked
            </span>
            <div className="flex items-center gap-1">
              {selectedQuestionIds.length > 0 && (
                <button
                  type="button"
                  disabled={!canEdit}
                  onClick={() => openMoveToModal(selectedQuestionIds)}
                  title="Move checked questions to another chapter or sub-chapter"
                  className="inline-flex items-center gap-1 rounded-md border border-indigo-200 bg-white px-2 py-1 font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-40"
                >
                  <FolderKanban className="h-3 w-3" />
                  Move to...
                </button>
              )}
              <button
                type="button"
                disabled={!canEdit || !canDeleteSelection}
                onClick={deleteSelectedNodes}
                title="Delete all checked chapters / questions"
                className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-white px-2 py-1 font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-40"
              >
                <Trash2 className="h-3 w-3" />
                Delete checked
              </button>
            </div>
          </div>
          {selectedQuestionIds.length > 0 && (
            <select
              aria-label="Move checked questions to chapter"
              value=""
              disabled={!canEdit}
              onChange={(e) => {
                if (e.target.value) moveSelectedQuestionsTo(e.target.value);
              }}
              className="w-full rounded-md border border-indigo-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 disabled:opacity-50"
            >
              <option value="">
                Move {selectedQuestionIds.length} question{selectedQuestionIds.length === 1 ? '' : 's'} to chapter…
              </option>
              {chapterTree.map((node) => (
                <optgroup key={node.section.id} label={node.section.title}>
                  <option value={node.section.id}>{node.section.title} (chapter)</option>
                  {node.children.map((child) => (
                    <option key={child.section.id} value={child.section.id}>
                      ↳ {child.section.title}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          )}
          {selectedSubSectionIds.length > 0 && (
            <select
              aria-label="Move checked sub-chapters to chapter"
              value=""
              disabled={!canEdit}
              onChange={(e) => {
                if (e.target.value) moveSelectedSubSectionsTo(e.target.value);
              }}
              className="w-full rounded-md border border-indigo-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 disabled:opacity-50"
            >
              <option value="">
                Move {selectedSubSectionIds.length} sub-chapter{selectedSubSectionIds.length === 1 ? '' : 's'} to chapter…
              </option>
              {chapterTree.map((node) => (
                <option key={node.section.id} value={node.section.id}>
                  {node.section.title}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      <div
        role="tree"
        aria-label="Survey structure"
        tabIndex={0}
        onKeyDown={handleTreeKeyDown}
        onContextMenu={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          setContextMenu({
            x: Math.max(8, Math.min(e.clientX, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 232)),
            y: Math.max(8, Math.min(e.clientY, (typeof window !== 'undefined' ? window.innerHeight : 800) - 360)),
            kind: 'empty',
          });
        }}
        className="flex-1 space-y-1 overflow-y-auto p-1.5 focus:outline-none"
      >
        {visibleTree.length === 0 ? (
          <div className="m-2 rounded-xl border border-dashed border-slate-300 p-5 text-center text-xs text-slate-500">
            {searchQuery.trim()
              ? 'No sections or questions match your search.'
              : 'No chapters yet. Use "+ Add Section" to create the first chapter.'}
          </div>
        ) : (
          visibleTree.map((row) => {
            const rootCollapsed = !searchActive && collapsedSections.has(row.section.id);
            const rootHidden = isSectionHiddenByLogic(row.section);
            return (
              <div key={row.section.id} className="space-y-0.5">
                {renderSectionTreeHeader(row.section, {
                  isChild: false,
                  hiddenAncestor: false,
                  hasChildren: row.children.length > 0,
                  visibleQuestionCount: row.questions.length,
                })}
                {!rootCollapsed && (
                  <>
                    {row.questions.map((q) =>
                      renderQuestionTreeRow(q, row.section, { muted: rootHidden, depth: 1 })
                    )}
                    {row.children.map((child) => {
                      const childCollapsed = !searchActive && collapsedSections.has(child.section.id);
                      return (
                        <div key={child.section.id} className="space-y-0.5">
                          {renderSectionTreeHeader(child.section, {
                            isChild: true,
                            hiddenAncestor: rootHidden,
                            hasChildren: false,
                            visibleQuestionCount: child.questions.length,
                          })}
                          {!childCollapsed &&
                            child.questions.map((q) =>
                              renderQuestionTreeRow(q, child.section, {
                                muted: rootHidden,
                                depth: 2,
                              })
                            )}
                        </div>
                      );
                    })}
                  </>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="border-t border-slate-100 bg-slate-50/60 px-3 py-2 text-[10px] leading-relaxed text-slate-500">
        Check row boxes for bulk delete / move. Ctrl/Shift-click also multi-selects. Drag to reorder. Right-click for actions. Arrow keys navigate.
      </div>
    </div>
  );
  return (
    <div className="space-y-3">
      {flowWarnings.length > 0 && (
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 space-y-1">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            Flow Order Warning ({flowWarnings.length} out-of-order reference
            {flowWarnings.length > 1 ? 's' : ''})
          </div>
          <ul className="list-disc pl-6 space-y-0.5 text-amber-800">
            {flowWarnings.slice(0, 6).map((w, i) => (
              <li key={i}>{w.message}</li>
            ))}
            {flowWarnings.length > 6 && <li>...and {flowWarnings.length - 6} more warning(s).</li>}
          </ul>
        </div>
      )}

      {validationIssues.length > 0 && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 p-3 text-xs text-rose-900 space-y-1">
          <div className="font-semibold">
            Code Validation Failed ({validationIssues.length} issue{validationIssues.length > 1 ? 's' : ''}) — fix before saving/publishing
          </div>
          <ul className="list-disc space-y-0.5 pl-6">
            {validationIssues.slice(0, 12).map((issue, i) => (
              <li key={i}>
                {issue.sectionTitle || issue.sectionId || 'Survey'}
                {issue.questionCode ? ` / ${issue.questionCode}` : ''}
                {' — '}
                {issue.message}
                {issue.line ? ` (line ${issue.line}${issue.column ? `, col ${issue.column}` : ''})` : ''}
              </li>
            ))}
            {validationIssues.length > 12 && <li>…and {validationIssues.length - 12} more</li>}
          </ul>
        </div>
      )}

      {/* Top bar */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              onClick={() => setTreeDrawerOpen(true)}
              className="rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50 lg:hidden"
              title="Open tree list"
            >
              <Menu className="h-4 w-4" />
            </button>
            <div className="min-w-0">
              <div className="flex items-center gap-1 text-[11px] font-medium text-slate-500">
                <FolderKanban className="h-3.5 w-3.5 text-indigo-500" />
                <span className="truncate">{projectName || 'Project'}</span>
                <ChevronRight className="h-3 w-3" />
                <span>Questionnaire Builder</span>
              </div>
              <div className="flex items-center gap-2">
                <h2 className="truncate text-base font-bold text-slate-900">{title}</h2>
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    saving
                      ? 'bg-sky-50 text-sky-700'
                      : isDirty
                        ? 'bg-amber-50 text-amber-800'
                        : 'bg-emerald-50 text-emerald-700'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      saving ? 'bg-sky-500' : isDirty ? 'bg-amber-500' : 'bg-emerald-500'
                    }`}
                  />
                  {saving ? t('builder.saving') : isDirty ? 'Unsaved changes' : 'All changes saved'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <div className="mr-1 flex items-center rounded-lg border border-slate-200 bg-slate-50 p-0.5">
              <button
                type="button"
                onClick={handleUndo}
                disabled={undoStack.length === 0}
                title="Undo (Ctrl+Z)"
                className="rounded-md p-1.5 text-slate-600 hover:bg-white hover:text-indigo-700 disabled:opacity-30"
              >
                <Undo2 className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={redoStack.length === 0}
                title="Redo (Ctrl+Shift+Z)"
                className="rounded-md p-1.5 text-slate-600 hover:bg-white hover:text-indigo-700 disabled:opacity-30"
              >
                <Redo2 className="h-4 w-4" />
              </button>
            </div>
            {canEdit && onValidateDefinition && (
              <button
                type="button"
                onClick={() => void handleValidateCode()}
                disabled={validatingCode}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
                {validatingCode ? 'Validating...' : 'Validate'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setPreviewMode(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Eye className="h-3.5 w-3.5" />
              Preview
            </button>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              title="Survey language, scoring and translation settings"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Settings className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Settings</span>
            </button>
            {canEdit && (
              <>
                <button
                  type="button"
                  onClick={onSaveDraft}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? t('builder.saving') : isDirty ? 'Save' : 'Saved'}
                </button>
                <button
                  type="button"
                  onClick={onOpenPublish}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <Rocket className="h-3.5 w-3.5" />
                  {t('builder.publish')}
                </button>
              </>
            )}
          </div>
        </div>

        {/* Toolbar */}
        <div className="flex flex-wrap items-center gap-1.5 bg-slate-50/70 px-3 py-2">
          <button
            ref={addButtonRef}
            type="button"
            disabled={!canEdit || sections.length === 0}
            onClick={() => {
              if (addMenuOpen) setAddMenuOpen(false);
              else openAddQuestionMenu();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Question
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!canEdit}
            onClick={() => addSection(selectedQuestionSection?.id || currentSection?.id)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Section
          </button>
          <span className="mx-1 h-5 w-px bg-slate-200" />
          <button
            type="button"
            disabled={!canEdit || (multiSelected.length === 0 && !selectedQuestionId && !currentSection)}
            onClick={copySelection}
            title="Copy selection (Ctrl+C)"
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-white hover:text-slate-900 disabled:opacity-40"
          >
            <Copy className="h-3.5 w-3.5" />
            Copy
          </button>
          <button
            type="button"
            disabled={!canEdit || !clipboard}
            onClick={pasteClipboard}
            title="Paste (Ctrl+V)"
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-white hover:text-slate-900 disabled:opacity-40"
          >
            <Clipboard className="h-3.5 w-3.5" />
            Paste
          </button>
          <button
            type="button"
            disabled={!canDeleteSelection}
            onClick={deleteSelectedNodes}
            title="Delete selection (Delete)"
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Delete
          </button>
          <button
            type="button"
            disabled={!canEdit || !selectedNodeId || !canMoveUp}
            onClick={() => moveSelected(-1)}
            title="Move Up"
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-white hover:text-slate-900 disabled:opacity-40"
          >
            <ArrowUp className="h-3.5 w-3.5" />
            Move Up
          </button>
          <button
            type="button"
            disabled={!canEdit || !selectedNodeId || !canMoveDown}
            onClick={() => moveSelected(1)}
            title="Move Down"
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-white hover:text-slate-900 disabled:opacity-40"
          >
            <ArrowDown className="h-3.5 w-3.5" />
            Move Down
          </button>
          <button
            type="button"
            disabled={
              !canEdit ||
              (selectedQuestionIds.length === 0 && !selectedQuestionId)
            }
            onClick={() =>
              openMoveToModal(
                selectedQuestionIds.length > 0
                  ? selectedQuestionIds
                  : selectedQuestionId
                    ? [selectedQuestionId]
                    : []
              )
            }
            title="Move question(s) to another chapter or sub-chapter"
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-white hover:text-slate-900 disabled:opacity-40"
          >
            <FolderKanban className="h-3.5 w-3.5" />
            Move to...
          </button>
          <button
            type="button"
            disabled={!canEdit || !selectedNodeId}
            onClick={duplicateSelection}
            title="Duplicate selection"
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-slate-600 hover:bg-white hover:text-slate-900 disabled:opacity-40"
          >
            <FileText className="h-3.5 w-3.5" />
            Duplicate
          </button>

          <div className="ml-auto flex items-center gap-2 text-xs">
            <span className="inline-flex items-center gap-1 text-slate-500">
              <Globe className="h-3.5 w-3.5 text-indigo-500" />
              <span className="hidden md:inline">Editing:</span>
            </span>
            <select
              value={editLang}
              onChange={(e) => setEditLang(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-700"
            >
              <option value="default">{t('builder.defaultText')}</option>
              {LANGUAGES.filter((l) => supportedLanguages.includes(l.code) && l.code !== 'en').map((l) => (
                <option key={l.code} value={l.code}>
                  {l.nativeName}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      {/* Add Question dropdown */}
      {addMenuOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setAddMenuOpen(false)} />
          <div
            className="fixed z-50 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl"
            style={{ left: addMenuPos.x, top: addMenuPos.y }}
          >
            <div className="border-b border-slate-100 p-2">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-400" />
                <input
                  autoFocus
                  type="text"
                  value={addMenuSearch}
                  onChange={(e) => setAddMenuSearch(e.target.value)}
                  placeholder="Search question types..."
                  className="w-full rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-2 text-xs text-slate-700 focus:border-indigo-400 focus:outline-none"
                />
              </div>
            </div>
            <div className="max-h-[420px] overflow-y-auto p-1.5">
              {filteredTypeGroups.length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-500">No question types match.</div>
              ) : (
                filteredTypeGroups.map((group) => (
                  <div key={group.label} className="mb-1.5">
                    <div className="px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      {group.label}
                    </div>
                    {group.items.map((item) => {
                      const Icon = item.icon;
                      return (
                        <button
                          key={item.type}
                          type="button"
                          disabled={!canEdit}
                          onClick={() => addQuestion(item.type)}
                          className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-indigo-50 disabled:opacity-50"
                        >
                          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
                            <Icon className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0">
                            <span className="block truncate text-xs font-semibold text-slate-800">
                              {item.label}
                            </span>
                            <span className="block truncate text-[10px] text-slate-500">
                              {item.description}
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}
      {/* Main workspace */}
      <div className="flex h-[calc(100vh-260px)] min-h-[560px] items-stretch overflow-hidden rounded-xl border border-slate-200 bg-slate-100/70">
        <aside
          className="hidden shrink-0 overflow-hidden border-r border-slate-200 bg-white lg:flex"
          style={{ width: treeWidth }}
        >
          {renderTreePanel(false)}
        </aside>
        <div
          role="separator"
          aria-orientation="vertical"
          title="Resize tree panel"
          onMouseDown={startTreeResize}
          className="hidden w-1.5 shrink-0 cursor-col-resize items-center justify-center bg-slate-100 hover:bg-indigo-100 lg:flex"
        >
          <span className="h-10 w-0.5 rounded-full bg-slate-300" />
        </div>
        <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-white">
          {selectedQuestion ? (
            renderQuestionProperties(selectedQuestion)
          ) : currentSection ? (
            renderSectionProperties(currentSection)
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-sm text-slate-500">
              <FolderKanban className="h-8 w-8 text-slate-300" />
              <div className="font-semibold text-slate-700">No section selected</div>
              <div className="max-w-sm text-xs">
                Use &quot;+ Add Section&quot; in the toolbar to start building your questionnaire.
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Mobile tree drawer */}
      {treeDrawerOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setTreeDrawerOpen(false)} />
          <div className="absolute inset-y-0 left-0 flex w-[86vw] max-w-sm overflow-hidden bg-white shadow-2xl">
            {renderTreePanel(true)}
          </div>
        </div>
      )}

      {/* Right-click context menu */}
      {contextMenu && (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setContextMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault();
              setContextMenu(null);
            }}
          />
          <div
            className="fixed z-50 w-56 overflow-hidden rounded-xl border border-slate-200 bg-white p-1 text-xs shadow-2xl"
            style={{ left: contextMenu.x, top: contextMenu.y }}
          >
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => {
                const menu = contextMenu;
                setContextMenu(null);
                const sectionId =
                  menu.kind === 'section'
                    ? menu.id
                    : menu.kind === 'question'
                      ? menu.sectionId
                      : selectedQuestionSection?.id || currentSection?.id;
                openAddQuestionMenu({
                  sectionId,
                  afterStableId: menu.kind === 'question' ? menu.id ?? null : null,
                  x: menu.x,
                  y: menu.y,
                });
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-medium text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              Add question
            </button>
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => {
                const menu = contextMenu;
                setContextMenu(null);
                addSection(
                  menu.kind === 'question' ? menu.sectionId : menu.kind === 'section' ? menu.id : currentSection?.id
                );
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-medium text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-40"
            >
              <FolderKanban className="h-3.5 w-3.5" />
              Add section
            </button>
            {contextMenu.kind === 'section' &&
              contextMenu.id &&
              getSectionMoveState(contextMenu.id).isRoot && (
                <button
                  type="button"
                  disabled={!canEdit}
                  onClick={() => {
                    const id = contextMenu.id!;
                    setContextMenu(null);
                    addSubSection(id);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-medium text-slate-700 hover:bg-indigo-50 hover:text-indigo-700 disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add sub-chapter
                </button>
              )}
            <div className="my-1 h-px bg-slate-100" />
            <button
              type="button"
              disabled={!canEdit || !selectedNodeId}
              onClick={() => {
                setContextMenu(null);
                duplicateSelection();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              <FileText className="h-3.5 w-3.5" />
              Duplicate
            </button>
            <button
              type="button"
              disabled={!canEdit}
              onClick={() => {
                setContextMenu(null);
                copySelection();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy
            </button>
            <button
              type="button"
              disabled={!canEdit || !clipboard}
              onClick={() => {
                setContextMenu(null);
                pasteClipboard();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              <Clipboard className="h-3.5 w-3.5" />
              Paste
            </button>
            <button
              type="button"
              disabled={!canDeleteSelection}
              onClick={() => {
                setContextMenu(null);
                deleteSelectedNodes();
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
            <div className="my-1 h-px bg-slate-100" />
            <button
              type="button"
              disabled={
                !canEdit ||
                contextMenu.kind === 'empty' ||
                !contextMenu.id ||
                (contextMenu.kind === 'question' ? !selectedQMoveState?.canUp : !getSectionMoveState(contextMenu.id).canUp)
              }
              onClick={() => {
                const menu = contextMenu;
                setContextMenu(null);
                if (menu.kind === 'question' && menu.id) moveQuestionBy(menu.id, -1);
                else if (menu.kind === 'section' && menu.id) moveSection(menu.id, -1);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              <ArrowUp className="h-3.5 w-3.5" />
              Move Up
            </button>
            <button
              type="button"
              disabled={
                !canEdit ||
                contextMenu.kind === 'empty' ||
                !contextMenu.id ||
                (contextMenu.kind === 'question' ? !selectedQMoveState?.canDown : !getSectionMoveState(contextMenu.id).canDown)
              }
              onClick={() => {
                const menu = contextMenu;
                setContextMenu(null);
                if (menu.kind === 'question' && menu.id) moveQuestionBy(menu.id, 1);
                else if (menu.kind === 'section' && menu.id) moveSection(menu.id, 1);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
            >
              <ArrowDown className="h-3.5 w-3.5" />
              Move Down
            </button>
            {contextMenu.kind === 'question' && contextMenu.id && (
              <button
                type="button"
                disabled={!canEdit}
                onClick={() => {
                  const id = contextMenu.id!;
                  const ids =
                    selectedQuestionIds.includes(id) && selectedQuestionIds.length > 1
                      ? selectedQuestionIds
                      : [id];
                  setContextMenu(null);
                  openMoveToModal(ids);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
              >
                <FolderKanban className="h-3.5 w-3.5" />
                Move to...
              </button>
            )}
            {contextMenu.kind === 'question' && contextMenu.id && (
              <>
                <div className="my-1 h-px bg-slate-100" />
                <button
                  type="button"
                  disabled={!canEdit}
                  onClick={() => {
                    const id = contextMenu.id!;
                    setContextMenu(null);
                    selectSingleNode(id);
                    focusVariableInput();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40"
                >
                  <Braces className="h-3.5 w-3.5" />
                  Rename variable
                </button>
              </>
            )}
          </div>
        </>
      )}

      {/* Move to... destination modal */}
      {moveToModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Move to..."
        >
          <div className="w-full max-w-md space-y-3 rounded-xl bg-white p-5 shadow-xl">
            <h3 className="text-sm font-semibold text-slate-900">Move to...</h3>
            <p className="text-xs text-slate-600">
              Choose a chapter or sub-chapter for{' '}
              {moveToModal.questionIds.length === 1
                ? `question ${
                    allQuestions.find((q) => q.stableId === moveToModal.questionIds[0])?.code || ''
                  }`
                : `${moveToModal.questionIds.length} questions`}
              :
            </p>
            <div className="max-h-72 space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-1.5">
              {chapterTree.map((node) => (
                <div key={node.section.id} className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      const ids = moveToModal.questionIds;
                      setMoveToModal(null);
                      moveQuestionsToSection(ids, node.section.id);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-semibold text-slate-700 hover:bg-indigo-50 hover:text-indigo-700"
                  >
                    <FolderKanban className="h-3.5 w-3.5 shrink-0 text-indigo-500" />
                    <span className="min-w-0 flex-1 truncate">{node.section.title}</span>
                    <span className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-500 ring-1 ring-slate-200">
                      chapter
                    </span>
                  </button>
                  {node.children.map((child) => (
                    <button
                      key={child.section.id}
                      type="button"
                      onClick={() => {
                        const ids = moveToModal.questionIds;
                        setMoveToModal(null);
                        moveQuestionsToSection(ids, child.section.id);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg py-1.5 pl-7 pr-2 text-left text-xs font-medium text-slate-600 hover:bg-indigo-50 hover:text-indigo-700"
                    >
                      <span className="shrink-0 text-slate-400">↳</span>
                      <span className="min-w-0 flex-1 truncate">{child.section.title}</span>
                      <span className="shrink-0 rounded bg-white px-1.5 py-0.5 text-[10px] font-medium text-slate-500 ring-1 ring-slate-200">
                        sub-chapter
                      </span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                autoFocus
                onClick={() => setMoveToModal(null)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Move warning modal */}
      {pendingMove && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Move warning"
        >
          <div className="w-full max-w-lg space-y-3 rounded-xl bg-white p-5 shadow-xl">
            <div className="flex items-center gap-2 text-sm font-semibold text-amber-800">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
              Moving may break logic
            </div>
            <p className="text-xs text-slate-600">
              {pendingMove.description} would place a referenced question later in the survey flow.
              The following logic will depend on a question asked later:
            </p>
            <ul className="max-h-64 list-disc space-y-1 overflow-y-auto rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              {pendingMove.warnings.map((w, i) => (
                <li key={i}>{w.message}</li>
              ))}
            </ul>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => setPendingMove(null)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const pending = pendingMove;
                  setPendingMove(null);
                  commitDefinition(pending.nextDefinition, pending.historyKey);
                }}
                className="rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700"
              >
                Move anyway
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete confirmation modal */}
      {deleteConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Delete confirmation"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setDeleteConfirm(null);
              return;
            }
            if (e.key === 'Enter' && (e.target as HTMLElement | null)?.tagName !== 'BUTTON') {
              e.preventDefault();
              setDeleteConfirm(null);
            }
          }}
        >
          <div className="w-full max-w-lg space-y-3 rounded-xl bg-white p-5 shadow-xl">
            <div className="flex items-center gap-2 text-sm font-semibold text-rose-700">
              <Trash2 className="h-4 w-4 shrink-0" />
              Delete question{deleteConfirm.questionIds.length === 1 ? '' : 's'}
            </div>
            <p className="text-sm font-medium text-slate-900">{deleteConfirmMessage}</p>
            {deleteConfirm.sectionIds.length > 0 && (
              <p className="text-xs text-slate-600">
                This will also delete {deleteConfirm.sectionIds.length} chapter
                {deleteConfirm.sectionIds.length === 1 ? '' : 's'} and their questions.
              </p>
            )}
            {deleteConfirm.usages.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs font-medium text-slate-700">
                  The following logic, scripts, quotas or tables use this question:
                </p>
                <ul className="max-h-48 list-disc space-y-1 overflow-y-auto rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  {deleteConfirm.usages.map((usage, i) => (
                    <li key={i}>{usage}</li>
                  ))}
                </ul>
              </div>
            )}
            {deleteConfirm.loadingUsages ? (
              <p className="text-xs text-slate-500">Checking logic, scripts, quotas and tables...</p>
            ) : deleteConfirm.usages.length === 0 ? (
              <p className="text-xs text-slate-500">
                No other logic, scripts, quotas or tables reference this question.
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => setDeleteConfirm(null)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteConfirm.loadingUsages}
                onClick={() => {
                  const target = deleteConfirm;
                  setDeleteConfirm(null);
                  performDelete(target.questionIds, target.sectionIds);
                }}
                className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rename variable confirmation modal */}
      {renameModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="w-full max-w-lg space-y-3 rounded-xl bg-white p-5 shadow-xl">
            <h3 className="text-sm font-semibold text-slate-900">
              Rename variable &quot;{renameModal.oldCode}&quot; → &quot;{renameModal.newCode}&quot;
            </h3>
            <p className="text-xs text-slate-600">
              The following references will be updated automatically:
            </p>
            {renameModal.changes.length === 0 ? (
              <p className="text-xs text-slate-500">Only the variable name itself will change.</p>
            ) : (
              <ul className="max-h-64 list-disc space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-700">
                {renameModal.changes.map((c, i) => (
                  <li key={i}>{c.description}</li>
                ))}
              </ul>
            )}
            {renameError && <p className="text-xs font-medium text-rose-600">{renameError}</p>}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={renaming}
                onClick={() => setRenameModal(null)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={renaming}
                onClick={() => void confirmRenameVariable()}
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {renaming ? 'Renaming...' : 'Confirm Rename'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Survey settings modal */}
      {settingsOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
          <div className="flex max-h-[86vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div className="flex items-center gap-2">
                <Settings className="h-4 w-4 text-indigo-600" />
                <h3 className="text-sm font-semibold text-slate-900">Survey Settings</h3>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="flex-1 space-y-5 overflow-y-auto p-4">
              <div className="space-y-2 rounded-xl border border-slate-200 p-3">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                  <Globe className="h-3.5 w-3.5 text-indigo-600" />
                  {t('builder.languagesTitle')}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {LANGUAGES.map((lang) => {
                    const active = supportedLanguages.includes(lang.code);
                    return (
                      <button
                        key={lang.code}
                        type="button"
                        disabled={!canEdit}
                        onClick={() => toggleSupportedLanguage(lang.code)}
                        className={`rounded-full px-2.5 py-1 text-xs font-medium transition ${
                          active
                            ? 'bg-indigo-100 text-indigo-800 ring-1 ring-indigo-300'
                            : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                        }`}
                      >
                        {lang.nativeName}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center gap-2 pt-1 text-xs">
                  <span className="font-medium text-slate-600">{t('builder.editingLanguage')}:</span>
                  <select
                    value={editLang}
                    onChange={(e) => setEditLang(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700"
                  >
                    <option value="default">{t('builder.defaultText')}</option>
                    {LANGUAGES.filter((l) => supportedLanguages.includes(l.code) && l.code !== 'en').map((l) => (
                      <option key={l.code} value={l.code}>
                        {l.nativeName}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-2.5 rounded-xl border border-slate-200 p-3">
                <div className="text-xs font-semibold text-slate-700">Welcome &amp; Thank-You Text</div>
                <p className="text-[11px] text-slate-500">
                  Format the survey welcome (title, description) and completion message. Each editor supports separate formatting per language.
                </p>
                <div className="space-y-2">
                  {([
                    {
                      label: 'Welcome Title',
                      plain: title,
                      html: definition.titleHtml,
                      translations: definition.titleTranslations,
                      translationsHtml: definition.titleTranslationsHtml,
                      save: (v: { html: string; plain: string; translationsPlain: Record<string, string>; translationsHtml: Record<string, string> }) =>
                        updateDefinition({
                          titleHtml: v.html || undefined,
                          titleTranslations: v.translationsPlain,
                          titleTranslationsHtml: v.translationsHtml,
                        }),
                    },
                    {
                      label: 'Welcome Description',
                      plain: description,
                      html: definition.descriptionHtml,
                      translations: definition.descriptionTranslations,
                      translationsHtml: definition.descriptionTranslationsHtml,
                      save: (v: { html: string; plain: string; translationsPlain: Record<string, string>; translationsHtml: Record<string, string> }) =>
                        updateDefinition({
                          descriptionHtml: v.html || undefined,
                          descriptionTranslations: v.translationsPlain,
                          descriptionTranslationsHtml: v.translationsHtml,
                        }),
                    },
                    {
                      label: 'Thank-You Screen',
                      plain: thankYouMessage,
                      html: definition.thankYouHtml,
                      translations: definition.thankYouTranslations,
                      translationsHtml: definition.thankYouTranslationsHtml,
                      save: (v: { html: string; plain: string; translationsPlain: Record<string, string>; translationsHtml: Record<string, string> }) =>
                        updateDefinition({
                          thankYouHtml: v.html || undefined,
                          thankYouTranslations: v.translationsPlain,
                          thankYouTranslationsHtml: v.translationsHtml,
                        }),
                    },
                  ] as const).map((field) => (
                    <div
                      key={field.label}
                      className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/60 px-2.5 py-1.5"
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-medium text-slate-700">{field.label}</div>
                        <div className="truncate text-[11px] text-slate-500">
                          {field.plain || 'No custom plain text'}
                        </div>
                      </div>
                      <RichTextEditButton
                        title={field.label}
                        canEdit={canEdit}
                        html={field.html}
                        plain={field.plain}
                        translationsHtml={field.translationsHtml}
                        translationsPlain={field.translations}
                        defaultLanguage={defaultLanguage}
                        supportedLanguages={supportedLanguages}
                        initialLanguage={editLang}
                        questionnaireId={questionnaireId}
                        onSave={field.save}
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5 rounded-xl border border-slate-200 p-3">
                <div className="text-xs font-semibold text-slate-700">System Text Overrides</div>
                <p className="text-[11px] text-slate-500">
                  Override template or default button labels and messages for this survey. Leave blank to keep the template/default text.
                </p>
                <div className="space-y-2">
                  {SYSTEM_TEXT_FIELDS.map((field) => {
                    const entry = definition.systemText?.[field.key];
                    const currentText = entry?.translations?.[editLang] || entry?.text || field.fallback;
                    return (
                      <div
                        key={field.key}
                        className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 bg-slate-50/60 px-2.5 py-1.5"
                      >
                        <div className="min-w-0">
                          <div className="text-[11px] font-medium text-slate-700">{field.label}</div>
                          <div className="truncate text-[11px] text-slate-500">{currentText}</div>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <RichTextEditButton
                            title={`System Text: ${field.label}`}
                            canEdit={canEdit}
                            html={entry?.html}
                            plain={entry?.text}
                            translationsHtml={entry?.translationsHtml}
                            translationsPlain={entry?.translations}
                            defaultLanguage={defaultLanguage}
                            supportedLanguages={supportedLanguages}
                            initialLanguage={editLang}
                            questionnaireId={questionnaireId}
                            onSave={(value) => {
                              const nextSystem = { ...(definition.systemText || {}) };
                              const hasContent =
                                Boolean(value.html.trim()) ||
                                Boolean(value.plain.trim()) ||
                                Object.keys(value.translationsPlain).length > 0 ||
                                Object.keys(value.translationsHtml).length > 0;
                              if (hasContent) {
                                nextSystem[field.key] = {
                                  text: value.plain,
                                  html: value.html || undefined,
                                  translations: value.translationsPlain,
                                  translationsHtml: value.translationsHtml,
                                };
                              } else {
                                delete nextSystem[field.key];
                              }
                              updateDefinition({
                                systemText:
                                  Object.keys(nextSystem).length > 0 ? nextSystem : undefined,
                              });
                            }}
                          />
                          {entry && canEdit && (
                            <button
                              type="button"
                              onClick={() => {
                                const nextSystem = { ...(definition.systemText || {}) };
                                delete nextSystem[field.key];
                                updateDefinition({
                                  systemText:
                                    Object.keys(nextSystem).length > 0 ? nextSystem : undefined,
                                });
                              }}
                              title="Clear override"
                              className="rounded border border-slate-200 bg-white p-1 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-3 rounded-xl border border-slate-200 p-3">
                <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={Boolean(definition.scoring?.enabled)}
                    onChange={(e) =>
                      updateDefinition({
                        scoring: {
                          enabled: e.target.checked,
                          passingScore: definition.scoring?.passingScore ?? 10,
                          showScoreOnComplete: definition.scoring?.showScoreOnComplete ?? true,
                          passMessage: definition.scoring?.passMessage ?? '',
                          failMessage: definition.scoring?.failMessage ?? '',
                        },
                      })
                    }
                    className="h-4 w-4 rounded text-indigo-600"
                  />
                  <Award className="h-4 w-4 text-amber-600" />
                  Question Scoring / Quiz Mode (Score by answer &amp; show Pass / Fail at completion)
                </label>

                {definition.scoring?.enabled && (
                  <>
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <label className="flex items-center gap-1.5 text-slate-600">
                        <span>Passing Score:</span>
                        <input
                          type="number"
                          min={0}
                          disabled={!canEdit}
                          value={definition.scoring.passingScore ?? ''}
                          onChange={(e) =>
                            updateDefinition({
                              scoring: {
                                ...definition.scoring!,
                                passingScore: e.target.value === '' ? null : Number(e.target.value),
                              },
                            })
                          }
                          placeholder="e.g. 10"
                          className="w-20 rounded border border-slate-300 px-2 py-1 text-xs"
                        />
                      </label>
                      <label className="flex cursor-pointer items-center gap-1.5 text-slate-600">
                        <input
                          type="checkbox"
                          disabled={!canEdit}
                          checked={definition.scoring.showScoreOnComplete !== false}
                          onChange={(e) =>
                            updateDefinition({
                              scoring: {
                                ...definition.scoring!,
                                showScoreOnComplete: e.target.checked,
                              },
                            })
                          }
                        />
                        Show score at end
                      </label>
                    </div>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-slate-600">Pass message</span>
                          <RichTextEditButton
                            title="Pass Message"
                            canEdit={canEdit}
                            html={definition.scoring.passMessageHtml}
                            plain={definition.scoring.passMessage || ''}
                            defaultLanguage={defaultLanguage}
                            supportedLanguages={supportedLanguages}
                            initialLanguage={editLang}
                            questionnaireId={questionnaireId}
                            onSave={(value) =>
                              updateDefinition({
                                scoring: {
                                  ...definition.scoring!,
                                  passMessage: value.plain,
                                  passMessageHtml: value.html || undefined,
                                },
                              })
                            }
                          />
                        </div>
                        <input
                          type="text"
                          disabled={!canEdit}
                          placeholder="Optional Pass message (e.g. Congratulations, you passed!)"
                          value={definition.scoring.passMessage || ''}
                          onChange={(e) =>
                            updateDefinition({
                              scoring: {
                                ...definition.scoring!,
                                passMessage: e.target.value,
                                passMessageHtml: undefined,
                              },
                            })
                          }
                          className="w-full rounded-lg border border-emerald-200 bg-emerald-50/40 px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-medium text-slate-600">Fail message</span>
                          <RichTextEditButton
                            title="Fail Message"
                            canEdit={canEdit}
                            html={definition.scoring.failMessageHtml}
                            plain={definition.scoring.failMessage || ''}
                            defaultLanguage={defaultLanguage}
                            supportedLanguages={supportedLanguages}
                            initialLanguage={editLang}
                            questionnaireId={questionnaireId}
                            onSave={(value) =>
                              updateDefinition({
                                scoring: {
                                  ...definition.scoring!,
                                  failMessage: value.plain,
                                  failMessageHtml: value.html || undefined,
                                },
                              })
                            }
                          />
                        </div>
                        <input
                          type="text"
                          disabled={!canEdit}
                          placeholder="Optional Fail message (e.g. Please review and try again.)"
                          value={definition.scoring.failMessage || ''}
                          onChange={(e) =>
                            updateDefinition({
                              scoring: {
                                ...definition.scoring!,
                                failMessage: e.target.value,
                                failMessageHtml: undefined,
                              },
                            })
                          }
                          className="w-full rounded-lg border border-rose-200 bg-rose-50/40 px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>
                  </>
                )}
              </div>

              {editLang !== 'default' && (
                <div className="grid grid-cols-1 gap-3 rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 md:grid-cols-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-indigo-900">
                      Survey Title ({editLang})
                    </label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      placeholder={title}
                      value={definition.titleTranslations?.[editLang] || ''}
                      onChange={(e) =>
                        updateDefinition({
                          titleTranslations: {
                            ...(definition.titleTranslations || {}),
                            [editLang]: e.target.value,
                          },
                          titleTranslationsHtml: (() => {
                            const nextHtml = { ...(definition.titleTranslationsHtml || {}) };
                            delete nextHtml[editLang];
                            return Object.keys(nextHtml).length > 0 ? nextHtml : undefined;
                          })(),
                        })
                      }
                      className="mt-1 w-full rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-indigo-900">
                      Survey Description ({editLang})
                    </label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      placeholder={description || 'Description...'}
                      value={definition.descriptionTranslations?.[editLang] || ''}
                      onChange={(e) =>
                        updateDefinition({
                          descriptionTranslations: {
                            ...(definition.descriptionTranslations || {}),
                            [editLang]: e.target.value,
                          },
                          descriptionTranslationsHtml: (() => {
                            const nextHtml = { ...(definition.descriptionTranslationsHtml || {}) };
                            delete nextHtml[editLang];
                            return Object.keys(nextHtml).length > 0 ? nextHtml : undefined;
                          })(),
                        })
                      }
                      className="mt-1 w-full rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-indigo-900">
                      Thank-You Message ({editLang})
                    </label>
                    <input
                      type="text"
                      disabled={!canEdit}
                      placeholder={thankYouMessage}
                      value={definition.thankYouTranslations?.[editLang] || ''}
                      onChange={(e) =>
                        updateDefinition({
                          thankYouTranslations: {
                            ...(definition.thankYouTranslations || {}),
                            [editLang]: e.target.value,
                          },
                          thankYouTranslationsHtml: (() => {
                            const nextHtml = { ...(definition.thankYouTranslationsHtml || {}) };
                            delete nextHtml[editLang];
                            return Object.keys(nextHtml).length > 0 ? nextHtml : undefined;
                          })(),
                        })
                      }
                      className="mt-1 w-full rounded-lg border border-indigo-200 bg-white px-2.5 py-1.5 text-xs"
                    />
                  </div>
                </div>
              )}
            </div>
            <div className="flex justify-end border-t border-slate-200 px-4 py-3">
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function OptionListEditor({
  title,
  items,
  canEdit,
  questionnaireId,
  showExclusive,
  showSpecify,
  showPoints = false,
  defaultPrefix = 'Option',
  idPrefix = 'opt',
  editLang = 'default',
  defaultLanguage = 'en',
  supportedLanguages = [],
  onChange,
}: {
  title: string;
  items: QuestionOption[];
  canEdit: boolean;
  questionnaireId?: string;
  showExclusive: boolean;
  showSpecify: boolean;
  showPoints?: boolean;
  defaultPrefix?: string;
  idPrefix?: string;
  editLang?: string;
  defaultLanguage?: string;
  supportedLanguages?: string[];
  onChange: (next: QuestionOption[]) => void;
}) {
  const [uploadingIdx, setUploadingIdx] = useState<number | null>(null);
  const [imgError, setImgError] = useState<string | null>(null);

  const handlePhotoUpload = async (optIdx: number, file: File) => {
    setImgError(null);
    setUploadingIdx(optIdx);
    try {
      let url = '';
      if (questionnaireId) {
        const res = await uploadOptionImage(questionnaireId, file);
        await cacheSingleMediaDataUrl(res.url, res.dataUrl);
        url = res.url;
      } else {
        const comp = await compressOptionImage(file);
        url = comp.dataUrl;
      }
      const next = [...items];
      next[optIdx] = {
        ...items[optIdx],
        imageUrl: url,
        imageName: file.name,
      };
      onChange(next);
    } catch (err) {
      setImgError(err instanceof Error ? err.message : 'Failed to upload option photo');
    } finally {
      setUploadingIdx(null);
    }
  };

  return (
    <div className="space-y-2 border-t border-slate-100 pt-3">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-600">{title}</span>
        {canEdit && (
          <button
            type="button"
            onClick={() => {
              const nextCode = items.reduce((m, o) => Math.max(m, o.code), 0) + 1;
              onChange([
                ...items,
                {
                  id: makeId(idPrefix),
                  label: `${defaultPrefix} ${items.length + 1}`,
                  code: nextCode,
                  allowSpecify: false,
                  isExclusive: false,
                },
              ]);
            }}
            className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
          >
            + Add
          </button>
        )}
      </div>

      {imgError && <p className="text-[11px] font-medium text-rose-600">{imgError}</p>}

      {items.map((opt, optIdx) => (
        <div key={opt.id} className="space-y-1.5 rounded-lg border border-slate-200 bg-slate-50/50 p-2">
          <div className="flex items-center gap-1.5">
            <input
              type="number"
              disabled={!canEdit}
              value={opt.code}
              onChange={(e) => {
                const next = [...items];
                next[optIdx] = { ...opt, code: Number(e.target.value) || 0 };
                onChange(next);
              }}
              title="Numeric export code"
              className="w-14 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
            />
            <input
              type="text"
              disabled={!canEdit}
              value={opt.label}
              onChange={(e) => {
                const next = [...items];
                next[optIdx] = { ...opt, label: e.target.value, labelHtml: undefined };
                onChange(next);
              }}
              className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-sm"
            />
            <RichTextEditButton
              title={`${title} Label`}
              canEdit={canEdit}
              html={opt.labelHtml}
              plain={opt.label}
              translationsHtml={opt.translationsHtml}
              translationsPlain={opt.translations}
              defaultLanguage={defaultLanguage}
              supportedLanguages={supportedLanguages}
              initialLanguage={editLang}
              questionnaireId={questionnaireId}
              onSave={(value) => {
                const next = [...items];
                next[optIdx] = {
                  ...opt,
                  label: value.plain,
                  labelHtml: value.html || undefined,
                  translations: value.translationsPlain,
                  translationsHtml: value.translationsHtml,
                };
                onChange(next);
              }}
            />
            {showPoints && (
              <input
                type="number"
                disabled={!canEdit}
                value={opt.points ?? 0}
                onChange={(e) => {
                  const next = [...items];
                  next[optIdx] = { ...opt, points: Number(e.target.value) || 0 };
                  onChange(next);
                }}
                title="Score points for this option"
                placeholder="Pts"
                className="w-16 rounded border border-amber-300 bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900"
              />
            )}
            {canEdit && items.length > 1 && (
              <button
                type="button"
                onClick={() => onChange(items.filter((_, i) => i !== optIdx))}
                className="p-1 text-slate-400 hover:text-rose-600"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Option Photo Attachment (auto-compressed & offline cached) */}
          <div className="flex flex-wrap items-center gap-2 pl-1">
            {opt.imageUrl ? (
              <div className="flex items-center gap-2 rounded border border-slate-200 bg-white px-2 py-1">
                <img
                  src={resolveApiMediaUrl(opt.imageUrl)}
                  alt={opt.label}
                  className="h-10 w-10 rounded object-cover"
                />
                <span className="max-w-[140px] truncate text-[11px] text-slate-600">
                  {opt.imageName || 'Option photo'}
                </span>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      const next = [...items];
                      next[optIdx] = { ...opt, imageUrl: null, imageName: null };
                      onChange(next);
                    }}
                    title="Remove photo"
                    className="rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            ) : (
              canEdit && (
                <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:border-indigo-300 hover:text-indigo-700">
                  <ImagePlus className="h-3 w-3 text-indigo-500" />
                  {uploadingIdx === optIdx ? 'Compressing...' : 'Add Photo'}
                  <input
                    type="file"
                    accept="image/*"
                    disabled={uploadingIdx === optIdx}
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) handlePhotoUpload(optIdx, f);
                    }}
                  />
                </label>
              )
            )}
          </div>

          {editLang !== 'default' && (
            <input
              type="text"
              disabled={!canEdit}
              placeholder={`${opt.label} (${editLang})`}
              value={opt.translations?.[editLang] || ''}
              onChange={(e) => {
                const next = [...items];
                const nextHtml = { ...(opt.translationsHtml || {}) };
                delete nextHtml[editLang];
                next[optIdx] = {
                  ...opt,
                  translations: {
                    ...(opt.translations || {}),
                    [editLang]: e.target.value,
                  },
                  translationsHtml:
                    Object.keys(nextHtml).length > 0 ? nextHtml : undefined,
                };
                onChange(next);
              }}
              className="w-full rounded border border-indigo-200 bg-white px-2 py-1 text-xs"
            />
          )}

          {(showSpecify || showExclusive) && (
            <div className="flex flex-wrap items-center gap-3 pl-1 text-[11px] text-slate-600">
              {showSpecify && (
                <label className="flex cursor-pointer items-center gap-1">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={Boolean(opt.allowSpecify)}
                    onChange={(e) => {
                      const next = [...items];
                      next[optIdx] = { ...opt, allowSpecify: e.target.checked };
                      onChange(next);
                    }}
                  />
                  Other (specify)
                </label>
              )}
              {showExclusive && (
                <label className="flex cursor-pointer items-center gap-1">
                  <input
                    type="checkbox"
                    disabled={!canEdit}
                    checked={Boolean(opt.isExclusive)}
                    onChange={(e) => {
                      const next = [...items];
                      next[optIdx] = { ...opt, isExclusive: e.target.checked };
                      onChange(next);
                    }}
                  />
                  Exclusive / None (clears other selections)
                </label>
              )}
              {opt.allowSpecify && (
                <input
                  type="text"
                  disabled={!canEdit}
                  placeholder="Specify placeholder..."
                  value={opt.specifyPlaceholder || ''}
                  onChange={(e) => {
                    const next = [...items];
                    next[optIdx] = { ...opt, specifyPlaceholder: e.target.value };
                    onChange(next);
                  }}
                  className="flex-1 rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px]"
                />
              )}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function VariableNameInput({
  question,
  allQuestions,
  canEdit,
  onCommit,
}: {
  question: QuestionDef;
  allQuestions: QuestionDef[];
  canEdit: boolean;
  onCommit: (newCode: string) => void;
}) {
  const [value, setValue] = useState(question.code);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setValue(question.code);
    setError(null);
  }, [question.stableId, question.code]);

  const commit = () => {
    const next = value.trim();
    if (next === question.code) {
      setError(null);
      return;
    }
    if (!next) {
      setError('Variable name cannot be empty.');
      return;
    }
    if (isReservedVariableName(next) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(next)) {
      setError('Variable must start with a letter/underscore and contain only letters, digits, underscores.');
      return;
    }
    if (allQuestions.some((q) => q.stableId !== question.stableId && q.code.toLowerCase() === next.toLowerCase())) {
      setError(`Duplicate variable name "${next}" — rename blocked.`);
      return;
    }
    setError(null);
    onCommit(next);
  };

  return (
    <div>
      <label className="block text-xs font-medium text-slate-600">Variable</label>
      <input
        id="variable-name-input"
        type="text"
        disabled={!canEdit}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          setError(null);
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.currentTarget.blur();
          }
        }}
        className={`mt-1 w-full rounded-lg border px-2.5 py-1.5 text-sm font-mono ${
          error ? 'border-rose-400' : 'border-slate-300'
        }`}
      />
      {error && <p className="mt-1 text-[10px] font-medium text-rose-600">{error}</p>}
    </div>
  );
}

const SECTION_OPERATORS: Array<{ value: ConditionOperator; label: string; needsValue: boolean }> = [
  { value: 'equals', label: 'equals (=)', needsValue: true },
  { value: 'not_equals', label: 'not equals (!=)', needsValue: true },
  { value: 'contains', label: 'contains', needsValue: true },
  { value: 'not_contains', label: 'not contains', needsValue: true },
  { value: 'greater_than', label: 'greater than (>)', needsValue: true },
  { value: 'less_than', label: 'less than (<)', needsValue: true },
  { value: 'greater_or_equal', label: 'greater or equal (>=)', needsValue: true },
  { value: 'less_or_equal', label: 'less or equal (<=)', needsValue: true },
  { value: 'is_empty', label: 'is empty', needsValue: false },
  { value: 'is_not_empty', label: 'is answered', needsValue: false },
];

function makeCondId(): string {
  return `cond_${Math.random().toString(36).slice(2, 10)}`;
}

function SectionVisibilityEditor({
  section,
  allQuestions,
  canEdit,
  scriptLibrary,
  onUpdate,
}: {
  section: SectionDef;
  allQuestions: QuestionDef[];
  canEdit: boolean;
  scriptLibrary?: ScriptLibraryContext;
  onUpdate: (patch: Partial<SectionDef>) => void;
}) {
  const rules: ConditionRuleItem[] =
    section.conditionGroup?.rules && section.conditionGroup.rules.length > 0
      ? section.conditionGroup.rules
      : section.condition?.questionStableId
        ? [{ id: 'legacy_1', ...section.condition }]
        : [];
  const mode: 'simple' | 'code' =
    section.conditionMode ||
    (section.visibilityScript && !rules.length ? 'code' : 'simple');

  const setRules = (nextRules: ConditionRuleItem[]) => {
    const group: ConditionGroup | null = nextRules.length > 0 ? { rules: nextRules } : null;
    onUpdate({
      conditionMode: 'simple',
      conditionGroup: group,
      condition:
        nextRules.length === 1 && nextRules[0].questionStableId
          ? {
              questionStableId: nextRules[0].questionStableId,
              operator: nextRules[0].operator,
              value: nextRules[0].value,
            }
          : null,
    });
  };

  return (
    <div className="space-y-2 rounded-lg border border-violet-100 bg-white p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
          <EyeOff className="h-3.5 w-3.5 text-violet-600" />
          Chapter Show / Hide Rule
        </span>
        <div className="flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-semibold">
          <button
            type="button"
            onClick={() => onUpdate({ conditionMode: 'simple' })}
            className={`rounded-md px-2 py-0.5 ${mode === 'simple' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600'}`}
          >
            Simple
          </button>
          <button
            type="button"
            onClick={() => {
              const generated = simpleRulesToCode(section.conditionGroup, section.condition, allQuestions);
              onUpdate({
                conditionMode: 'code',
                visibilityScript: generated || section.visibilityScript || '',
              });
            }}
            className={`rounded-md px-2 py-0.5 ${mode === 'code' ? 'bg-white text-indigo-700 shadow-sm' : 'text-slate-600'}`}
          >
            Code
          </button>
        </div>
      </div>

      {mode === 'simple' ? (
        <div className="space-y-2">
          {rules.length === 0 ? (
            <p className="text-[11px] text-slate-500">Always shown (no chapter visibility rule).</p>
          ) : (
            rules.map((rule, idx) => {
              const targetQ = allQuestions.find((q) => q.stableId === rule.questionStableId);
              const opMeta = SECTION_OPERATORS.find((o) => o.value === rule.operator);
              const updateRule = (patch: Partial<ConditionRuleItem>) =>
                setRules(rules.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
              return (
                <div key={rule.id} className="space-y-1.5 rounded border border-slate-200 bg-slate-50 p-2">
                  {idx > 0 && (
                    <select
                      disabled={!canEdit}
                      value={rule.connector || 'AND'}
                      onChange={(e) => updateRule({ connector: e.target.value as 'AND' | 'OR' })}
                      className="rounded border border-indigo-200 bg-indigo-50 px-2 py-0.5 text-[11px] font-bold text-indigo-700"
                    >
                      <option value="AND">AND</option>
                      <option value="OR">OR</option>
                    </select>
                  )}
                  <div className="flex items-center gap-1.5">
                    <select
                      disabled={!canEdit}
                      value={rule.questionStableId}
                      onChange={(e) => updateRule({ questionStableId: e.target.value, value: '' })}
                      className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      <option value="">Select question...</option>
                      {allQuestions
                        .filter((q) => q.type !== 'NOTE')
                        .map((q) => (
                          <option key={q.stableId} value={q.stableId}>
                            {q.code}: {q.label.slice(0, 36)}
                          </option>
                        ))}
                    </select>
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => setRules(rules.filter((_, i) => i !== idx))}
                      className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <select
                      disabled={!canEdit}
                      value={rule.operator}
                      onChange={(e) => updateRule({ operator: e.target.value as ConditionOperator })}
                      className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                    >
                      {SECTION_OPERATORS.map((op) => (
                        <option key={op.value} value={op.value}>
                          {op.label}
                        </option>
                      ))}
                    </select>
                    {opMeta?.needsValue !== false &&
                      (targetQ &&
                      (targetQ.type === 'SINGLE_CHOICE' ||
                        targetQ.type === 'MULTIPLE_CHOICE' ||
                        targetQ.type === 'DROPDOWN') &&
                      (targetQ.options || []).length > 0 ? (
                        <select
                          disabled={!canEdit}
                          value={rule.value}
                          onChange={(e) => updateRule({ value: e.target.value })}
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        >
                          <option value="">Choose answer...</option>
                          {(targetQ.options || []).map((o) => (
                            <option key={o.id} value={String(o.code)}>
                              [{o.code}] {o.label}
                            </option>
                          ))}
                        </select>
                      ) : targetQ?.type === 'YES_NO' ? (
                        <select
                          disabled={!canEdit}
                          value={rule.value}
                          onChange={(e) => updateRule({ value: e.target.value })}
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        >
                          <option value="">Choose...</option>
                          <option value="YES">YES</option>
                          <option value="NO">NO</option>
                        </select>
                      ) : (
                        <input
                          type="text"
                          disabled={!canEdit}
                          value={rule.value}
                          placeholder="Answer value..."
                          onChange={(e) => updateRule({ value: e.target.value })}
                          className="rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                        />
                      ))}
                  </div>
                </div>
              );
            })
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() =>
                setRules([
                  ...rules,
                  {
                    id: makeCondId(),
                    questionStableId: allQuestions.find((q) => q.type !== 'NOTE')?.stableId || '',
                    operator: 'equals',
                    value: '',
                    connector: rules.length > 0 ? 'AND' : undefined,
                  },
                ])
              }
              className="inline-flex items-center gap-1 rounded border border-violet-200 bg-violet-50 px-2.5 py-1 text-[11px] font-semibold text-violet-700 hover:bg-violet-100"
            >
              <Plus className="h-3 w-3" />
              Add Chapter Condition
            </button>
          )}
        </div>
      ) : (
        <CodeEditor
          label="Chapter Show/Hide Code"
          value={section.visibilityScript ?? ''}
          onChange={(next) => onUpdate({ conditionMode: 'code', visibilityScript: next || null })}
          disabled={!canEdit}
          rows={5}
          questions={allQuestions}
          scriptLibrary={scriptLibrary}
          samples={[
            { label: 'Hide chapter if Q1=2', code: 'if (Q1 == 2) {\n  hide();\n} else {\n  show();\n}' },
            { label: 'Show only if answered', code: 'if (isAnswered(Q2)) {\n  show();\n} else {\n  hide();\n}' },
          ]}
          placeholder={'// Hidden chapter: all questions are skipped and not validated\nif (Q1 == 2) { hide(); } else { show(); }'}
          helperHint="If the chapter is hidden, all questions inside it are treated as not asked (no validation, empty data)."
        />
      )}
    </div>
  );
}

function SpecialAnswersEditor({
  items,
  canEdit,
  editLang = 'default',
  defaultLanguage = 'en',
  supportedLanguages = [],
  questionnaireId,
  onChange,
}: {
  items: SpecialAnswer[];
  canEdit: boolean;
  editLang?: string;
  defaultLanguage?: string;
  supportedLanguages?: string[];
  questionnaireId?: string;
  onChange: (next: SpecialAnswer[]) => void;
}) {
  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-2.5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-600">
          Special Answers (Don&apos;t know / Refused / Not applicable)
        </span>
        {canEdit && (
          <button
            type="button"
            onClick={() => {
              const nextCode = `SP${items.length + 1}`;
              onChange([
                ...items,
                { id: makeId('sp'), label: 'Don\'t know', code: nextCode },
              ]);
            }}
            className="text-[11px] font-medium text-indigo-600 hover:text-indigo-700"
          >
            + Add Special Answer
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <p className="text-[11px] text-slate-500">
          No special answers. When selected, the input is disabled and validation is skipped; the
          special answer is saved with its own code.
        </p>
      ) : (
        <div className="space-y-1.5">
          {items.map((sa, idx) => (
            <div key={sa.id} className="space-y-1">
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  disabled={!canEdit}
                  value={sa.code}
                  placeholder="Code"
                  title="Special answer code"
                  onChange={(e) => {
                    const next = [...items];
                    next[idx] = { ...sa, code: e.target.value };
                    onChange(next);
                  }}
                  className="w-20 rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono"
                />
                <input
                  type="text"
                  disabled={!canEdit}
                  value={sa.label}
                  placeholder="Label"
                  onChange={(e) => {
                    const next = [...items];
                    next[idx] = { ...sa, label: e.target.value, labelHtml: undefined };
                    onChange(next);
                  }}
                  className="flex-1 rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                />
                <RichTextEditButton
                  title="Special Answer Label"
                  canEdit={canEdit}
                  html={sa.labelHtml}
                  plain={sa.label}
                  translationsHtml={sa.translationsHtml}
                  translationsPlain={sa.translations}
                  defaultLanguage={defaultLanguage}
                  supportedLanguages={supportedLanguages}
                  initialLanguage={editLang}
                  questionnaireId={questionnaireId}
                  onSave={(value) => {
                    const next = [...items];
                    next[idx] = {
                      ...sa,
                      label: value.plain,
                      labelHtml: value.html || undefined,
                      translations: value.translationsPlain,
                      translationsHtml: value.translationsHtml,
                    };
                    onChange(next);
                  }}
                />
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => onChange(items.filter((_, i) => i !== idx))}
                    className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              {editLang !== 'default' && editLang !== defaultLanguage && (
                <input
                  type="text"
                  disabled={!canEdit}
                  placeholder={`${sa.label} (${editLang})`}
                  value={sa.translations?.[editLang] || ''}
                  onChange={(e) => {
                    const next = [...items];
                    const nextHtml = { ...(sa.translationsHtml || {}) };
                    delete nextHtml[editLang];
                    next[idx] = {
                      ...sa,
                      translations: {
                        ...(sa.translations || {}),
                        [editLang]: e.target.value,
                      },
                      translationsHtml:
                        Object.keys(nextHtml).length > 0 ? nextHtml : undefined,
                    };
                    onChange(next);
                  }}
                  className="w-full rounded border border-indigo-200 bg-white px-2 py-1 text-xs"
                />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function HeatmapQuestionSettings({
  question,
  questionnaireId,
  canEdit,
  onChange,
}: {
  question: QuestionDef;
  questionnaireId?: string;
  canEdit: boolean;
  onChange: (patch: Partial<QuestionDef>) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const zones = question.heatmapZones || [];

  const updateZones = (next: HeatmapZone[]) => onChange({ heatmapZones: next });

  return (
    <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/60 p-2.5">
      <div className="text-xs font-semibold text-slate-600">Photo Heatmap Settings</div>
      <div className="space-y-2">
        {question.heatmapImageUrl ? (
          <div className="relative inline-block">
            <img
              src={resolveApiMediaUrl(question.heatmapImageUrl)}
              alt={question.heatmapImageName || 'Heatmap photo'}
              className="max-h-48 rounded border border-slate-200 object-contain"
            />
            {canEdit && (
              <button
                type="button"
                onClick={() => onChange({ heatmapImageUrl: null, heatmapImageName: null })}
                className="absolute -right-1.5 -top-1.5 rounded-full bg-rose-600 p-0.5 text-white"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>
        ) : (
          canEdit && (
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50">
              <ImagePlus className="h-3.5 w-3.5 text-indigo-600" />
              {uploading ? 'Uploading...' : 'Upload Heatmap Photo'}
              <input
                type="file"
                accept="image/*"
                disabled={uploading}
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (!file) return;
                  setError(null);
                  setUploading(true);
                  try {
                    if (questionnaireId) {
                      const res = await uploadHeatmapImage(questionnaireId, file);
                      onChange({ heatmapImageUrl: res.url, heatmapImageName: file.name });
                    } else {
                      const comp = await compressOptionImage(file);
                      onChange({ heatmapImageUrl: comp.dataUrl, heatmapImageName: file.name });
                    }
                  } catch (err) {
                    setError(err instanceof Error ? err.message : 'Failed to upload heatmap photo');
                  } finally {
                    setUploading(false);
                  }
                }}
              />
            </label>
          )
        )}
        {error && <p className="text-[11px] font-medium text-rose-600">{error}</p>}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <label className="text-[11px] font-medium text-slate-600">
          Min points
          <input
            type="number"
            min={0}
            max={50}
            disabled={!canEdit}
            value={question.heatmapMinPoints ?? ''}
            onChange={(e) =>
              onChange({
                heatmapMinPoints: e.target.value === '' ? null : Number(e.target.value),
              })
            }
            className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
          />
        </label>
        <label className="text-[11px] font-medium text-slate-600">
          Max points
          <input
            type="number"
            min={1}
            max={50}
            disabled={!canEdit}
            value={question.heatmapMaxPoints ?? ''}
            onChange={(e) =>
              onChange({
                heatmapMaxPoints: e.target.value === '' ? null : Number(e.target.value),
              })
            }
            className="mt-1 w-full rounded border border-slate-300 px-2 py-1 text-xs"
          />
        </label>
      </div>

      <div className="flex items-center justify-between">
        <span className="text-[11px] font-semibold text-slate-600">Zones / Areas (optional)</span>
        {canEdit && (
          <button
            type="button"
            onClick={() =>
              updateZones([
                ...zones,
                {
                  id: makeId('zone'),
                  label: `Zone ${zones.length + 1}`,
                  code: zones.length + 1,
                  x: 0.1,
                  y: 0.1,
                  width: 0.3,
                  height: 0.3,
                  isExclusive: false,
                },
              ])
            }
            className="text-[11px] font-medium text-indigo-600 hover:text-indigo-700"
          >
            + Add Zone
          </button>
        )}
      </div>
      {zones.length > 0 && (
        <div className="space-y-1.5">
          {zones.map((zone, idx) => (
            <div key={zone.id} className="grid grid-cols-8 items-center gap-1 rounded border border-slate-200 bg-white p-1.5">
              <input
                type="text"
                disabled={!canEdit}
                value={zone.label}
                placeholder="Label"
                onChange={(e) => {
                  const next = [...zones];
                  next[idx] = { ...zone, label: e.target.value };
                  updateZones(next);
                }}
                className="col-span-2 rounded border border-slate-200 px-1.5 py-0.5 text-[11px]"
              />
              {(['x', 'y', 'width', 'height'] as const).map((field) => (
                <input
                  key={field}
                  type="number"
                  step="0.01"
                  min={0}
                  max={1}
                  disabled={!canEdit}
                  value={zone[field]}
                  title={`${field} (0..1 normalized)`}
                  onChange={(e) => {
                    const next = [...zones];
                    next[idx] = { ...zone, [field]: Number(e.target.value) };
                    updateZones(next);
                  }}
                  className="rounded border border-slate-200 px-1 py-0.5 text-[11px]"
                />
              ))}
              <span className="text-[9px] text-slate-400">x,y,w,h</span>
              <button
                type="button"
                disabled={!canEdit}
                onClick={() => updateZones(zones.filter((_, i) => i !== idx))}
                className="justify-self-end rounded p-0.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}
      <p className="text-[11px] text-slate-500">
        Respondents tap one or more points on the photo. Coordinates (0..1) and zone labels are saved
        and shown in the results heatmap view.
      </p>
    </div>
  );
}
