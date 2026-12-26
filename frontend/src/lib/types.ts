export type Role = 'SUPER_ADMIN' | 'PROJECT_MANAGER' | 'SCRIPTER' | 'DATA_CLEANER' | 'VIEWER';
export type ProjectRole = 'PROJECT_MANAGER' | 'SCRIPTER' | 'DATA_CLEANER' | 'VIEWER';
export type DistributionMode = 'DRAFT' | 'TEST' | 'PRODUCTION';
export type ResponseStatus = 'COMPLETED' | 'PARTIAL' | 'TERMINATED';

export interface QuotaRule {
  id: string;
  name: string;
  questionStableId: string;
  operator: 'equals' | 'not_equals' | 'contains';
  value: string;
  maxResponses: number;
  isActive: boolean;
  currentCount?: number;
}

export interface QuotaRange {
  id: string;
  label?: string;
  min?: number | null;
  max?: number | null;
}

export interface QuotaDimension {
  questionStableId: string;
  optionIds?: string[];
  ranges?: QuotaRange[];
  questionCode?: string;
  questionLabel?: string;
  questionType?: string | null;
  isMultipleAnswer?: boolean;
  categories?: Array<{ value: string; label: string; code?: string | number }>;
}

export interface QuotaCell {
  id?: string;
  values: Record<string, string>;
  target: number;
  valueLabels?: Record<string, string>;
  label?: string;
  completed?: number;
  achieved?: number;
  remaining?: number;
  percent?: number;
  isFull?: boolean;
}

export interface QuotaConfig {
  dimensions: QuotaDimension[];
  cells: QuotaCell[];
  updatedAt?: string;
  uniqueRespondents?: number;
  totalCompleted?: number;
  totalTarget?: number;
}

export interface AnalysisTable {
  id: string;
  questionnaireId: string;
  kind: 'CROSSTAB' | 'BREAKDOWN';
  name: string;
  config: Record<string, unknown>;
  rowQuestions: string[];
  colQuestions: string[];
  questionStableId: string | null;
  splitBy: string[];
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface QuestionScoring {
  points?: number | null;
  correctAnswer?: string | null;
  yesPoints?: number | null;
  noPoints?: number | null;
}

export interface SurveyScoringConfig {
  enabled: boolean;
  passingScore?: number | null;
  showScoreOnComplete?: boolean;
  passMessage?: string;
  failMessage?: string;
  passMessageHtml?: string;
  failMessageHtml?: string;
}

export interface ScoringResult {
  enabled: boolean;
  score: number;
  maxScore: number;
  passingScore: number | null;
  passed: boolean | null;
}

export type QuestionType =
  | 'SHORT_TEXT'
  | 'LONG_TEXT'
  | 'NUMBER'
  | 'SINGLE_CHOICE'
  | 'MULTIPLE_CHOICE'
  | 'DROPDOWN'
  | 'YES_NO'
  | 'RATING'
  | 'DATE'
  | 'GRID_SINGLE'
  | 'GRID_MULTI'
  | 'FILE_UPLOAD'
  | 'GPS'
  | 'PHOTO_HEATMAP'
  | 'NOTE';

export type ValidationSeverity = 'HARD' | 'SOFT';

export interface ValidationRule {
  id: string;
  name?: string;
  severity: ValidationSeverity;
  script: string;
  message: string;
  messageHtml?: string;
  messageTranslations?: Record<string, string>;
  messageTranslationsHtml?: Record<string, string>;
}

export interface QuestionOption {
  id: string;
  label: string;
  labelHtml?: string;
  code: number;
  points?: number | null;
  allowSpecify?: boolean;
  specifyPlaceholder?: string;
  isExclusive?: boolean;
  imageUrl?: string | null;
  imageName?: string | null;
  translations?: Record<string, string>;
  translationsHtml?: Record<string, string>;
}

export type FileAcceptCategory = 'image' | 'video' | 'audio' | 'document';

export interface QuestionValidation {
  min?: number | null;
  max?: number | null;
  minLength?: number | null;
  maxLength?: number | null;
  pattern?: string | null;
  customScript?: string | null;
  customErrorMessage?: string | null;
  customErrorMessageHtml?: string | null;
  customErrorSeverity?: ValidationSeverity;
  customErrorTranslations?: Record<string, string>;
  customErrorTranslationsHtml?: Record<string, string>;
  rules?: ValidationRule[];
  acceptTypes?: FileAcceptCategory[];
  maxFileSizeMb?: number | null;
  maxFiles?: number | null;
}

export type ConditionOperator =
  | 'equals'
  | 'not_equals'
  | 'contains'
  | 'not_contains'
  | 'greater_than'
  | 'less_than'
  | 'greater_or_equal'
  | 'less_or_equal'
  | 'is_empty'
  | 'is_not_empty';

export interface QuestionCondition {
  questionStableId: string;
  operator: ConditionOperator;
  value: string;
}

export interface ConditionRuleItem {
  id: string;
  questionStableId: string;
  operator: ConditionOperator;
  value: string;
  connector?: 'AND' | 'OR';
}

export interface ConditionGroup {
  rules: ConditionRuleItem[];
}


export interface SpecialAnswer {
  id: string;
  label: string;
  labelHtml?: string;
  code: string;
  translations?: Record<string, string>;
  translationsHtml?: Record<string, string>;
}

export type DateMode = 'date' | 'time' | 'datetime';
export type DateDefaultMode = 'none' | 'today' | 'now';

export interface HeatmapZone {
  id: string;
  label: string;
  code?: number;
  /** Normalized 0..1 coordinates relative to the photo */
  x: number;
  y: number;
  width: number;
  height: number;
  isExclusive?: boolean;
}

export type LoopSource = 'fixed' | 'question' | 'maOptions' | 'code';

export interface LoopConfig {
  enabled: boolean;
  source: LoopSource;
  fixedCount?: number | null;
  questionStableId?: string | null;
  code?: string | null;
  maxIterations?: number | null;
}

export type FlowActionType = 'skip' | 'skipCurrent' | 'goToEnd' | 'terminate' | 'submit';

export interface FlowAction {
  action: FlowActionType;
  targetStableId?: string;
  targetCode?: string;
  reason?: string;
  message?: string;
}

export interface ButtonOverrides {
  back?: 'show' | 'hide';
  next?: 'show' | 'hide';
}

export interface LoopItem {
  label: string;
  value: unknown;
  code?: number | string | null;
  index: number;
}

export interface LoopContext {
  index: number; // 1-based iteration index
  index0: number; // 0-based
  item: unknown;
  total: number;
  items: unknown[];
}

export interface RenameChange {
  scope: string;
  questionStableId?: string;
  sectionId?: string;
  sectionTitle?: string;
  questionCode?: string;
  field: string;
  description: string;
  count: number;
}

export interface CodeValidationIssue {
  scope: string;
  sectionId?: string;
  sectionTitle?: string;
  questionStableId?: string;
  questionCode?: string;
  field: string;
  line?: number;
  column?: number;
  message: string;
}

export interface QuestionDef {
  stableId: string;
  code: string;
  type: QuestionType;
  label: string;
  labelHtml?: string;
  helpText?: string;
  helpTextHtml?: string;
  placeholder?: string;
  required: boolean;
  hidden?: boolean;
  allowOther?: boolean;
  randomizeOptions?: boolean;
  options?: QuestionOption[];
  gridRows?: QuestionOption[];
  gridColumns?: QuestionOption[];
  yesImageUrl?: string | null;
  noImageUrl?: string | null;
  validation?: QuestionValidation;
  condition?: QuestionCondition | null;
  conditionMode?: 'simple' | 'code';
  conditionGroup?: ConditionGroup | null;
  controlScript?: string | null;
  scoring?: QuestionScoring;
  specialAnswers?: SpecialAnswer[];
  dateMode?: DateMode;
  dateMin?: string | null;
  dateMax?: string | null;
  dateDefault?: DateDefaultMode;
  gpsMode?: 'auto' | 'manual';
  gpsAccuracyLimit?: number | null;
  gpsRequireAccuracy?: boolean;
  gpsDefaultLat?: number | null;
  gpsDefaultLng?: number | null;
  gpsZoom?: number | null;
  heatmapImageUrl?: string | null;
  heatmapImageName?: string | null;
  heatmapZones?: HeatmapZone[];
  heatmapMaxPoints?: number | null;
  heatmapMinPoints?: number | null;
  translations?: Record<string, {
    label?: string;
    labelHtml?: string;
    helpText?: string;
    helpTextHtml?: string;
    placeholder?: string;
  }>;
}

export interface UploadedFileRef {
  fileId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
}

export interface SectionDef {
  id: string;
  title: string;
  titleHtml?: string;
  description?: string;
  descriptionHtml?: string;
  /** Parent chapter id when this section is a sub-chapter in the chapter tree. */
  parentId?: string | null;
  questions: QuestionDef[];
  startScript?: string | null;
  endScript?: string | null;
  validationScript?: string | null;
  validationRules?: ValidationRule[];
  condition?: QuestionCondition | null;
  conditionMode?: 'simple' | 'code';
  conditionGroup?: ConditionGroup | null;
  visibilityScript?: string | null;
  loop?: LoopConfig | null;
  translations?: Record<string, {
    title?: string;
    titleHtml?: string;
    description?: string;
    descriptionHtml?: string;
  }>;
}

export interface PublicFunctionVersion {
  id: string;
  versionNumber: number;
  params: string[];
  description: string;
  code: string;
  changeNote: string;
  createdByName?: string;
  createdAt: string;
}

export interface PublicFunctionRecord {
  id: string;
  name: string;
  params: string[];
  description: string;
  code: string;
  currentVersion: number;
  isActive: boolean;
  createdBy: string;
  createdByName?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ScriptLibraryContext {
  publicFunctions?: Array<{
    name: string;
    params?: string[];
    code: string;
    isActive?: boolean;
  }>;
  privateScript?: string | null;
}

export interface RichTextOverride {
  text?: string;
  html?: string;
  translations?: Record<string, string>;
  translationsHtml?: Record<string, string>;
}

export interface SurveySystemText {
  back?: RichTextOverride;
  next?: RichTextOverride;
  submit?: RichTextOverride;
  submitting?: RichTextOverride;
  required?: RichTextOverride;
  [key: string]: RichTextOverride | undefined;
}

export interface QuestionnaireDefinition {
  defaultLanguage?: string;
  supportedLanguages?: string[];
  titleHtml?: string;
  descriptionHtml?: string;
  thankYouHtml?: string;
  titleTranslations?: Record<string, string>;
  descriptionTranslations?: Record<string, string>;
  thankYouTranslations?: Record<string, string>;
  titleTranslationsHtml?: Record<string, string>;
  descriptionTranslationsHtml?: Record<string, string>;
  thankYouTranslationsHtml?: Record<string, string>;
  systemText?: SurveySystemText;
  scoring?: SurveyScoringConfig;
  sections: SectionDef[];
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: Role;
  isActive: boolean;
}

export interface ProjectSummary {
  id: string;
  name: string;
  description: string;
  status: 'ACTIVE' | 'ARCHIVED';
  ownerId: string;
  ownerName: string;
  startDate: string | null;
  endDate: string | null;
  questionnaireCount: number;
  responseCount: number;
  myRole?: Role;
  createdAt: string;
}

export interface ProjectMember {
  id: string;
  userId: string;
  role: ProjectRole;
  canEditData?: boolean;
  name: string;
  email: string;
}

export interface AnswerEditLog {
  id: string;
  responseId: string;
  questionStableId: string;
  questionCode: string | null;
  questionLabel: string | null;
  oldValue: unknown;
  newValue: unknown;
  oldText: string | null;
  newText: string | null;
  changedBy: string | null;
  changedByName: string | null;
  reason: string;
  changedAt: string;
  isRevert: boolean;
  revertedLogId: string | null;
  responseStatus?: ResponseStatus;
}

export interface QuestionnaireVersion {
  id: string;
  versionNumber: number;
  status: 'DRAFT' | 'PUBLISHED' | 'ARCHIVED';
  changeNote: string;
  definition: QuestionnaireDefinition;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
}

export interface DistributionLink {
  id: string;
  questionnaireId: string;
  slug: string;
  name: string;
  mode: DistributionMode;
  isActive: boolean;
  openAt: string | null;
  closeAt: string | null;
  maxResponses: number | null;
  productionCount?: number;
  quotas?: QuotaRule[];
  quotaConfig?: QuotaConfig;
  singleResponsePerDevice: boolean;
  hasAccessCode: boolean;
  collectIp: boolean;
  publicUrl: string;
  qrDataUrl: string;
}

export interface SurveyResponseRow {
  id: string;
  versionId: string;
  versionNumber: number;
  linkSlug: string | null;
  status: ResponseStatus;
  terminationReason?: string | null;
  isTest?: boolean;
  isFlagged: boolean;
  flagReason: string | null;
  startedAt: string;
  submittedAt: string;
  durationSeconds: number;
  metadata: Record<string, unknown>;
}
