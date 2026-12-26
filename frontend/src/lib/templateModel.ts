/**
 * Survey template model, CSS/JS generation and two-way sync helpers.
 *
 * TemplateModel is the single source of truth for GUI-representable settings.
 * CSS/JS that cannot be represented in the model is preserved separately as
 * customCss / customJs and never overwritten by GUI changes.
 */

export type TemplateDevice = 'web' | 'tablet' | 'phone';
export type ColorKey =
  | 'primary'
  | 'secondary'
  | 'text'
  | 'mutedText'
  | 'surface'
  | 'border'
  | 'background'
  | 'buttonPrimaryBg'
  | 'buttonPrimaryText'
  | 'buttonSecondaryBg'
  | 'buttonSecondaryText'
  | 'hover'
  | 'focus'
  | 'active'
  | 'disabled'
  | 'error'
  | 'success'
  | 'warning';

export interface Spacing {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export type BorderStyle = 'solid' | 'dashed' | 'dotted' | 'none';

export interface ComponentStyle {
  width: string;
  height: string;
  margin: Spacing;
  padding: Spacing;
  borderWidth: number;
  borderStyle: BorderStyle;
  borderColor: string;
  borderRadius: number;
  backgroundColor: string;
  textColor: string;
}

export interface LogoStyle {
  assetId: string | null;
  url: string | null;
  width: number;
  height: number;
  position: 'left' | 'center' | 'right';
  alignment: 'left' | 'center' | 'right';
}

export interface LayoutStyle {
  contentWidth: number;
  sectionGap: number;
  questionGap: number;
  alignment: 'left' | 'center';
  showHeader: boolean;
  showFooter: boolean;
  showProgressBar: boolean;
  showBackButton: boolean;
  showNextButton: boolean;
  backLabel: string;
  nextLabel: string;
  submitLabel: string;
  footerText: string;
  header: ComponentStyle;
  content: ComponentStyle;
  footer: ComponentStyle;
}

export interface BackgroundStyle {
  type: 'solid' | 'gradient' | 'image';
  gradientFrom: string;
  gradientTo: string;
  gradientAngle: number;
  imageAssetId: string | null;
  imageUrl: string | null;
  size: 'cover' | 'contain' | 'auto';
  position: string;
  repeat: 'no-repeat' | 'repeat' | 'repeat-x' | 'repeat-y';
}

export interface TypographyStyle {
  fontFamily: string;
  baseSize: number;
  lineHeight: number;
  headingSize: number;
  questionSize: number;
  questionWeight: number;
  answerSize: number;
  answerWeight: number;
  buttonSize: number;
  buttonWeight: number;
  helpSize: number;
}

export interface AnimationStyle {
  pageTransition: 'none' | 'fade' | 'slide-left' | 'slide-right' | 'zoom';
  elementEffect: 'none' | 'fade-in' | 'fade-up' | 'scale-in';
  durationMs: number;
  delayMs: number;
  easing: string;
}

export interface ComponentStyles {
  question: ComponentStyle;
  answerOption: ComponentStyle;
  optionInput: ComponentStyle;
  grid: ComponentStyle;
  gridCell: ComponentStyle;
  textInput: ComponentStyle;
  buttonPrimary: ComponentStyle;
  buttonSecondary: ComponentStyle;
  progressBar: ComponentStyle;
}

export interface DeviceStyle {
  logo: LogoStyle;
  layout: LayoutStyle;
  colors: Record<ColorKey, string>;
  typography: TypographyStyle;
  background: BackgroundStyle;
  animation: AnimationStyle;
  components: ComponentStyles;
}

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? (T[K] extends Array<unknown> ? T[K] : DeepPartial<T[K]>) : T[K];
};

export interface TemplateModel extends DeviceStyle {
  schemaVersion: 1;
  animation: AnimationStyle;
  devices: {
    tablet: DeepPartial<DeviceStyle>;
    phone: DeepPartial<DeviceStyle>;
  };
  extraConfig?: Record<string, unknown>;
}

export interface ResolvedTemplate {
  id?: string;
  name?: string;
  versionId?: string;
  versionNumber?: number;
  model: TemplateModel;
  customCss: string;
  customJs: string;
}

export interface CodeValidationResult {
  valid: boolean;
  error?: string;
  line?: number;
}

const spacing = (n = 0): Spacing => ({ top: n, right: n, bottom: n, left: n });

const component = (overrides: Partial<ComponentStyle> = {}): ComponentStyle => {
  const base: ComponentStyle = {
    width: 'auto',
    height: 'auto',
    margin: spacing(),
    padding: spacing(),
    borderWidth: 0,
    borderStyle: 'solid',
    borderColor: '#e2e8f0',
    borderRadius: 0,
    backgroundColor: 'transparent',
    textColor: '#0f172a',
  };
  return {
    ...base,
    ...overrides,
    margin: { ...spacing(), ...(overrides.margin || {}) },
    padding: { ...spacing(), ...(overrides.padding || {}) },
  };
};

export const DEFAULT_TEMPLATE_MODEL: TemplateModel = {
  schemaVersion: 1,
  logo: {
    assetId: null,
    url: null,
    width: 160,
    height: 48,
    position: 'left',
    alignment: 'left',
  },
  layout: {
    contentWidth: 720,
    sectionGap: 24,
    questionGap: 16,
    alignment: 'left',
    showHeader: true,
    showFooter: true,
    showProgressBar: true,
    showBackButton: true,
    showNextButton: true,
    backLabel: '',
    nextLabel: '',
    submitLabel: '',
    footerText: '',
    header: component({
      padding: spacing(24),
      borderWidth: 1,
      borderColor: '#e2e8f0',
      borderRadius: 12,
      backgroundColor: '#ffffff',
    }),
    content: component(),
    footer: component({
      padding: spacing(12),
    }),
  },
  colors: {
    primary: '#4f46e5',
    secondary: '#0f172a',
    text: '#0f172a',
    mutedText: '#64748b',
    surface: '#ffffff',
    border: '#e2e8f0',
    background: '#f8fafc',
    buttonPrimaryBg: '#4f46e5',
    buttonPrimaryText: '#ffffff',
    buttonSecondaryBg: '#ffffff',
    buttonSecondaryText: '#334155',
    hover: '#4338ca',
    focus: '#6366f1',
    active: '#3730a3',
    disabled: '#cbd5e1',
    error: '#e11d48',
    success: '#059669',
    warning: '#d97706',
  },
  typography: {
    fontFamily: 'Inter, "Noto Sans Khmer", "Khmer OS", "Khmer OS System", system-ui, sans-serif',
    baseSize: 16,
    lineHeight: 1.5,
    headingSize: 24,
    questionSize: 16,
    questionWeight: 500,
    answerSize: 15,
    answerWeight: 400,
    buttonSize: 14,
    buttonWeight: 500,
    helpSize: 12,
  },
  background: {
    type: 'solid',
    gradientFrom: '#eef2ff',
    gradientTo: '#ffffff',
    gradientAngle: 135,
    imageAssetId: null,
    imageUrl: null,
    size: 'cover',
    position: 'center',
    repeat: 'no-repeat',
  },
  animation: {
    pageTransition: 'fade',
    elementEffect: 'none',
    durationMs: 300,
    delayMs: 0,
    easing: 'ease',
  },
  components: {
    question: component({
      padding: spacing(20),
      borderWidth: 1,
      borderColor: '#e2e8f0',
      borderRadius: 12,
      backgroundColor: '#ffffff',
    }),
    answerOption: component({
      padding: spacing(10),
      borderWidth: 1,
      borderColor: '#e2e8f0',
      borderRadius: 8,
      backgroundColor: '#ffffff',
      textColor: '#1e293b',
    }),
    optionInput: component({ width: '16px', height: '16px', textColor: '#4f46e5' }),
    grid: component({ width: '100%', padding: spacing(8) }),
    gridCell: component({ padding: spacing(6), borderColor: '#e2e8f0' }),
    textInput: component({
      width: '100%',
      padding: spacing(10),
      borderWidth: 1,
      borderColor: '#cbd5e1',
      borderRadius: 8,
      backgroundColor: '#ffffff',
      textColor: '#0f172a',
    }),
    buttonPrimary: component({
      padding: spacing(10),
      borderWidth: 0,
      borderRadius: 8,
      backgroundColor: '#4f46e5',
      textColor: '#ffffff',
    }),
    buttonSecondary: component({
      padding: spacing(10),
      borderWidth: 1,
      borderColor: '#cbd5e1',
      borderRadius: 8,
      backgroundColor: '#ffffff',
      textColor: '#334155',
    }),
    progressBar: component({
      height: '8px',
      backgroundColor: '#4f46e5',
      borderRadius: 9999,
    }),
  },
  devices: {
    tablet: {},
    phone: {},
  },
};

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export function createDefaultModel(): TemplateModel {
  return clone(DEFAULT_TEMPLATE_MODEL);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function deepMerge<T>(base: T, patch: unknown): T {
  if (!isPlainObject(patch)) return clone(base);
  const out: Record<string, unknown> = isPlainObject(base) ? clone(base) : {};
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (isPlainObject(value) && isPlainObject(out[key])) {
      out[key] = deepMerge(out[key], value);
    } else if (value !== null && typeof value === 'object') {
      out[key] = clone(value);
    } else {
      out[key] = value;
    }
  }
  return out as T;
}

/** Merge stored/imported model into defaults so older/partial payloads remain usable. */
export function normalizeTemplateModel(raw: unknown): TemplateModel {
  const merged = deepMerge(createDefaultModel(), raw);
  merged.schemaVersion = 1;
  if (!merged.devices || typeof merged.devices !== 'object') merged.devices = { tablet: {}, phone: {} };
  if (!merged.devices.tablet) merged.devices.tablet = {};
  if (!merged.devices.phone) merged.devices.phone = {};
  return merged;
}

export function getAtPath(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((cur, key) => {
    if (cur && typeof cur === 'object') return (cur as Record<string, unknown>)[key];
    return undefined;
  }, obj);
}

export function setAtPath(obj: unknown, path: string, value: unknown): void {
  const parts = path.split('.');
  let cur = obj as Record<string, unknown>;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const key = parts[i];
    if (!cur[key] || typeof cur[key] !== 'object') cur[key] = {};
    cur = cur[key] as Record<string, unknown>;
  }
  cur[parts[parts.length - 1]] = value;
}

export function deleteAtPath(obj: unknown, path: string): void {
  const parts = path.split('.');
  const stack: Array<{ parent: Record<string, unknown>; key: string }> = [];
  let cur = obj as Record<string, unknown> | undefined;
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (!cur || typeof cur !== 'object') return;
    stack.push({ parent: cur, key: parts[i] });
    cur = cur[parts[i]] as Record<string, unknown> | undefined;
  }
  if (!cur || typeof cur !== 'object') return;
  delete cur[parts[parts.length - 1]];
  for (let i = stack.length - 1; i >= 0; i -= 1) {
    const { parent, key } = stack[i];
    const child = parent[key];
    if (isPlainObject(child) && Object.keys(child).length === 0) delete parent[key];
  }
}

export function getModelForDevice(model: TemplateModel, device: TemplateDevice): TemplateModel {
  const merged = clone(model) as TemplateModel;
  if (device === 'web') return merged;
  const override = model.devices?.[device];
  if (override) {
    for (const section of [
      'logo',
      'layout',
      'colors',
      'typography',
      'background',
      'animation',
      'components',
    ] as const) {
      (merged as unknown as Record<string, unknown>)[section] = deepMerge(
        (merged as unknown as Record<string, unknown>)[section],
        (override as Record<string, unknown>)[section]
      );
    }
  }
  return merged;
}

/**
 * Build the model used for a forced device preview: merge that device's
 * overrides into the base design and strip responsive overrides so the preview
 * always renders the selected device format regardless of the browser window.
 */
export function getModelForPreview(model: TemplateModel, device: TemplateDevice): TemplateModel {
  const merged = getModelForDevice(model, device);
  merged.devices = { tablet: {}, phone: {} };
  return merged;
}

/** Update a path in model; for a non-web device it writes to devices[device] override. */
export function updateModelPath(
  model: TemplateModel,
  device: TemplateDevice,
  path: string,
  value: unknown
): TemplateModel {
  const next = clone(model);
  if (device === 'web') {
    setAtPath(next, path, value);
    return next;
  }
  const deviceRoot = (next.devices?.[device] || {}) as Record<string, unknown>;
  setAtPath(deviceRoot, path, value);
  const baseValue = getAtPath(next, path);
  if (JSON.stringify(baseValue) === JSON.stringify(value)) {
    deleteAtPath(deviceRoot, path);
  }
  next.devices[device] = deviceRoot as DeepPartial<DeviceStyle>;
  return next;
}

export function getModelPathForDevice(model: TemplateModel, device: TemplateDevice, path: string): unknown {
  const baseValue = getAtPath(model, path);
  if (device === 'web') return baseValue;
  const overrideVal = getAtPath(model.devices?.[device] || {}, path);
  if (overrideVal === undefined) return baseValue;
  if (isPlainObject(baseValue) && isPlainObject(overrideVal)) {
    return deepMerge(baseValue, overrideVal);
  }
  return overrideVal;
}

// ---------------------------------------------------------------------------
// Token / rule mapping
// ---------------------------------------------------------------------------

const COLOR_KEYS: ColorKey[] = [
  'primary',
  'secondary',
  'text',
  'mutedText',
  'surface',
  'border',
  'background',
  'buttonPrimaryBg',
  'buttonPrimaryText',
  'buttonSecondaryBg',
  'buttonSecondaryText',
  'hover',
  'focus',
  'active',
  'disabled',
  'error',
  'success',
  'warning',
];

const kebab = (key: string) => key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

const colorToken = (key: ColorKey) => `--sv-color-${kebab(key)}`;

type FieldKind = 'color' | 'length' | 'number' | 'raw' | 'enum' | 'bg-image' | 'justify' | 'background-type';

interface RuleDef {
  path: string;
  selector: string;
  prop: string;
  kind: FieldKind;
  token?: string; // emitted value is var(--sv-...)
  fixed?: string;
  backgroundOnly?: BackgroundStyle['type'][];
}

const rules: RuleDef[] = [];

function addRules(prefix: string, selector: string) {
  const fields: Array<[string, FieldKind]> = [
    ['width', 'raw'],
    ['height', 'raw'],
    ['margin.top', 'length'],
    ['margin.right', 'length'],
    ['margin.bottom', 'length'],
    ['margin.left', 'length'],
    ['padding.top', 'length'],
    ['padding.right', 'length'],
    ['padding.bottom', 'length'],
    ['padding.left', 'length'],
    ['borderWidth', 'length'],
    ['borderStyle', 'enum'],
    ['borderColor', 'color'],
    ['borderRadius', 'length'],
    ['backgroundColor', 'color'],
    ['textColor', 'color'],
  ];
  for (const [field, kind] of fields) {
    const cssProp = field
      .replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)
      .replace('.', '-');
    rules.push({ path: `${prefix}.${field}`, selector, prop: cssProp, kind });
  }
}

// Root / layout
rules.push(
  { path: 'layout.contentWidth', selector: '.sv-root', prop: 'max-width', kind: 'length' },
  { path: 'layout.alignment', selector: '.sv-root', prop: 'text-align', kind: 'enum' },
  { path: 'logo.position', selector: '.sv-logo-wrap', prop: 'justify-content', kind: 'justify' },
  { path: 'logo.alignment', selector: '.sv-header', prop: 'align-items', kind: 'justify' },
  { path: 'logo.width', selector: '.sv-logo', prop: 'width', kind: 'length' },
  { path: 'logo.height', selector: '.sv-logo', prop: 'height', kind: 'length' },
  { path: 'layout.sectionGap', selector: '.sv-section + .sv-section', prop: 'margin-top', kind: 'length' },
  { path: 'layout.questionGap', selector: '.sv-questions', prop: 'gap', kind: 'length' },
  { path: 'background.type', selector: '.sv-root', prop: 'background-image', kind: 'bg-image' },
  { path: 'background.size', selector: '.sv-root', prop: 'background-size', kind: 'raw' },
  { path: 'background.position', selector: '.sv-root', prop: 'background-position', kind: 'raw' },
  { path: 'background.repeat', selector: '.sv-root', prop: 'background-repeat', kind: 'raw' },
  { path: 'colors.background', selector: '.sv-root', prop: 'background-color', kind: 'color', token: '--sv-color-background' }
);

addRules('layout.header', '.sv-header');
addRules('layout.content', '.sv-content');
addRules('layout.footer', '.sv-footer');

// Global typography and color usage
rules.push(
  { path: 'typography.fontFamily', selector: '.sv-root', prop: 'font-family', kind: 'raw', token: '--sv-font-family' },
  { path: 'typography.baseSize', selector: '.sv-root', prop: 'font-size', kind: 'length', token: '--sv-font-size-base' },
  { path: 'typography.lineHeight', selector: '.sv-root', prop: 'line-height', kind: 'number', token: '--sv-line-height' },
  { path: 'typography.headingSize', selector: '.sv-title', prop: 'font-size', kind: 'length' },
  { path: 'typography.questionSize', selector: '.sv-question-label', prop: 'font-size', kind: 'length' },
  { path: 'typography.questionWeight', selector: '.sv-question-label', prop: 'font-weight', kind: 'number' },
  { path: 'typography.answerSize', selector: '.sv-option', prop: 'font-size', kind: 'length' },
  { path: 'typography.answerWeight', selector: '.sv-option', prop: 'font-weight', kind: 'number' },
  { path: 'typography.buttonSize', selector: '.sv-btn', prop: 'font-size', kind: 'length' },
  { path: 'typography.buttonWeight', selector: '.sv-btn', prop: 'font-weight', kind: 'number' },
  { path: 'typography.helpSize', selector: '.sv-help', prop: 'font-size', kind: 'length' },
  { path: 'colors.text', selector: '.sv-root', prop: 'color', kind: 'color', token: '--sv-color-text' },
  { path: 'colors.mutedText', selector: '.sv-help', prop: 'color', kind: 'color', token: '--sv-color-muted-text' },
  { path: 'colors.buttonPrimaryBg', selector: '.sv-btn-next', prop: 'background-color', kind: 'color', token: '--sv-color-button-primary-bg' },
  { path: 'colors.buttonPrimaryText', selector: '.sv-btn-next', prop: 'color', kind: 'color', token: '--sv-color-button-primary-text' },
  { path: 'colors.buttonSecondaryBg', selector: '.sv-btn-back', prop: 'background-color', kind: 'color', token: '--sv-color-button-secondary-bg' },
  { path: 'colors.buttonSecondaryText', selector: '.sv-btn-back', prop: 'color', kind: 'color', token: '--sv-color-button-secondary-text' },
  { path: 'colors.hover', selector: '.sv-btn-next:hover', prop: 'background-color', kind: 'color', token: '--sv-color-hover' },
  { path: 'colors.hover', selector: '.sv-option:hover', prop: 'border-color', kind: 'color', token: '--sv-color-hover' },
  { path: 'colors.focus', selector: '.sv-input:focus', prop: 'border-color', kind: 'color', token: '--sv-color-focus' },
  { path: 'colors.disabled', selector: '.sv-btn:disabled', prop: 'background-color', kind: 'color', token: '--sv-color-disabled' },
  { path: 'colors.error', selector: '.sv-error', prop: 'color', kind: 'color', token: '--sv-color-error' },
  { path: 'colors.success', selector: '.sv-success', prop: 'color', kind: 'color', token: '--sv-color-success' }
);

// Components (note: colors/background of buttons are owned by global color tokens above,
// so component rules still emit component values for borders/padding/radius; explicit
// component backgroundColor/textColor for buttons is emitted under the same selector
// and overrides the token when different from token values; we skip those two fields for
// buttons to avoid duplicate declarations.)
addRules('components.question', '.sv-question');
addRules('components.answerOption', '.sv-option');
addRules('components.optionInput', '.sv-option-input');
addRules('components.grid', '.sv-grid');
addRules('components.gridCell', '.sv-grid-cell');
addRules('components.textInput', '.sv-input');
addRules('components.textInput', '.sv-select');
addRules('components.textInput', '.sv-textarea');
addRules('components.buttonPrimary', '.sv-btn-next');
addRules('components.buttonSecondary', '.sv-btn-back');
addRules('components.progressBar', '.sv-progress-bar');

// Remove button component background/text color duplicates (global token owns these)
for (const selector of ['.sv-btn-next', '.sv-btn-back']) {
  for (let i = rules.length - 1; i >= 0; i -= 1) {
    const r = rules[i];
    if (
      r.selector === selector &&
      (r.path.startsWith('components.buttonPrimary.') || r.path.startsWith('components.buttonSecondary.')) &&
      (r.path.endsWith('.backgroundColor') || r.path.endsWith('.textColor'))
    ) {
      rules.splice(i, 1);
    }
  }
}

const RULE_LOOKUP = new Map<string, RuleDef>();
for (const rule of rules) {
  RULE_LOOKUP.set(`${rule.selector}|${rule.prop}`, rule);
}

const TOKEN_MAP = new Map<string, { path: string; kind: 'color' | 'raw' | 'length' | 'number' }>();
for (const key of COLOR_KEYS) {
  TOKEN_MAP.set(colorToken(key), { path: `colors.${key}`, kind: 'color' });
}
TOKEN_MAP.set('--sv-font-family', { path: 'typography.fontFamily', kind: 'raw' });
TOKEN_MAP.set('--sv-font-size-base', { path: 'typography.baseSize', kind: 'length' });
TOKEN_MAP.set('--sv-line-height', { path: 'typography.lineHeight', kind: 'number' });

const TOKEN_FIELDS = Array.from(TOKEN_MAP.entries()).map(([token, info]) => ({ token, ...info }));

function parseColor(value: string): string | null {
  const v = value.trim();
  if (!v) return null;
  if (/^#[0-9a-fA-F]{3,8}$/.test(v)) return v;
  if (/^(rgb|rgba|hsl|hsla)\([^)]*\)$/.test(v)) return v;
  if (/^[a-zA-Z]+$/.test(v)) return v;
  if (/^var\(--sv-color-[a-z-]+\)$/.test(v)) return v;
  return null;
}

function parseLengthNumber(value: string): number | null {
  const m = value.trim().match(/^(-?\d+(?:\.\d+)?)(px)?$/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function parseValueForKind(kind: FieldKind, rawValue: string): unknown | null {
  const value = rawValue.trim();
  if (!value) return null;
  switch (kind) {
    case 'color':
      return parseColor(value);
    case 'length':
      return parseLengthNumber(value);
    case 'number': {
      const n = Number(value);
      return Number.isFinite(n) ? n : null;
    }
    case 'raw':
      return value;
    case 'enum':
      return value;
    case 'justify': {
      if (value === 'flex-start' || value === 'left') return 'left';
      if (value === 'center') return 'center';
      if (value === 'flex-end' || value === 'right') return 'right';
      return null;
    }
    case 'bg-image':
    case 'background-type':
      return value;
  }
}

function formatValue(kind: FieldKind, value: unknown): string {
  switch (kind) {
    case 'length':
      return `${Number(value) || 0}px`;
    case 'number':
      return String(Number(value) || 0);
    case 'enum':
    case 'raw':
      return String(value ?? '');
    case 'justify':
      return value === 'left' ? 'flex-start' : value === 'right' ? 'flex-end' : 'center';
    default:
      return String(value ?? '');
  }
}

function backgroundImageValue(model: TemplateModel): string {
  const bg = model.background;
  if (bg.type === 'gradient') {
    return `linear-gradient(${bg.gradientAngle}deg, ${bg.gradientFrom}, ${bg.gradientTo})`;
  }
  if (bg.type === 'image' && bg.imageUrl) {
    return `url("${bg.imageUrl.replace(/"/g, '\\"')}")`;
  }
  return 'none';
}

function emitRuleValue(model: TemplateModel, rule: RuleDef): string {
  if (rule.token) {
    // Background-color uses token; background-image handles gradient/image modes.
    return `var(${rule.token})`;
  }
  if (rule.path === 'background.type') return backgroundImageValue(model);
  const value = getAtPath(model, rule.path);
  if (rule.kind === 'justify') return formatValue(rule.kind, value);
  if (rule.kind === 'enum' && rule.path === 'layout.alignment') return String(value ?? 'left');
  return formatValue(rule.kind, value);
}

function generateTokens(model: TemplateModel): string[] {
  return TOKEN_FIELDS.map(({ token, path, kind }) => {
    const value = getAtPath(model, path);
    if (kind === 'length') return `${token}: ${Number(value) || 0}px;`;
    if (kind === 'number') return `${token}: ${Number(value) || 0};`;
    if (kind === 'raw') return `${token}: ${String(value ?? '')};`;
    return `${token}: ${String(value ?? '')};`;
  });
}

function generateRuleBlock(
  model: TemplateModel,
  filter?: (rule: RuleDef) => boolean
): string {
  const grouped = new Map<string, string[]>();
  for (const rule of rules) {
    if (filter && !filter(rule)) continue;
    const value = emitRuleValue(model, rule);
    const list = grouped.get(rule.selector) || [];
    list.push(`  ${rule.prop}: ${value};`);
    grouped.set(rule.selector, list);
  }
  const blocks: string[] = [];
  for (const [selector, decls] of grouped) {
    // A rule might have duplicate selector/prop definitions from aliases; dedupe.
    const seen = new Set<string>();
    const unique = decls.filter((d) => {
      if (seen.has(d)) return false;
      seen.add(d);
      return true;
    });
    blocks.push(`${selector} {\n${unique.join('\n')}\n}`);
  }
  return blocks.join('\n');
}

function generateDeviceOverrides(
  base: TemplateModel,
  device: 'tablet' | 'phone',
  previewPrefix: string
): string | null {
  const override = base.devices?.[device];
  if (!override || Object.keys(override).length === 0) return null;
  const merged = getModelForDevice(base, device);
  const tokenLines: string[] = [];
  for (const { token, path, kind } of TOKEN_FIELDS) {
    const baseVal = getAtPath(base, path);
    const mergedVal = getAtPath(merged, path);
    if (JSON.stringify(baseVal) !== JSON.stringify(mergedVal)) {
      if (kind === 'length') tokenLines.push(`  ${token}: ${Number(mergedVal) || 0}px;`);
      else if (kind === 'number') tokenLines.push(`  ${token}: ${Number(mergedVal) || 0};`);
      else tokenLines.push(`  ${token}: ${String(mergedVal ?? '')};`);
    }
  }
  const changedRules = rules.filter((rule) => {
    const a = JSON.stringify(getAtPath(base, rule.path));
    const b = JSON.stringify(getAtPath(merged, rule.path));
    if (a !== b) return true;
    if (rule.path === 'background.type') return backgroundImageValue(base) !== backgroundImageValue(merged);
    return false;
  });
  const ruleCss = generateRuleBlock(merged, (rule) => changedRules.includes(rule));
  const parts: string[] = [];
  if (tokenLines.length > 0) {
    const rootSelector = previewPrefix ? `${previewPrefix} .sv-root` : '.sv-root';
    parts.push(`${rootSelector} {\n${tokenLines.join('\n')}\n}`);
  }
  if (ruleCss) {
    const prefixed = previewPrefix
      ? ruleCss
          .split(/\n(?=[.#\[])/)
          .map((block) => `${previewPrefix} ${block}`)
          .join('\n')
      : ruleCss;
    parts.push(prefixed);
  }
  if (parts.length === 0) return null;
  return parts.join('\n');
}

export function generateCss(model: TemplateModel): string {
  const blocks: string[] = [];
  blocks.push(`:root {\n${generateTokens(model).map((l) => `  ${l}`).join('\n')}\n}`);
  blocks.push(generateRuleBlock(model));
  for (const device of ['tablet', 'phone'] as const) {
    const mediaQuery =
      device === 'tablet'
        ? '(min-width: 768px) and (max-width: 1023px)'
        : '(max-width: 767px)';
    const media = generateDeviceOverrides(model, device, '');
    if (media) blocks.push(`@media ${mediaQuery} {\n${media}\n}`);
    const preview = generateDeviceOverrides(model, device, `[data-sv-preview-device="${device}"]`);
    if (preview) {
      blocks.push(preview);
    }
  }
  return blocks.join('\n\n');
}

export function buildJsConfig(model: TemplateModel): Record<string, unknown> {
  const config: Record<string, unknown> = {
    animation: { ...model.animation },
    layout: {
      alignment: model.layout.alignment,
      contentWidth: model.layout.contentWidth,
      sectionGap: model.layout.sectionGap,
      questionGap: model.layout.questionGap,
      showHeader: model.layout.showHeader,
      showFooter: model.layout.showFooter,
      showProgressBar: model.layout.showProgressBar,
      showBackButton: model.layout.showBackButton,
      showNextButton: model.layout.showNextButton,
      backLabel: model.layout.backLabel,
      nextLabel: model.layout.nextLabel,
      submitLabel: model.layout.submitLabel,
      footerText: model.layout.footerText,
    },
  };
  if (model.extraConfig) {
    for (const [k, v] of Object.entries(model.extraConfig)) {
      if (!(k in config)) config[k] = v;
    }
  }
  return config;
}

export function generateJavaScript(model: TemplateModel): string {
  return `window.SurveyTemplateConfig = ${JSON.stringify(buildJsConfig(model), null, 2)};`;
}

export const CUSTOM_CSS_MARKER = '/* @sv:custom */';
export const CUSTOM_JS_MARKER = '/* @sv:custom */';
export const MANAGED_CSS_MARKER = '/* @sv:managed */';
export const MANAGED_JS_MARKER = '/* @sv:managed */';

export function composeCss(model: TemplateModel, customCss: string): string {
  const generated = generateCss(model);
  const custom = (customCss || '').trim();
  return `${MANAGED_CSS_MARKER}\n${generated}\n\n${CUSTOM_CSS_MARKER}\n${custom}\n`;
}

export function composeJs(model: TemplateModel, customJs: string): string {
  const generated = generateJavaScript(model);
  const custom = (customJs || '').trim();
  return `${MANAGED_JS_MARKER}\n${generated}\n\n${CUSTOM_JS_MARKER}\n${custom}\n`;
}

// ---------------------------------------------------------------------------
// CSS parsing / validation
// ---------------------------------------------------------------------------

interface CssItem {
  kind: 'comment' | 'rule' | 'at' | 'statement';
  raw: string;
  header: string;
  body?: string;
}

function splitCssItems(src: string): { items: CssItem[]; error?: string } {
  const items: CssItem[] = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    while (i < n && /\s/.test(src[i])) i += 1;
    if (i >= n) break;
    const start = i;
    if (src.startsWith('/*', i)) {
      const end = src.indexOf('*/', i + 2);
      if (end === -1) return { items, error: 'Unterminated comment in CSS' };
      i = end + 2;
      items.push({ kind: 'comment', raw: src.slice(start, i), header: '' });
      continue;
    }
    if (src.startsWith('//', i)) {
      // Not valid CSS; surface as an error.
      return { items, error: `Invalid CSS comment on line ${lineOf(src, i)}` };
    }
    let parenDepth = 0;
    let j = i;
    let braceIndex = -1;
    let semiIndex = -1;
    let quote: string | null = null;
    for (; j < n; j += 1) {
      const ch = src[j];
      if (quote) {
        if (ch === '\\') {
          j += 1;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (src.startsWith('/*', j)) {
        const end = src.indexOf('*/', j + 2);
        if (end === -1) return { items, error: 'Unterminated comment in CSS' };
        j = end + 1;
        continue;
      }
      if (ch === '(') parenDepth += 1;
      else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
      if (parenDepth === 0 && ch === '{') {
        braceIndex = j;
        break;
      }
      if (parenDepth === 0 && ch === ';') {
        semiIndex = j;
        break;
      }
      if (ch === '}' && parenDepth === 0) {
        return { items, error: `Unexpected "}" on line ${lineOf(src, j)}` };
      }
    }
    if (braceIndex !== -1) {
      const header = src.slice(start, braceIndex).trim();
      // Find matching closing brace.
      let depth = 0;
      let k = braceIndex;
      let bodyQuote: string | null = null;
      let found = -1;
      for (; k < n; k += 1) {
        const ch = src[k];
        if (bodyQuote) {
          if (ch === '\\') {
            k += 1;
            continue;
          }
          if (ch === bodyQuote) bodyQuote = null;
          continue;
        }
        if (ch === '"' || ch === "'") {
          bodyQuote = ch;
          continue;
        }
        if (src.startsWith('/*', k)) {
          const end = src.indexOf('*/', k + 2);
          if (end === -1) return { items, error: 'Unterminated comment in CSS' };
          k = end + 1;
          continue;
        }
        if (ch === '{') depth += 1;
        else if (ch === '}') {
          depth -= 1;
          if (depth === 0) {
            found = k;
            break;
          }
        }
      }
      if (found === -1) {
        return { items, error: `Missing closing "}" for "${header.slice(0, 40)}"` };
      }
      const body = src.slice(braceIndex + 1, found);
      const kind: CssItem['kind'] = header.startsWith('@') ? 'at' : 'rule';
      items.push({ kind, raw: src.slice(start, found + 1), header, body });
      i = found + 1;
      continue;
    }
    if (semiIndex !== -1) {
      const raw = src.slice(start, semiIndex + 1);
      items.push({ kind: 'statement', raw, header: src.slice(start, semiIndex).trim() });
      i = semiIndex + 1;
      continue;
    }
    return {
      items,
      error: `Invalid CSS near "${src.slice(start, start + 30).trim().replace(/\s+/g, ' ')}"`,
    };
  }
  return { items };
}

function lineOf(src: string, index: number): number {
  return src.slice(0, index).split('\n').length;
}

function splitDeclarations(body: string): { decls: Array<{ prop: string; value: string; raw: string; important: boolean }>; error?: string } {
  const decls: Array<{ prop: string; value: string; raw: string; important: boolean }> = [];
  let start = 0;
  let quote: string | null = null;
  let paren = 0;
  const pushPart = (part: string) => {
    const raw = part.trim();
    if (!raw || raw.startsWith('/*')) return;
    const colon = raw.indexOf(':');
    if (colon === -1) throw new Error(`Invalid CSS declaration "${raw.slice(0, 40)}"`);
    const prop = raw.slice(0, colon).trim().toLowerCase();
    let value = raw.slice(colon + 1).trim();
    let important = false;
    if (/!important\s*$/i.test(value)) {
      important = true;
      value = value.replace(/!important\s*$/i, '').trim();
    }
    if (!prop || !value) throw new Error(`Invalid CSS declaration "${raw.slice(0, 40)}"`);
    decls.push({ prop, value, raw, important });
  };
  try {
    for (let i = 0; i <= body.length; i += 1) {
      const ch = body[i];
      if (ch && quote) {
        if (ch === '\\') {
          i += 1;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      if (ch === '"' || ch === "'") {
        quote = ch;
        continue;
      }
      if (ch === '(') paren += 1;
      else if (ch === ')') paren -= 1;
      if ((ch === ';' && paren === 0) || i === body.length) {
        pushPart(body.slice(start, i));
        start = i + 1;
      }
    }
  } catch (err) {
    return { decls, error: (err as Error).message };
  }
  return { decls };
}

export function validateCssSyntax(css: string): CodeValidationResult {
  try {
    const top = splitCssItems(css);
    if (top.error) return { valid: false, error: top.error };
    for (const item of top.items) {
      if (item.kind === 'rule') {
        const split = splitDeclarations(item.body || '');
        if (split.error) return { valid: false, error: split.error };
      } else if (item.kind === 'at' && /^@media/i.test(item.header)) {
        const inner = splitCssItems(item.body || '');
        if (inner.error) return { valid: false, error: inner.error };
        for (const sub of inner.items) {
          if (sub.kind === 'rule') {
            const split = splitDeclarations(sub.body || '');
            if (split.error) return { valid: false, error: split.error };
          }
        }
      }
    }
    return { valid: true };
  } catch (err) {
    return { valid: false, error: (err as Error).message };
  }
}

function deviceFromMediaHeader(header: string): 'tablet' | 'phone' | null {
  const normalized = header.replace(/\s+/g, ' ');
  if (/max-width:\s*767px/i.test(normalized)) return 'phone';
  if (/max-width:\s*1023px/i.test(normalized)) return 'tablet';
  return null;
}

function parseBackgroundImageIntoTarget(value: string, bg: Record<string, unknown>): boolean {
  const v = value.trim();
  const gradient = v.match(/^linear-gradient\(\s*(-?\d+(?:\.\d+)?)deg\s*,\s*([^,]+)\s*,\s*([^)]+)\)$/i);
  if (gradient) {
    bg.type = 'gradient';
    bg.gradientAngle = Number(gradient[1]);
    bg.gradientFrom = gradient[2].trim();
    bg.gradientTo = gradient[3].trim();
    return true;
  }
  const urlMatch = v.match(/^url\(\s*["']?(.+?)["']?\s*\)$/i);
  if (urlMatch) {
    bg.type = 'image';
    bg.imageUrl = urlMatch[1];
    return true;
  }
  if (v === 'none') {
    bg.type = 'solid';
    return true;
  }
  return false;
}

export interface CssParseResult {
  model: TemplateModel;
  customCss: string;
  errors: string[];
}

export function parseTemplateCss(css: string, currentModel: TemplateModel): CssParseResult {
  const errors: string[] = [];
  const model = clone(currentModel);
  const defaults = DEFAULT_TEMPLATE_MODEL;

  // Reset all CSS-representable fields in base to defaults so removed declarations
  // do not linger. Preserve non-CSS fields (logo asset, behavior flags, labels, animation, extraConfig).
  const resetPaths = new Set<string>();
  for (const r of rules) resetPaths.add(r.path);
  for (const t of TOKEN_FIELDS) resetPaths.add(t.path);
  for (const path of resetPaths) {
    if (path === 'background.type' || path === 'background.size' || path === 'background.position' || path === 'background.repeat') {
      setAtPath(model, path, getAtPath(defaults, path));
    } else {
      setAtPath(model, path, getAtPath(defaults, path));
    }
  }
  const preservedImageAssetId = model.background.imageAssetId;
  const preservedImageUrl = model.background.imageUrl;
  model.background = deepMerge(clone(defaults.background), {
    imageAssetId: preservedImageAssetId,
    imageUrl: preservedImageUrl,
  });
  model.devices = { tablet: {}, phone: {} };

  const top = splitCssItems(css);
  if (top.error) {
    return { model: currentModel, customCss: '', errors: [top.error] };
  }

  const customParts: string[] = [];

  const normalizeSelector = (sel: string) => sel.replace(/\s+/g, ' ').trim();

  const processRule = (
    selectorRaw: string,
    body: string,
    device: 'tablet' | 'phone' | null
  ): string | null => {
    const selector = normalizeSelector(selectorRaw);
    if (selector.startsWith('[data-sv-preview-device')) {
      return null; // generated preview helper, recomputed on compose
    }
    const declSplit = splitDeclarations(body);
    if (declSplit.error) {
      errors.push(declSplit.error);
      return null;
    }
    const leftover: string[] = [];
    for (const decl of declSplit.decls) {
      const prop = decl.prop;
      const value = decl.value;
      // Tokens
      if (prop.startsWith('--sv-')) {
        const tokenInfo = TOKEN_MAP.get(prop);
        const tokenAllowed = selector === ':root' || selector === '.sv-root';
        if (tokenInfo && tokenAllowed) {
          if (tokenInfo.kind === 'length') {
            const n = parseLengthNumber(value);
            if (n === null) {
              leftover.push(decl.raw);
              continue;
            }
            if (device) setAtPath(model.devices[device] || (model.devices[device] = {}), tokenInfo.path, n);
            else setAtPath(model, tokenInfo.path, n);
          } else if (tokenInfo.kind === 'number') {
            const n = Number(value);
            if (!Number.isFinite(n)) {
              leftover.push(decl.raw);
              continue;
            }
            if (device) setAtPath(model.devices[device] || (model.devices[device] = {}), tokenInfo.path, n);
            else setAtPath(model, tokenInfo.path, n);
          } else {
            const parsed = tokenInfo.kind === 'color' ? parseColor(value) : value;
            if (parsed === null) {
              leftover.push(decl.raw);
              continue;
            }
            if (device) setAtPath(model.devices[device] || (model.devices[device] = {}), tokenInfo.path, parsed);
            else setAtPath(model, tokenInfo.path, parsed);
          }
          continue;
        }
        leftover.push(decl.raw);
        continue;
      }
      const rule = RULE_LOOKUP.get(`${selector}|${prop}`);
      if (!rule) {
        leftover.push(decl.raw);
        continue;
      }
      // var(--token) references: value is owned by token declarations.
      const varMatch = value.match(/^var\((--sv-[a-z0-9-]+)\)$/i);
      if (varMatch) {
        if (TOKEN_MAP.has(varMatch[1])) {
          // If the rule points at a token, do not override model from the rule.
          // Special case: background-image:none must still set background.type=solid.
          if (rule.path === 'background.type' && false) {
            // unreachable
          }
          continue;
        }
        leftover.push(decl.raw);
        continue;
      }
      if (rule.path === 'background.type') {
        if (device) {
          const target = model.devices[device] as Record<string, unknown>;
          const bg = isPlainObject(target.background) ? target.background : {};
          if (!parseBackgroundImageIntoTarget(value, bg)) {
            leftover.push(decl.raw);
            continue;
          }
          target.background = bg;
          model.devices[device] = target as DeepPartial<DeviceStyle>;
        } else {
          const bg = clone(model.background) as unknown as Record<string, unknown>;
          if (!parseBackgroundImageIntoTarget(value, bg)) {
            leftover.push(decl.raw);
            continue;
          }
          model.background = bg as unknown as BackgroundStyle;
        }
        continue;
      }
      if (rule.path === 'colors.background' && value === 'none') {
        leftover.push(decl.raw);
        continue;
      }
      const parsed = parseValueForKind(rule.kind, value);
      if (parsed === null) {
        leftover.push(decl.raw);
        continue;
      }
      let finalValue = parsed;
      if (rule.kind === 'enum' && rule.path === 'layout.alignment') {
        if (parsed !== 'left' && parsed !== 'center') {
          leftover.push(decl.raw);
          continue;
        }
      }
      if (rule.path === 'background.size' && !['cover', 'contain', 'auto'].includes(String(parsed))) {
        // allow arbitrary background-size values by storing as string anyway
        finalValue = parsed;
      }
      if (rule.path === 'background.repeat') {
        // store string as-is
        finalValue = parsed;
      }
      if (rule.path.startsWith('components.') && rule.path.endsWith('.borderStyle')) {
        if (!['solid', 'dashed', 'dotted', 'none'].includes(String(finalValue))) {
          leftover.push(decl.raw);
          continue;
        }
      }
      if (device) {
        const deviceRoot = (model.devices[device] || {}) as Record<string, unknown>;
        setAtPath(deviceRoot, rule.path, finalValue);
        model.devices[device] = deviceRoot as DeepPartial<DeviceStyle>;
      } else {
        setAtPath(model, rule.path, finalValue);
      }
    }
    if (leftover.length === 0) return null;
    return `${selector} {\n  ${leftover.join(';\n  ')};\n}`;
  };

  const processItems = (items: CssItem[], device: 'tablet' | 'phone' | null, sink: string[]) => {
    for (const item of items) {
      if (item.kind === 'comment') {
        // ignore markers and comments
        if (item.raw.includes('@sv:')) continue;
        sink.push(item.raw);
        continue;
      }
      if (item.kind === 'statement') {
        sink.push(item.raw);
        continue;
      }
      if (item.kind === 'rule') {
        const out = processRule(item.header, item.body || '', device);
        if (out) sink.push(out);
        continue;
      }
      if (item.kind === 'at') {
        if (/^@media/i.test(item.header)) {
          const mediaDevice = deviceFromMediaHeader(item.header);
          if (mediaDevice) {
            const inner = splitCssItems(item.body || '');
            if (inner.error) {
              errors.push(inner.error);
              continue;
            }
            const leftover: string[] = [];
            processItems(inner.items, mediaDevice, leftover);
            if (leftover.length > 0) {
              const hasRules = leftover.some((s) => s.includes('{') && !s.trim().startsWith('/*'));
              if (hasRules) {
                sink.push(`${item.header} {\n${leftover.join('\n')}\n}`);
              } else {
                sink.push(...leftover);
              }
            }
            continue;
          }
        }
        // Unknown @-rules (keyframes, font-face, custom media) are preserved verbatim.
        sink.push(item.raw);
      }
    }
  };

  processItems(top.items, null, customParts);

  // Clean up device overrides that equal base values.
  for (const device of ['tablet', 'phone'] as const) {
    const overrides = model.devices[device] as Record<string, unknown>;
    const cleanup = (obj: Record<string, unknown>, baseObj: unknown, pathPrefix: string) => {
      for (const key of Object.keys(obj)) {
        const val = obj[key];
        const baseVal = getAtPath(baseObj, key);
        const fullPath = pathPrefix ? `${pathPrefix}.${key}` : key;
        if (isPlainObject(val) && isPlainObject(baseVal)) {
          cleanup(val, baseVal, fullPath);
          if (Object.keys(val).length === 0) delete obj[key];
        } else if (JSON.stringify(val) === JSON.stringify(baseVal)) {
          delete obj[key];
        }
      }
    };
    cleanup(overrides, model, '');
  }

  return {
    model,
    customCss: customParts.join('\n').trim(),
    errors,
  };
}

// ---------------------------------------------------------------------------
// JavaScript parsing / validation
// ---------------------------------------------------------------------------

export function validateJsSyntax(code: string): CodeValidationResult {
  try {
    // Compile only — never execute. This validates syntax for the browser/Node script grammar.
    // eslint-disable-next-line no-new-func
    new Function(code);
    return { valid: true };
  } catch (err) {
    const message = (err as Error).message || 'JavaScript syntax error';
    const lineMatch = code.split('\n');
    // Best-effort line number extraction from V8 errors ("<anonymous>:3:5").
    const m = String((err as { stack?: string }).stack || '').match(/<anonymous>:(\d+):(\d+)/);
    return {
      valid: false,
      error: message + (m ? ` (line ${m[1]})` : ''),
      line: m ? Number(m[1]) : undefined,
    };
  }
}

interface LooseParseResult {
  value: unknown;
  end: number;
}

function parseLooseLiteral(src: string, start: number): LooseParseResult {
  let i = start;
  const n = src.length;
  const skipWs = () => {
    for (;;) {
      while (i < n && /\s/.test(src[i])) i += 1;
      if (src.startsWith('//', i)) {
        const nl = src.indexOf('\n', i);
        i = nl === -1 ? n : nl + 1;
        continue;
      }
      if (src.startsWith('/*', i)) {
        const end = src.indexOf('*/', i + 2);
        if (end === -1) throw new Error('Unterminated comment');
        i = end + 2;
        continue;
      }
      break;
    }
  };
  const parseString = (): string => {
    const quote = src[i];
    i += 1;
    let out = '';
    while (i < n) {
      const ch = src[i];
      if (ch === '\\') {
        i += 1;
        const esc = src[i];
        if (esc === 'n') out += '\n';
        else if (esc === 't') out += '\t';
        else if (esc === 'r') out += '\r';
        else if (esc === 'u') {
          const hex = src.slice(i + 1, i + 5);
          out += String.fromCharCode(parseInt(hex, 16));
          i += 4;
        } else out += esc ?? '';
        i += 1;
        continue;
      }
      if (ch === quote) {
        i += 1;
        return out;
      }
      out += ch;
      i += 1;
    }
    throw new Error('Unterminated string');
  };
  const parseValue = (): unknown => {
    skipWs();
    if (i >= n) throw new Error('Unexpected end of config');
    const ch = src[i];
    if (ch === '{') {
      i += 1;
      const obj: Record<string, unknown> = {};
      for (;;) {
        skipWs();
        if (src[i] === '}') {
          i += 1;
          return obj;
        }
        let key: string;
        if (src[i] === '"' || src[i] === "'") key = parseString();
        else {
          const m = src.slice(i).match(/^[A-Za-z_$][A-Za-z0-9_$]*/);
          if (!m) throw new Error('Expected object key');
          key = m[0];
          i += key.length;
        }
        skipWs();
        if (src[i] !== ':') throw new Error('Expected ":"');
        i += 1;
        obj[key] = parseValue();
        skipWs();
        if (src[i] === ',') {
          i += 1;
          continue;
        }
        if (src[i] === '}') {
          i += 1;
          return obj;
        }
        throw new Error('Expected "," or "}"');
      }
    }
    if (ch === '[') {
      i += 1;
      const arr: unknown[] = [];
      for (;;) {
        skipWs();
        if (src[i] === ']') {
          i += 1;
          return arr;
        }
        arr.push(parseValue());
        skipWs();
        if (src[i] === ',') {
          i += 1;
          continue;
        }
        if (src[i] === ']') {
          i += 1;
          return arr;
        }
        throw new Error('Expected "," or "]"');
      }
    }
    if (ch === '"' || ch === "'") return parseString();
    if (ch === '-' || (ch >= '0' && ch <= '9') || ch === '.') {
      const m = src.slice(i).match(/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/);
      if (!m) throw new Error('Invalid number');
      i += m[0].length;
      return Number(m[0]);
    }
    const m = src.slice(i).match(/^[A-Za-z_$][A-Za-z0-9_$]*/);
    if (!m) throw new Error('Invalid config value');
    i += m[0].length;
    if (m[0] === 'true') return true;
    if (m[0] === 'false') return false;
    if (m[0] === 'null') return null;
    if (m[0] === 'undefined') return undefined;
    throw new Error(`Unsupported identifier "${m[0]}" in config object`);
  };
  const value = parseValue();
  return { value, end: i };
}

export interface JsParseResult {
  model: TemplateModel;
  customJs: string;
  errors: string[];
}

export function parseTemplateJs(code: string, currentModel: TemplateModel): JsParseResult {
  const syntax = validateJsSyntax(code);
  if (!syntax.valid) {
    return { model: currentModel, customJs: '', errors: [syntax.error || 'Invalid JavaScript syntax'] };
  }
  const model = clone(currentModel);
  let working = code
    .replace(/\/\*\s*@sv:managed\s*\*\//g, '')
    .replace(/\/\*\s*@sv:custom\s*\*\//g, '');
  const match = /window\.SurveyTemplateConfig\s*=\s*/.exec(working);
  if (!match) {
    return { model, customJs: working.trim(), errors: [] };
  }
  let parsed: LooseParseResult;
  try {
    parsed = parseLooseLiteral(working, match.index + match[0].length);
  } catch (err) {
    return {
      model: currentModel,
      customJs: '',
      errors: [`window.SurveyTemplateConfig must be an object literal: ${(err as Error).message}`],
    };
  }
  let end = parsed.end;
  while (end < working.length && /\s/.test(working[end])) end += 1;
  if (working[end] === ';') end += 1;
  const config = parsed.value;
  if (!isPlainObject(config)) {
    return {
      model: currentModel,
      customJs: '',
      errors: ['window.SurveyTemplateConfig must be an object literal'],
    };
  }
  // Apply known config fields.
  if (isPlainObject(config.animation)) {
    const a = config.animation;
    const anim = model.animation;
    if (typeof a.pageTransition === 'string' && ['none', 'fade', 'slide-left', 'slide-right', 'zoom'].includes(a.pageTransition)) {
      anim.pageTransition = a.pageTransition as AnimationStyle['pageTransition'];
    }
    if (typeof a.elementEffect === 'string' && ['none', 'fade-in', 'fade-up', 'scale-in'].includes(a.elementEffect)) {
      anim.elementEffect = a.elementEffect as AnimationStyle['elementEffect'];
    }
    if (typeof a.durationMs === 'number' && Number.isFinite(a.durationMs)) anim.durationMs = a.durationMs;
    if (typeof a.delayMs === 'number' && Number.isFinite(a.delayMs)) anim.delayMs = a.delayMs;
    if (typeof a.easing === 'string') anim.easing = a.easing;
  }
  if (isPlainObject(config.layout)) {
    const l = config.layout;
    const lay = model.layout;
    if (l.alignment === 'left' || l.alignment === 'center') lay.alignment = l.alignment;
    if (typeof l.contentWidth === 'number') lay.contentWidth = l.contentWidth;
    if (typeof l.sectionGap === 'number') lay.sectionGap = l.sectionGap;
    if (typeof l.questionGap === 'number') lay.questionGap = l.questionGap;
    for (const key of ['showHeader', 'showFooter', 'showProgressBar', 'showBackButton', 'showNextButton'] as const) {
      if (typeof l[key] === 'boolean') lay[key] = l[key] as boolean;
    }
    for (const key of ['backLabel', 'nextLabel', 'submitLabel', 'footerText'] as const) {
      if (typeof l[key] === 'string') lay[key] = l[key] as string;
    }
  }
  const extras: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(config)) {
    if (key !== 'animation' && key !== 'layout') extras[key] = value;
  }
  model.extraConfig = Object.keys(extras).length > 0 ? extras : undefined;

  const customJs = (working.slice(0, match.index) + working.slice(end)).trim();
  return { model, customJs, errors: [] };
}

// ---------------------------------------------------------------------------
// Misc helpers
// ---------------------------------------------------------------------------

/** Compose for editor/preview after loading from API. */
export function resolveTemplateSnapshot(template: ResolvedTemplate | null | undefined): ResolvedTemplate | null {
  if (!template) return null;
  return {
    ...template,
    model: normalizeTemplateModel(template.model),
    customCss: template.customCss || '',
    customJs: template.customJs || '',
  };
}

export function extractCodeState(template: ResolvedTemplate | null | undefined): {
  css: string;
  js: string;
  model: TemplateModel;
  customCss: string;
  customJs: string;
} {
  const resolved = resolveTemplateSnapshot(template);
  const model = resolved?.model || createDefaultModel();
  const customCss = resolved?.customCss || '';
  const customJs = resolved?.customJs || '';
  return {
    css: composeCss(model, customCss),
    js: composeJs(model, customJs),
    model,
    customCss,
    customJs,
  };
}

/** Structural CSS that is always applied for template-enabled surveys. */
export const TEMPLATE_BASE_CSS = `
.sv-root {
  box-sizing: border-box;
  margin-left: auto;
  margin-right: auto;
  transition: background-color 200ms ease, color 200ms ease;
}
.sv-root *, .sv-root *::before, .sv-root *::after { box-sizing: border-box; }
.sv-header { display: flex; flex-direction: column; gap: 12px; }
.sv-logo-wrap { display: flex; width: 100%; }
.sv-logo { display: block; object-fit: contain; }
.sv-content { display: flex; flex-direction: column; }
.sv-questions { display: flex; flex-direction: column; }
.sv-question { display: block; }
.sv-options { display: flex; flex-direction: column; gap: 8px; }
.sv-option { display: flex; align-items: flex-start; gap: 10px; cursor: pointer; }
.sv-btn { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
.sv-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.sv-input, .sv-select, .sv-textarea { display: block; width: 100%; }
.sv-progress-track { overflow: hidden; width: 100%; background: #e2e8f0; border-radius: 9999px; }
.sv-progress-bar { height: 8px; transition: width 200ms ease; }
.sv-section + .sv-section { display: block; }
.sv-footer { text-align: center; }
.sv-root[data-sv-anim="fade-in"] .sv-question { animation: sv-fade-in var(--sv-anim-duration, 300ms) var(--sv-anim-easing, ease) var(--sv-anim-delay, 0ms) both; }
.sv-root[data-sv-anim="fade-up"] .sv-question { animation: sv-fade-up var(--sv-anim-duration, 300ms) var(--sv-anim-easing, ease) var(--sv-anim-delay, 0ms) both; }
.sv-root[data-sv-anim="scale-in"] .sv-question { animation: sv-scale-in var(--sv-anim-duration, 300ms) var(--sv-anim-easing, ease) var(--sv-anim-delay, 0ms) both; }
@keyframes sv-fade-in { from { opacity: 0; } to { opacity: 1; } }
@keyframes sv-fade-up { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: translateY(0); } }
@keyframes sv-scale-in { from { opacity: 0; transform: scale(0.97); } to { opacity: 1; transform: scale(1); } }
`;

export function getTemplateRuntimeAttributes(model: TemplateModel): Record<string, string> {
  return {
    'data-sv-anim': model.animation.elementEffect,
    'data-sv-transition': model.animation.pageTransition,
  };
}

// Inline CSS custom properties for animation timing. Kept separate from the
// data-* attributes because JSX expects `style` to be an object, not a string.
export function getTemplateRuntimeStyle(model: TemplateModel): Record<string, string> {
  return {
    '--sv-anim-duration': `${model.animation.durationMs}ms`,
    '--sv-anim-delay': `${model.animation.delayMs}ms`,
    '--sv-anim-easing': model.animation.easing,
  };
}
