import {
  ButtonOverrides,
  CodeValidationIssue,
  ConditionGroup,
  ConditionOperator,
  ConditionRuleItem,
  FlowAction,
  LoopConfig,
  LoopContext,
  QuestionCondition,
  QuestionDef,
  QuestionOption,
  QuestionnaireDefinition,
  RenameChange,
  ScriptLibraryContext,
  SectionDef,
  ValidationRule,
  ValidationSeverity,
} from './types';

export interface QuestionRandomization {
  optionOrder?: string[];
  columnOrder?: string[];
}

export interface ScriptControlResult {
  visible: boolean;
  hiddenOptionIds: Set<string>;
  hiddenRowIds: Set<string>;
  hiddenColumnIds: Set<string>;
  flow: FlowAction | null;
  buttonOverrides: ButtonOverrides;
  /** Randomized option order (option ids) for the current question, set by RandomAnswer(). */
  optionOrder?: string[];
  /** Randomized grid column order (column ids) for the current question, set by RandomGridChoice(). */
  columnOrder?: string[];
  /** Randomization orders requested for any question during this script run. */
  randomizations?: Record<string, QuestionRandomization>;
}

export interface ScriptValidationResult {
  valid: boolean;
  severity?: ValidationSeverity;
  error?: string;
  /** Rich HTML companion for configured validation messages. */
  html?: string;
}

export interface SectionScriptResult {
  visible: boolean;
  hiddenQuestionIds: Set<string>;
  shownQuestionIds: Set<string>;
  updatedAnswers: Record<string, unknown>;
  env: Record<string, unknown>;
  errors: Array<{ severity: ValidationSeverity; message: string }>;
  flow: FlowAction | null;
  buttonOverrides: ButtonOverrides;
  /** Randomization orders requested for questions by the section script. */
  randomizations?: Record<string, QuestionRandomization>;
}

export interface ScriptSyntaxCheckResult {
  valid: boolean;
  error?: string;
  line?: number;
  column?: number;
}

export interface FlowOrderWarning {
  scope: 'QUESTION_CONDITION' | 'QUESTION_CONTROL' | 'QUESTION_VALIDATION' | 'SECTION_START' | 'SECTION_END' | 'SECTION_VALIDATION';
  sectionId: string;
  sectionTitle: string;
  questionStableId?: string;
  questionCode?: string;
  referencedQuestionCode: string;
  referencedQuestionStableId: string;
  message: string;
}

type TokenType =
  | 'IDENT'
  | 'NUMBER'
  | 'STRING'
  | 'OP'
  | 'PUNC'
  | 'EOF';

interface Token {
  type: TokenType;
  value: string;
  pos: number;
  line: number;
  col: number;
}

const KEYWORDS = new Set([
  'if',
  'else',
  'loop',
  'for',
  'foreach',
  'while',
  'in',
  'of',
  'let',
  'var',
  'const',
  'return',
  'break',
  'continue',
  'try',
  'catch',
  'finally',
  'throw',
  'function',
  'new',
  'true',
  'false',
  'null',
  'undefined',
  'and',
  'or',
  'not',
  'contains',
]);

class ScriptSyntaxError extends Error {
  constructor(message: string, public line: number, public column: number) {
    super(`${message} (line ${line}, col ${column})`);
    this.name = 'ScriptSyntaxError';
  }
}

class ScriptRuntimeError extends Error {
  constructor(message: string, public rawValue?: unknown) {
    super(message);
    this.name = 'ScriptRuntimeError';
  }
}

function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  let line = 1;
  let col = 1;
  const n = input.length;

  const advance = (count = 1) => {
    for (let k = 0; k < count && i < n; k++) {
      if (input[i] === '\n') {
        line++;
        col = 1;
      } else {
        col++;
      }
      i++;
    }
  };

  while (i < n) {
    const ch = input[i];

    // Whitespace
    if (/\s/.test(ch)) {
      advance();
      continue;
    }

    // Line comment
    if (ch === '/' && input[i + 1] === '/') {
      advance(2);
      while (i < n && input[i] !== '\n') advance();
      continue;
    }

    // Block comment
    if (ch === '/' && input[i + 1] === '*') {
      const startLine = line;
      const startCol = col;
      advance(2);
      while (i < n && !(input[i] === '*' && input[i + 1] === '/')) advance();
      if (i >= n) {
        throw new ScriptSyntaxError('Unterminated block comment', startLine, startCol);
      }
      advance(2);
      continue;
    }

    // String literal
    if (ch === '"' || ch === "'") {
      const quote = ch;
      const startPos = i;
      const startLine = line;
      const startCol = col;
      advance();
      let str = '';
      while (i < n && input[i] !== quote) {
        if (input[i] === '\\' && i + 1 < n) {
          const next = input[i + 1];
          if (next === 'n') str += '\n';
          else if (next === 't') str += '\t';
          else if (next === 'r') str += '\r';
          else str += next;
          advance(2);
        } else {
          str += input[i];
          advance();
        }
      }
      if (i >= n) {
        throw new ScriptSyntaxError('Unterminated string literal', startLine, startCol);
      }
      advance(); // closing quote
      tokens.push({ type: 'STRING', value: str, pos: startPos, line: startLine, col: startCol });
      continue;
    }

    // Number literal
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(input[i + 1] || ''))) {
      const startPos = i;
      const startLine = line;
      const startCol = col;
      let numStr = '';
      while (i < n && /[0-9]/.test(input[i])) {
        numStr += input[i];
        advance();
      }
      if (input[i] === '.' && input[i + 1] !== '.' && /[0-9]/.test(input[i + 1] || '')) {
        numStr += input[i];
        advance();
        while (i < n && /[0-9]/.test(input[i])) {
          numStr += input[i];
          advance();
        }
      }
      tokens.push({ type: 'NUMBER', value: numStr, pos: startPos, line: startLine, col: startCol });
      continue;
    }

    // Identifier / keyword
    if (/[a-zA-Z_$]/.test(ch)) {
      const startPos = i;
      const startLine = line;
      const startCol = col;
      let ident = '';
      while (i < n && /[a-zA-Z0-9_$]/.test(input[i])) {
        ident += input[i];
        advance();
      }
      const lower = ident.toLowerCase();
      if (lower === 'and') {
        tokens.push({ type: 'OP', value: '&&', pos: startPos, line: startLine, col: startCol });
      } else if (lower === 'or') {
        tokens.push({ type: 'OP', value: '||', pos: startPos, line: startLine, col: startCol });
      } else if (lower === 'not') {
        tokens.push({ type: 'OP', value: '!', pos: startPos, line: startLine, col: startCol });
      } else if (lower === 'contains') {
        tokens.push({ type: 'OP', value: 'contains', pos: startPos, line: startLine, col: startCol });
      } else {
        tokens.push({
          type: 'IDENT',
          value: KEYWORDS.has(lower) ? lower : ident,
          pos: startPos,
          line: startLine,
          col: startCol,
        });
      }
      continue;
    }

    // Multi-char operators
    const startPos = i;
    const startLine = line;
    const startCol = col;
    const two = input.slice(i, i + 2);
    const three = input.slice(i, i + 3);
    if (three === '===' || three === '!==') {
      advance(3);
      tokens.push({ type: 'OP', value: three.slice(0, 2), pos: startPos, line: startLine, col: startCol });
      continue;
    }
    if (
      two === '==' ||
      two === '!=' ||
      two === '<>' ||
      two === '>=' ||
      two === '<=' ||
      two === '&&' ||
      two === '||' ||
      two === '++' ||
      two === '--' ||
      two === '+=' ||
      two === '-=' ||
      two === '*=' ||
      two === '/=' ||
      two === '%=' ||
      two === '=>' ||
      two === '..'
    ) {
      advance(2);
      tokens.push({
        type: 'OP',
        value: two === '<>' ? '!=' : two,
        pos: startPos,
        line: startLine,
        col: startCol,
      });
      continue;
    }

    // Single-char operators
    if ('=<>!+-*/%?'.includes(ch)) {
      advance();
      tokens.push({ type: 'OP', value: ch, pos: startPos, line: startLine, col: startCol });
      continue;
    }

    // Punctuation
    if ('(){}[],.;:'.includes(ch)) {
      advance();
      tokens.push({ type: 'PUNC', value: ch, pos: startPos, line: startLine, col: startCol });
      continue;
    }

    throw new ScriptSyntaxError(`Unexpected character "${ch}"`, startLine, startCol);
  }

  tokens.push({ type: 'EOF', value: '', pos: i, line, col });
  return tokens;
}

// AST nodes
type Expr =
  | { kind: 'literal'; value: unknown }
  | { kind: 'ident'; name: string; line?: number; col?: number }
  | { kind: 'array'; items: Expr[] }
  | { kind: 'object'; entries: Array<{ key: string; value: Expr }> }
  | { kind: 'member'; object: Expr; property: string }
  | { kind: 'index'; object: Expr; index: Expr }
  | { kind: 'callExpr'; callee: Expr; args: Expr[] }
  | { kind: 'methodCall'; object: Expr; method: string; args: Expr[] }
  | { kind: 'fn'; params: string[]; body: Stmt }
  | { kind: 'newExpr'; className: string; args: Expr[] }
  | { kind: 'unary'; op: string; expr: Expr }
  | { kind: 'update'; op: '++' | '--'; target: Expr; prefix: boolean }
  | { kind: 'assignExpr'; op: string; target: Expr; value: Expr }
  | { kind: 'binary'; op: string; left: Expr; right: Expr }
  | { kind: 'ternary'; cond: Expr; whenTrue: Expr; whenFalse: Expr }
  | { kind: 'range'; start: Expr; end: Expr };

type Stmt =
  | { kind: 'block'; body: Stmt[] }
  | { kind: 'if'; cond: Expr; thenBranch: Stmt; elseBranch: Stmt | null }
  | { kind: 'loopIn'; varName: string; iterable: Expr; body: Stmt }
  | { kind: 'for'; init: Stmt | null; cond: Expr | null; update: Expr | null; body: Stmt }
  | { kind: 'while'; cond: Expr; body: Stmt }
  | { kind: 'try'; tryBlock: Stmt; catchVar: string | null; catchBlock: Stmt | null; finallyBlock: Stmt | null }
  | { kind: 'throw'; value: Expr }
  | { kind: 'fnDecl'; name: string; params: string[]; body: Stmt }
  | { kind: 'varDecl'; name: string; value: Expr }
  | { kind: 'seq'; body: Stmt[] }
  | { kind: 'return'; value: Expr | null }
  | { kind: 'break' }
  | { kind: 'continue' }
  | { kind: 'expr'; expr: Expr };

class Parser {
  private pos = 0;

  constructor(private tokens: Token[], private mode: 'script' | 'condition' = 'script') {}

  private peek(offset = 0): Token {
    return this.tokens[Math.min(this.pos + offset, this.tokens.length - 1)];
  }

  private consume(): Token {
    const t = this.tokens[this.pos];
    if (t.type !== 'EOF') this.pos++;
    return t;
  }

  private match(type: TokenType, value?: string): boolean {
    const t = this.peek();
    if (t.type !== type) return false;
    if (value !== undefined && t.value !== value) return false;
    this.pos++;
    return true;
  }

  private expect(type: TokenType, value?: string): Token {
    const t = this.peek();
    if (t.type !== type || (value !== undefined && t.value !== value)) {
      throw new ScriptSyntaxError(
        `Expected ${value ? `"${value}"` : type} near "${t.value || 'end of script'}"`,
        t.line,
        t.col
      );
    }
    return this.consume();
  }

  parseProgram(): Stmt[] {
    const stmts: Stmt[] = [];
    while (this.peek().type !== 'EOF') {
      if (this.match('PUNC', ';')) continue;
      stmts.push(this.parseStatement());
    }
    return stmts;
  }

  private parseStatement(): Stmt {
    const t = this.peek();

    if (t.type === 'PUNC' && t.value === '{') {
      return this.parseBlock();
    }

    if (t.type === 'IDENT' && t.value === 'if') {
      return this.parseIf();
    }

    if (t.type === 'IDENT' && (t.value === 'loop' || t.value === 'for' || t.value === 'foreach')) {
      return this.parseLoop();
    }

    if (t.type === 'IDENT' && t.value === 'while') {
      return this.parseWhile();
    }

    if (t.type === 'IDENT' && t.value === 'try') {
      return this.parseTry();
    }

    if (t.type === 'IDENT' && t.value === 'throw') {
      this.consume();
      const val = this.parseExpr();
      this.match('PUNC', ';');
      return { kind: 'throw', value: val };
    }

    if (t.type === 'IDENT' && t.value === 'function' && this.peek(1).type === 'IDENT') {
      return this.parseFnDecl();
    }

    if (t.type === 'IDENT' && (t.value === 'let' || t.value === 'var' || t.value === 'const')) {
      this.consume();
      const decls: Stmt[] = [];
      do {
        const nameTok = this.expect('IDENT');
        let val: Expr = { kind: 'literal', value: undefined };
        if (this.match('OP', '=')) {
          val = this.parseExpr();
        }
        decls.push({ kind: 'varDecl', name: nameTok.value, value: val });
      } while (this.match('PUNC', ','));
      this.match('PUNC', ';');
      return decls.length === 1 ? decls[0] : { kind: 'seq', body: decls };
    }

    if (t.type === 'IDENT' && t.value === 'return') {
      this.consume();
      if (
        this.peek().type === 'EOF' ||
        (this.peek().type === 'PUNC' && (this.peek().value === ';' || this.peek().value === '}'))
      ) {
        this.match('PUNC', ';');
        return { kind: 'return', value: null };
      }
      const val = this.parseExpr();
      this.match('PUNC', ';');
      return { kind: 'return', value: val };
    }

    if (t.type === 'IDENT' && t.value === 'break') {
      this.consume();
      this.match('PUNC', ';');
      return { kind: 'break' };
    }

    if (t.type === 'IDENT' && t.value === 'continue') {
      this.consume();
      this.match('PUNC', ';');
      return { kind: 'continue' };
    }

    const expr = this.parseExprStatement();
    this.match('PUNC', ';');
    return { kind: 'expr', expr };
  }

  /**
   * Expression in statement position. A single `=` here is an assignment
   * (`total = total + 1;`), whereas inside conditions / return values / arguments
   * `=` keeps its SurveyToGo meaning of equality (`if (Q1 = 2)`).
   */
  private parseExprStatement(): Expr {
    const start = this.pos;
    const t = this.peek();
    if (this.mode !== 'condition' && t.type === 'IDENT' && !KEYWORDS.has(t.value)) {
      try {
        const target = this.parsePostfix();
        const op = this.peek();
        if (
          (target.kind === 'ident' || target.kind === 'member' || target.kind === 'index') &&
          op.type === 'OP' &&
          op.value === '='
        ) {
          this.consume();
          const value = this.parseExpr();
          return { kind: 'assignExpr', op: '=', target, value };
        }
      } catch {
        // fall through and re-parse as a normal expression for a proper error
      }
      this.pos = start;
    }
    return this.parseExpr();
  }

  private parseFnDecl(): Stmt {
    this.expect('IDENT', 'function');
    const nameTok = this.expect('IDENT');
    const params = this.parseParamList();
    const body = this.parseBlock();
    return { kind: 'fnDecl', name: nameTok.value, params, body };
  }

  private parseParamList(): string[] {
    this.expect('PUNC', '(');
    const params: string[] = [];
    while (this.peek().type !== 'EOF' && !(this.peek().type === 'PUNC' && this.peek().value === ')')) {
      params.push(this.expect('IDENT').value);
      if (!this.match('PUNC', ',')) break;
    }
    this.expect('PUNC', ')');
    return params;
  }

  private parseBlock(): Stmt {
    this.expect('PUNC', '{');
    const body: Stmt[] = [];
    while (this.peek().type !== 'EOF' && !(this.peek().type === 'PUNC' && this.peek().value === '}')) {
      if (this.match('PUNC', ';')) continue;
      body.push(this.parseStatement());
    }
    this.expect('PUNC', '}');
    return { kind: 'block', body };
  }

  private parseConditionExpr(): Expr {
    const prevMode = this.mode;
    this.mode = 'condition';
    try {
      if (this.match('PUNC', '(')) {
        const expr = this.parseExpr();
        this.expect('PUNC', ')');
        return expr;
      }
      return this.parseExpr();
    } finally {
      this.mode = prevMode;
    }
  }

  private parseIf(): Stmt {
    this.expect('IDENT', 'if');
    const cond = this.parseConditionExpr();
    const thenBranch =
      this.peek().type === 'PUNC' && this.peek().value === '{'
        ? this.parseBlock()
        : this.parseStatement();
    let elseBranch: Stmt | null = null;
    if (this.peek().type === 'IDENT' && this.peek().value === 'else') {
      this.consume();
      elseBranch =
        this.peek().type === 'PUNC' && this.peek().value === '{'
          ? this.parseBlock()
          : this.parseStatement();
    }
    return { kind: 'if', cond, thenBranch, elseBranch };
  }

  private parseWhile(): Stmt {
    this.expect('IDENT', 'while');
    const cond = this.parseConditionExpr();
    const body =
      this.peek().type === 'PUNC' && this.peek().value === '{'
        ? this.parseBlock()
        : this.parseStatement();
    return { kind: 'while', cond, body };
  }

  private parseTry(): Stmt {
    this.expect('IDENT', 'try');
    const tryBlock = this.parseBlock();
    let catchVar: string | null = null;
    let catchBlock: Stmt | null = null;
    let finallyBlock: Stmt | null = null;

    if (this.peek().type === 'IDENT' && this.peek().value === 'catch') {
      this.consume();
      if (this.match('PUNC', '(')) {
        catchVar = this.expect('IDENT').value;
        this.expect('PUNC', ')');
      }
      catchBlock = this.parseBlock();
    }

    if (this.peek().type === 'IDENT' && this.peek().value === 'finally') {
      this.consume();
      finallyBlock = this.parseBlock();
    }

    if (!catchBlock && !finallyBlock) {
      throw new ScriptSyntaxError('Expected "catch" or "finally" after try block', this.peek().line, this.peek().col);
    }

    return { kind: 'try', tryBlock, catchVar, catchBlock, finallyBlock };
  }

  private parseLoop(): Stmt {
    this.consume(); // loop / for / foreach
    const hasParen = this.match('PUNC', '(');

    // `var in/of iterable`
    if (
      this.peek().type === 'IDENT' &&
      this.peek(1).type === 'IDENT' &&
      (this.peek(1).value === 'in' || this.peek(1).value === 'of')
    ) {
      const varName = this.consume().value;
      this.consume(); // in / of
      const iterable = this.parseExpr();
      if (hasParen) this.expect('PUNC', ')');
      const body =
        this.peek().type === 'PUNC' && this.peek().value === '{'
          ? this.parseBlock()
          : this.parseStatement();
      return { kind: 'loopIn', varName, iterable, body };
    }

    // `let/var/const x in/of iterable`
    if (
      this.peek().type === 'IDENT' &&
      (this.peek().value === 'let' || this.peek().value === 'var' || this.peek().value === 'const') &&
      this.peek(1).type === 'IDENT' &&
      this.peek(2).type === 'IDENT' &&
      (this.peek(2).value === 'in' || this.peek(2).value === 'of')
    ) {
      this.consume();
      const varName = this.consume().value;
      this.consume();
      const iterable = this.parseExpr();
      if (hasParen) this.expect('PUNC', ')');
      const body =
        this.peek().type === 'PUNC' && this.peek().value === '{'
          ? this.parseBlock()
          : this.parseStatement();
      return { kind: 'loopIn', varName, iterable, body };
    }

    // C-style `for (init; cond; update)`
    let init: Stmt | null = null;
    if (!(this.peek().type === 'PUNC' && this.peek().value === ';')) {
      init = this.parseStatement();
    } else {
      this.consume();
    }

    let cond: Expr | null = null;
    if (!(this.peek().type === 'PUNC' && this.peek().value === ';')) {
      const prevMode = this.mode;
      this.mode = 'condition';
      cond = this.parseExpr();
      this.mode = prevMode;
    }
    this.expect('PUNC', ';');

    let update: Expr | null = null;
    if (!(this.peek().type === 'PUNC' && this.peek().value === ')')) {
      update = this.parseExprStatement();
    }
    if (hasParen) this.expect('PUNC', ')');

    const body =
      this.peek().type === 'PUNC' && this.peek().value === '{'
        ? this.parseBlock()
        : this.parseStatement();
    return { kind: 'for', init, cond, update, body };
  }

  private parseExpr(): Expr {
    return this.parseAssign();
  }

  private parseAssign(): Expr {
    const left = this.parseTernary();
    const t = this.peek();

    if (this.mode !== 'condition' && t.type === 'OP') {
      if (t.value === '=' || t.value === '+=' || t.value === '-=' || t.value === '*=' || t.value === '/=' || t.value === '%=') {
        if (left.kind === 'ident' || left.kind === 'member' || left.kind === 'index') {
          this.consume();
          const right = this.parseAssign();
          return { kind: 'assignExpr', op: t.value, target: left, value: right };
        }
      }
    }
    return left;
  }

  private parseTernary(): Expr {
    const cond = this.parseOr();
    if (this.mode !== 'condition' && this.match('OP', '?')) {
      const whenTrue = this.parseExpr();
      this.expect('PUNC', ':');
      const whenFalse = this.parseTernary();
      return { kind: 'ternary', cond, whenTrue, whenFalse };
    }
    return cond;
  }

  private parseOr(): Expr {
    let left = this.parseAnd();
    while (this.peek().type === 'OP' && this.peek().value === '||') {
      this.consume();
      const right = this.parseAnd();
      left = { kind: 'binary', op: '||', left, right };
    }
    return left;
  }

  private parseAnd(): Expr {
    let left = this.parseEquality();
    while (this.peek().type === 'OP' && this.peek().value === '&&') {
      this.consume();
      const right = this.parseEquality();
      left = { kind: 'binary', op: '&&', left, right };
    }
    return left;
  }

  private parseEquality(): Expr {
    let left = this.parseComparison();
    while (
      this.peek().type === 'OP' &&
      (this.peek().value === '==' ||
        this.peek().value === '!=' ||
        this.peek().value === '=')
    ) {
      const op = this.consume().value;
      const right = this.parseComparison();
      left = { kind: 'binary', op: op === '=' ? '==' : op, left, right };
    }
    return left;
  }

  private parseComparison(): Expr {
    let left = this.parseRange();
    while (true) {
      const t = this.peek();
      if (t.type === 'OP' && ['<', '<=', '>', '>=', 'contains'].includes(t.value)) {
        this.consume();
        const right = this.parseRange();
        left = { kind: 'binary', op: t.value, left, right };
      } else if (t.type === 'IDENT' && t.value === 'in') {
        this.consume();
        const right = this.parseRange();
        left = { kind: 'binary', op: 'in', left, right };
      } else if (
        t.type === 'OP' &&
        t.value === '!' &&
        ((this.peek(1).type === 'OP' && this.peek(1).value === 'contains') ||
          (this.peek(1).type === 'IDENT' && this.peek(1).value === 'in'))
      ) {
        this.consume(); // ! / not
        const opTok = this.consume();
        const right = this.parseRange();
        left = {
          kind: 'unary',
          op: '!',
          expr: { kind: 'binary', op: opTok.value, left, right },
        };
      } else {
        break;
      }
    }
    return left;
  }

  private parseRange(): Expr {
    let left = this.parseAdditive();
    if (this.peek().type === 'OP' && this.peek().value === '..') {
      this.consume();
      const right = this.parseAdditive();
      left = { kind: 'range', start: left, end: right };
    }
    return left;
  }

  private parseAdditive(): Expr {
    let left = this.parseMultiplicative();
    while (this.peek().type === 'OP' && (this.peek().value === '+' || this.peek().value === '-')) {
      const op = this.consume().value;
      const right = this.parseMultiplicative();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseMultiplicative(): Expr {
    let left = this.parseUnary();
    while (
      this.peek().type === 'OP' &&
      (this.peek().value === '*' || this.peek().value === '/' || this.peek().value === '%')
    ) {
      const op = this.consume().value;
      const right = this.parseUnary();
      left = { kind: 'binary', op, left, right };
    }
    return left;
  }

  private parseUnary(): Expr {
    const t = this.peek();
    if (t.type === 'OP' && (t.value === '!' || t.value === '-')) {
      const op = this.consume().value;
      return { kind: 'unary', op, expr: this.parseUnary() };
    }
    if (t.type === 'OP' && (t.value === '++' || t.value === '--')) {
      const op = this.consume().value as '++' | '--';
      return { kind: 'update', op, target: this.parsePostfix(), prefix: true };
    }
    return this.parsePostfix();
  }

  private parseArgList(): Expr[] {
    const args: Expr[] = [];
    while (this.peek().type !== 'EOF' && !(this.peek().type === 'PUNC' && this.peek().value === ')')) {
      args.push(this.parseExpr());
      if (!this.match('PUNC', ',')) break;
    }
    this.expect('PUNC', ')');
    return args;
  }

  private parsePostfix(): Expr {
    let expr = this.parsePrimary();
    while (true) {
      if (this.match('PUNC', '.')) {
        const propTok = this.peek();
        const prop =
          propTok.type === 'OP' && propTok.value === 'contains'
            ? this.consume().value
            : this.expect('IDENT').value;
        if (this.match('PUNC', '(')) {
          const args = this.parseArgList();
          expr = { kind: 'methodCall', object: expr, method: prop, args };
        } else {
          expr = { kind: 'member', object: expr, property: prop };
        }
      } else if (this.match('PUNC', '[')) {
        const idx = this.parseExpr();
        this.expect('PUNC', ']');
        expr = { kind: 'index', object: expr, index: idx };
      } else if (this.match('PUNC', '(')) {
        const args = this.parseArgList();
        expr = { kind: 'callExpr', callee: expr, args };
      } else if (
        this.peek().type === 'OP' &&
        (this.peek().value === '++' || this.peek().value === '--') &&
        (expr.kind === 'ident' || expr.kind === 'member' || expr.kind === 'index')
      ) {
        const op = this.consume().value as '++' | '--';
        expr = { kind: 'update', op, target: expr, prefix: false };
      } else {
        break;
      }
    }
    return expr;
  }

  private tryParseArrowParams(): string[] | null {
    const saved = this.pos;
    if (!this.match('PUNC', '(')) return null;
    const params: string[] = [];
    while (this.peek().type !== 'EOF' && !(this.peek().type === 'PUNC' && this.peek().value === ')')) {
      if (this.peek().type !== 'IDENT') {
        this.pos = saved;
        return null;
      }
      params.push(this.consume().value);
      if (!this.match('PUNC', ',')) break;
    }
    if (!this.match('PUNC', ')') || !this.match('OP', '=>')) {
      this.pos = saved;
      return null;
    }
    return params;
  }

  private parseLambdaBody(): Stmt {
    if (this.peek().type === 'PUNC' && this.peek().value === '{') {
      return this.parseBlock();
    }
    const expr = this.parseExpr();
    return { kind: 'return', value: expr };
  }

  private parsePrimary(): Expr {
    const t = this.peek();

    // `contains(list, item)` used as a function call rather than the infix operator
    if (t.type === 'OP' && t.value === 'contains' && this.peek(1).type === 'PUNC' && this.peek(1).value === '(') {
      this.consume();
      return { kind: 'ident', name: 'contains' };
    }

    if (t.type === 'NUMBER') {
      this.consume();
      return { kind: 'literal', value: Number(t.value) };
    }
    if (t.type === 'STRING') {
      this.consume();
      return { kind: 'literal', value: t.value };
    }
    if (t.type === 'IDENT' && t.value === 'true') {
      this.consume();
      return { kind: 'literal', value: true };
    }
    if (t.type === 'IDENT' && t.value === 'false') {
      this.consume();
      return { kind: 'literal', value: false };
    }
    if (t.type === 'IDENT' && t.value === 'null') {
      this.consume();
      return { kind: 'literal', value: null };
    }
    if (t.type === 'IDENT' && t.value === 'undefined') {
      this.consume();
      return { kind: 'literal', value: undefined };
    }

    // Anonymous function: function(a, b) { ... }
    if (t.type === 'IDENT' && t.value === 'function') {
      this.consume();
      const params = this.parseParamList();
      const body = this.parseBlock();
      return { kind: 'fn', params, body };
    }

    // `new Error(...)`
    if (t.type === 'IDENT' && t.value === 'new') {
      this.consume();
      const cls = this.expect('IDENT').value;
      const args = this.match('PUNC', '(') ? this.parseArgList() : [];
      return { kind: 'newExpr', className: cls, args };
    }

    // Arrow function with parens: `(a, b) => ...` or `() => ...`
    if (t.type === 'PUNC' && t.value === '(') {
      const arrowParams = this.tryParseArrowParams();
      if (arrowParams !== null) {
        const body = this.parseLambdaBody();
        return { kind: 'fn', params: arrowParams, body };
      }
      this.consume(); // '('
      const expr = this.parseExpr();
      this.expect('PUNC', ')');
      return expr;
    }

    // Array literal
    if (this.match('PUNC', '[')) {
      const items: Expr[] = [];
      while (this.peek().type !== 'EOF' && !(this.peek().type === 'PUNC' && this.peek().value === ']')) {
        items.push(this.parseExpr());
        if (!this.match('PUNC', ',')) break;
      }
      this.expect('PUNC', ']');
      return { kind: 'array', items };
    }

    // Object literal `{ key: val, ... }`
    if (this.mode !== 'condition' && this.match('PUNC', '{')) {
      const entries: Array<{ key: string; value: Expr }> = [];
      while (this.peek().type !== 'EOF' && !(this.peek().type === 'PUNC' && this.peek().value === '}')) {
        const keyTok = this.peek();
        if (keyTok.type !== 'IDENT' && keyTok.type !== 'STRING') {
          throw new ScriptSyntaxError('Expected object key', keyTok.line, keyTok.col);
        }
        this.consume();
        this.expect('PUNC', ':');
        const value = this.parseExpr();
        entries.push({ key: keyTok.value, value });
        if (!this.match('PUNC', ',')) break;
      }
      this.expect('PUNC', '}');
      return { kind: 'object', entries };
    }

    // Single-param arrow function `x => ...`
    if (t.type === 'IDENT' && this.peek(1).type === 'OP' && this.peek(1).value === '=>') {
      const param = this.consume().value;
      this.consume(); // =>
      const body = this.parseLambdaBody();
      return { kind: 'fn', params: [param], body };
    }

    if (t.type === 'IDENT') {
      this.consume();
      return { kind: 'ident', name: t.value, line: t.line, col: t.col } as Expr;
    }

    throw new ScriptSyntaxError(`Unexpected token "${t.value || t.type}"`, t.line, t.col);
  }
}

interface QuestionAnswerSummary {
  raw: unknown;
  primary: unknown;
  codes: number[];
  ids: string[];
  labels: string[];
  text: string;
  count: number;
  isEmpty: boolean;
  stableId?: string;
  code?: string;
}

function summarizeAnswer(q: QuestionDef | undefined, raw: unknown): QuestionAnswerSummary {
  const summary = summarizeAnswerCore(q, raw);
  // Always expose the source question identity so scripts can pass a question
  // reference (e.g. skip(Q_TARGET)) regardless of the answer type.
  return { ...summary, stableId: q?.stableId, code: q?.code };
}

function summarizeAnswerCore(q: QuestionDef | undefined, raw: unknown): QuestionAnswerSummary {
  if (raw === undefined || raw === null || raw === '') {
    return { raw, primary: null, codes: [], ids: [], labels: [], text: '', count: 0, isEmpty: true };
  }

  const valObj =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : null;

  const inner = valObj && 'value' in valObj ? valObj.value : raw;

  const baseIds = { stableId: q?.stableId, code: q?.code };

  // Special answer object: { special: 'DK' }
  if (valObj && typeof valObj.special === 'string' && valObj.special !== '') {
    const sp = valObj.special;
    const matched = (q?.specialAnswers || []).find((a) => a.code === sp || a.id === sp);
    return {
      raw,
      primary: sp,
      codes: [],
      ids: [sp],
      labels: [matched?.label || String(valObj.specialLabel || sp)],
      text: matched?.label || String(valObj.specialLabel || sp),
      count: 1,
      isEmpty: false,
      ...baseIds,
    };
  }

  if (inner === undefined || inner === null || inner === '') {
    return { raw, primary: null, codes: [], ids: [], labels: [], text: '', count: 0, isEmpty: true, ...baseIds };
  }

  if (q && q.type === 'GPS' && valObj && typeof valObj === 'object') {
    const lat = (valObj as Record<string, unknown>).latitude;
    const lng = (valObj as Record<string, unknown>).longitude;
    if (lat != null && lng != null) {
      const txt = `${lat}, ${lng}`;
      return { raw, primary: txt, codes: [], ids: [txt], labels: [txt], text: txt, count: 1, isEmpty: false, ...baseIds };
    }
  }

  if (q && q.type === 'PHOTO_HEATMAP' && valObj && Array.isArray((valObj as Record<string, unknown>).points)) {
    const pts = (valObj as { points: unknown[] }).points;
    const txt = pts.length > 0 ? `${pts.length} point(s)` : '';
    return {
      raw,
      primary: pts,
      codes: [],
      ids: pts.map((_, i) => String(i + 1)),
      labels: pts.map((_, i) => String(i + 1)),
      text: txt,
      count: pts.length,
      isEmpty: pts.length === 0,
      ...baseIds,
    };
  }

  if (q && (q.type === 'SINGLE_CHOICE' || q.type === 'DROPDOWN')) {
    const id = String(inner);
    const opt = (q.options || []).find((o) => o.id === id || String(o.code) === id);
    if (opt) {
      return {
        raw,
        primary: opt.code,
        codes: [opt.code],
        ids: [opt.id],
        labels: [opt.label],
        text: opt.label,
        count: 1,
        isEmpty: false,
      };
    }
    return {
      raw,
      primary: id,
      codes: [],
      ids: [id],
      labels: [id],
      text: String(valObj?.otherText || id),
      count: 1,
      isEmpty: false,
    };
  }

  if (q && q.type === 'MULTIPLE_CHOICE') {
    const arr = Array.isArray(inner) ? inner.map(String) : [];
    const opts = q.options || [];
    const matched = arr.map((id) => opts.find((o) => o.id === id || String(o.code) === id));
    const codes = matched.filter((m): m is QuestionOption => Boolean(m)).map((m) => m.code);
    const labels = arr.map((id, idx) => matched[idx]?.label || id);
    return {
      raw,
      primary: codes.length > 0 ? codes : arr,
      codes,
      ids: arr,
      labels,
      text: labels.join('; '),
      count: arr.length,
      isEmpty: arr.length === 0,
    };
  }

  if (q && q.type === 'YES_NO') {
    const upper = String(inner).toUpperCase();
    return {
      raw,
      primary: upper,
      codes: [upper === 'YES' ? 1 : 0],
      ids: [upper],
      labels: [upper],
      text: upper,
      count: 1,
      isEmpty: false,
    };
  }

  if (q && (q.type === 'NUMBER' || q.type === 'RATING')) {
    const num = Number(inner);
    return {
      raw,
      primary: Number.isFinite(num) ? num : inner,
      codes: Number.isFinite(num) ? [num] : [],
      ids: [],
      labels: [String(inner)],
      text: String(inner),
      count: 1,
      isEmpty: false,
    };
  }

  if (q && (q.type === 'GRID_SINGLE' || q.type === 'GRID_MULTI')) {
    const gridVals =
      valObj && 'values' in valObj && typeof valObj.values === 'object' && valObj.values !== null
        ? (valObj.values as Record<string, unknown>)
        : valObj || {};
    const entries = Object.entries(gridVals).filter(([k, v]) => {
      if (k === 'specifyTexts') return false;
      if (Array.isArray(v)) return v.length > 0;
      return v !== undefined && v !== null && String(v) !== '';
    });
    return {
      raw,
      primary: gridVals,
      codes: [],
      ids: entries.map(([k]) => k),
      labels: entries.map(([k, v]) => `${k}:${Array.isArray(v) ? v.join(',') : String(v)}`),
      text: entries.map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : String(v)}`).join('; '),
      count: entries.length,
      isEmpty: entries.length === 0,
    };
  }

  if (q && q.type === 'FILE_UPLOAD') {
    const files = Array.isArray(inner) ? inner : [inner];
    const names = files
      .map((f) =>
        typeof f === 'object' && f !== null && 'originalName' in f
          ? String((f as { originalName: string }).originalName)
          : String(f)
      )
      .filter(Boolean);
    return {
      raw,
      primary: files,
      codes: [],
      ids: names,
      labels: names,
      text: names.join('; '),
      count: names.length,
      isEmpty: names.length === 0,
    };
  }

  if (Array.isArray(inner)) {
    return {
      raw,
      primary: inner,
      codes: [],
      ids: inner.map(String),
      labels: inner.map(String),
      text: inner.map(String).join('; '),
      count: inner.length,
      isEmpty: inner.length === 0,
    };
  }

  const str = String(inner);
  return {
    raw,
    primary: str,
    codes: [],
    ids: [str],
    labels: [str],
    text: str,
    count: str.trim() ? 1 : 0,
    isEmpty: str.trim() === '',
  };
}

class ReturnSignal {
  constructor(public value: unknown) {}
}
class BreakSignal {}
class ContinueSignal {}

interface ScriptFnValue {
  __scriptFn: true;
  name: string;
  params: string[];
  body: Stmt;
  closure: Scope;
}

interface Scope {
  vars: Record<string, unknown>;
  parent: Scope | null;
}

function isSummaryObject(v: unknown): v is { __summary: QuestionAnswerSummary } {
  return typeof v === 'object' && v !== null && '__summary' in v;
}

function isScriptFn(v: unknown): v is ScriptFnValue {
  return typeof v === 'object' && v !== null && '__scriptFn' in v;
}

function unwrapVal(v: unknown): unknown {
  if (isSummaryObject(v)) return v.__summary.primary;
  return v;
}

function formatValueForDisplay(v: unknown): string {
  if (isSummaryObject(v)) {
    const s = v.__summary;
    if (s.isEmpty) return '';
    return s.text || (s.primary != null ? String(s.primary) : '');
  }
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.map((x) => formatValueForDisplay(x)).join(', ');
  if (typeof v === 'object' && 'message' in (v as Record<string, unknown>)) {
    return String((v as { message: unknown }).message);
  }
  if (typeof v === 'object' && 'label' in (v as Record<string, unknown>)) {
    return String((v as { label: unknown }).label ?? '');
  }
  if (typeof v === 'object' && 'special' in (v as Record<string, unknown>)) {
    return String((v as { special: unknown }).special ?? '');
  }
  if (typeof v === 'object' && ('latitude' in (v as Record<string, unknown>) || 'points' in (v as Record<string, unknown>))) {
    return '';
  }
  return String(v);
}

export function formatPipedTemplate(template: string, args: unknown[]): string {
  return template.replace(/\{(\d+)\}/g, (_match, idxStr) => {
    const idx = Number(idxStr);
    if (idx < 0 || idx >= args.length) return '';
    return formatValueForDisplay(args[idx]);
  });
}

/**
 * Resolves inline piping placeholders in survey text, e.g. {Q1}, {Q1.text}, {Q1.code}, or {varName}.
 */
export function resolvePipedText(
  text: string | undefined | null,
  allQuestions: QuestionDef[],
  answers: Record<string, unknown>,
  env: Record<string, unknown> = {},
  loop?: { item?: unknown; index?: number; index0?: number } | null
): string {
  if (!text) return '';
  if (!text.includes('{')) return text;

  const loopItem = loop && 'item' in loop ? loop.item : env.loopItem;
  const loopIndex = loop?.index ?? (env.loopIndex as number | undefined);
  const loopIndex0 = loop?.index0 ?? (env.loopIndex0 as number | undefined);

  return text.replace(/\{(\d+)(?:\.([a-zA-Z_$][a-zA-Z0-9_$]*))?\}|\{([a-zA-Z_$][a-zA-Z0-9_$]*)(?:\.([a-zA-Z_$][a-zA-Z0-9_$]*))?\}/g, (match, numIdx, numProp, ident, prop) => {
    // Loop piping: {0} => current loop item; {1}.. => positional env loop items when available
    if (numIdx !== undefined) {
      const idx = Number(numIdx);
      let v: unknown;
      if (idx === 0 && loopItem !== undefined) {
        v = loopItem;
      } else if (Array.isArray(env.loopItems) && idx < (env.loopItems as unknown[]).length) {
        v = (env.loopItems as unknown[])[idx];
      } else {
        return match;
      }
      if (numProp && v && typeof v === 'object') {
        return formatValueForDisplay((v as Record<string, unknown>)[numProp]);
      }
      return formatValueForDisplay(v);
    }

    const lowerIdent = String(ident).toLowerCase();

    if (lowerIdent === 'index' || lowerIdent === 'loopindex' || lowerIdent === 'idx' || lowerIdent === 'i') {
      if (loopIndex !== undefined && loopIndex !== null) return String(loopIndex);
      return match;
    }
    if (lowerIdent === 'loopindex0') {
      if (loopIndex0 !== undefined && loopIndex0 !== null) return String(loopIndex0);
      return match;
    }

    // Check script env variables first
    if (Object.prototype.hasOwnProperty.call(env, ident)) {
      const v = env[ident];
      if (prop && v && typeof v === 'object') {
        return formatValueForDisplay((v as Record<string, unknown>)[prop]);
      }
      return formatValueForDisplay(v);
    }

    const targetQ = allQuestions.find(
      (q) => q.code.toLowerCase() === lowerIdent || q.stableId === ident
    );
    if (!targetQ) return match;

    const summary = summarizeAnswer(targetQ, answers[targetQ.stableId]);
    if (summary.isEmpty) return '';
    if (!prop) return summary.text || formatValueForDisplay(summary.primary);

    const p = prop.toLowerCase();
    if (p === 'code' || p === 'value') return formatValueForDisplay(summary.primary);
    if (p === 'codes') return summary.codes.join(', ');
    if (p === 'text' || p === 'label') return summary.text;
    if (p === 'count' || p === 'length') return String(summary.count);
    return summary.text;
  });
}

function deepArrayEquals(a: unknown[], b: unknown[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!looseEquals(a[i], b[i])) return false;
  }
  return true;
}

function looseEquals(aRaw: unknown, bRaw: unknown): boolean {
  if (isSummaryObject(aRaw) && !isSummaryObject(bRaw)) {
    const s = aRaw.__summary;
    if (s.isEmpty) return bRaw === null || bRaw === '' || bRaw === undefined;
    if (typeof bRaw === 'number') {
      if (s.codes.includes(bRaw)) return true;
      return Number(s.primary) === bRaw;
    }
    const bStr = String(bRaw);
    if (
      String(s.primary) === bStr ||
      s.ids.includes(bStr) ||
      s.labels.some((l) => l.toLowerCase() === bStr.toLowerCase()) ||
      s.codes.some((c) => String(c) === bStr)
    ) {
      return true;
    }
    return false;
  }
  if (isSummaryObject(bRaw) && !isSummaryObject(aRaw)) {
    return looseEquals(bRaw, aRaw);
  }
  const a = unwrapVal(aRaw);
  const b = unwrapVal(bRaw);
  if (Array.isArray(a) && Array.isArray(b)) {
    return deepArrayEquals(a, b);
  }
  if (a === b) return true;
  if (a == null || b == null) return a == null && b == null;
  if (typeof a === 'number' && typeof b === 'string' && b.trim() !== '') {
    return a === Number(b);
  }
  if (typeof b === 'number' && typeof a === 'string' && a.trim() !== '') {
    return Number(a) === b;
  }
  return String(a) === String(b);
}

function looseContains(containerRaw: unknown, itemRaw: unknown): boolean {
  const item = unwrapVal(itemRaw);
  if (isSummaryObject(containerRaw)) {
    const s = containerRaw.__summary;
    if (typeof item === 'number') {
      if (s.codes.includes(item)) return true;
    }
    const itemStr = String(item);
    if (
      s.codes.some((c) => String(c) === itemStr) ||
      s.ids.includes(itemStr) ||
      s.labels.some((l) => l.toLowerCase() === itemStr.toLowerCase())
    ) {
      return true;
    }
    return s.text.toLowerCase().includes(itemStr.toLowerCase());
  }
  const container = unwrapVal(containerRaw);
  if (Array.isArray(container)) {
    return container.some((el) => looseEquals(el, item));
  }
  if (container == null) return false;
  return String(container).toLowerCase().includes(String(item).toLowerCase());
}

export function validateScriptSyntax(script: string): ScriptSyntaxCheckResult {
  const trimmed = script.trim();
  if (!trimmed) return { valid: true };
  try {
    const tokens = tokenize(trimmed);
    const parser = new Parser(tokens);
    parser.parseProgram();
    return { valid: true };
  } catch (err) {
    if (err instanceof ScriptSyntaxError) {
      return { valid: false, error: err.message, line: err.line, column: err.column };
    }
    return { valid: false, error: err instanceof Error ? err.message : 'Syntax error' };
  }
}

export function extractDeclaredFunctionNames(script: string): string[] {
  const trimmed = script.trim();
  if (!trimmed) return [];
  try {
    const tokens = tokenize(trimmed);
    const stmts = new Parser(tokens).parseProgram();
    const names: string[] = [];
    for (const s of stmts) {
      if (s.kind === 'fnDecl' && !names.includes(s.name)) {
        names.push(s.name);
      }
    }
    return names;
  } catch {
    return [];
  }
}

interface ExecRuntime {
  question?: QuestionDef;
  section?: SectionDef;
  allQuestions: QuestionDef[];
  answers: Record<string, unknown>;
  rootScope: Scope;
  functions: Map<string, ScriptFnValue>;
  steps: number;
  maxSteps: number;
  validationOutcome: { decided: boolean; valid: boolean; severity?: ValidationSeverity; error?: string };
  controlOutcome: {
    visible: boolean;
    hiddenOptionIds: Set<string>;
    hiddenRowIds: Set<string>;
    hiddenColumnIds: Set<string>;
  };
  sectionOutcome: {
    visible: boolean;
    hiddenQuestionIds: Set<string>;
    shownQuestionIds: Set<string>;
    updatedAnswers: Record<string, unknown>;
    errors: Array<{ severity: ValidationSeverity; message: string }>;
  };
  flowOutcome: {
    flow: FlowAction | null;
    buttonOverrides: ButtonOverrides;
  };
  randomSeed: number | string;
  randomOutcome: Map<string, QuestionRandomization>;
}

function getScopeVar(scope: Scope, name: string): { found: boolean; value: unknown } {
  let cur: Scope | null = scope;
  while (cur) {
    if (Object.prototype.hasOwnProperty.call(cur.vars, name)) {
      return { found: true, value: cur.vars[name] };
    }
    cur = cur.parent;
  }
  return { found: false, value: undefined };
}

function setScopeVar(scope: Scope, name: string, value: unknown): void {
  let cur: Scope | null = scope;
  while (cur) {
    if (Object.prototype.hasOwnProperty.call(cur.vars, name)) {
      cur.vars[name] = value;
      return;
    }
    cur = cur.parent;
  }
  scope.vars[name] = value;
}

function resolveOptionMatches(list: QuestionOption[], args: unknown[]): QuestionOption[] {
  const flatArgs: unknown[] = [];
  for (const a of args) {
    const u = unwrapVal(a);
    if (Array.isArray(u)) flatArgs.push(...u);
    else flatArgs.push(u);
  }
  const matched: QuestionOption[] = [];
  for (const rawTarget of flatArgs) {
    if (rawTarget === null || rawTarget === undefined) continue;
    if (typeof rawTarget === 'object' && 'id' in (rawTarget as Record<string, unknown>)) {
      const id = String((rawTarget as Record<string, unknown>).id);
      const found = list.find((o) => o.id === id);
      if (found) matched.push(found);
      continue;
    }
    const targetStr = String(rawTarget);
    for (const o of list) {
      if (
        o.id === targetStr ||
        String(o.code) === targetStr ||
        o.label.toLowerCase() === targetStr.toLowerCase()
      ) {
        matched.push(o);
      }
    }
  }
  return matched;
}

function resolveQuestionByCodeOrId(
  allQuestions: QuestionDef[],
  ref: unknown,
  currentQuestion?: QuestionDef
): QuestionDef | undefined {
  // Question summary objects (e.g. `this`, `Q1`) carry the source stableId.
  if (isSummaryObject(ref)) {
    const sid = ref.__summary.stableId;
    if (sid) {
      const found = allQuestions.find((q) => q.stableId === sid);
      if (found) return found;
    }
  }
  if (ref && typeof ref === 'object' && !Array.isArray(ref)) {
    const rec = ref as Record<string, unknown>;
    if (typeof rec.stableId === 'string') {
      const found = allQuestions.find((q) => q.stableId === rec.stableId);
      if (found) return found;
    }
    if (typeof rec.code === 'string') {
      const code = rec.code.toLowerCase();
      const found = allQuestions.find((q) => q.code.toLowerCase() === code);
      if (found) return found;
    }
  }
  const str = String(ref ?? '').trim();
  if (!str) return undefined;
  const lower = str.toLowerCase();
  // Allow using the current question without hard-coding its code.
  if ((lower === 'this' || lower === 'current') && currentQuestion) {
    return currentQuestion;
  }
  return allQuestions.find((q) => q.code.toLowerCase() === lower || q.stableId === str);
}

function lookupVariable(rt: ExecRuntime, scope: Scope, name: string): unknown {
  const scoped = getScopeVar(scope, name);
  if (scoped.found) return scoped.value;

  const fnExact = rt.functions.get(name) || rt.functions.get(name.toLowerCase());
  if (fnExact) return fnExact;

  const lower = name.toLowerCase();
  if (rt.question && (lower === 'this' || lower === 'value' || lower === 'answer' || lower === 'current')) {
    return { __summary: summarizeAnswer(rt.question, rt.answers[rt.question.stableId]) };
  }

  if (rt.question && lower === 'options') {
    return (rt.question.options || []).map((o, idx) => ({
      id: o.id,
      code: o.code,
      label: o.label,
      index: idx + 1,
    }));
  }

  if (rt.question && lower === 'rows') {
    return (rt.question.gridRows || []).map((o, idx) => ({
      id: o.id,
      code: o.code,
      label: o.label,
      index: idx + 1,
    }));
  }

  if (rt.question && (lower === 'columns' || lower === 'cols')) {
    return (rt.question.gridColumns || []).map((o, idx) => ({
      id: o.id,
      code: o.code,
      label: o.label,
      index: idx + 1,
    }));
  }

  if (lower === 'loopitem' || lower === 'item') {
    return rt.rootScope.vars.loopItem;
  }
  if (lower === 'loopindex' || lower === 'index') {
    return rt.rootScope.vars.loopIndex;
  }
  if (lower === 'loopindex0') {
    return rt.rootScope.vars.loopIndex0;
  }
  if (lower === 'loopitems') {
    return rt.rootScope.vars.loopItems;
  }
  if (lower === 'looptotal' || lower === 'loopcount') {
    return rt.rootScope.vars.loopTotal;
  }

  if (lower === 'math') {
    return { __mathNS: true };
  }
  if (lower === 'json') {
    return { __jsonNS: true };
  }

  // Lookup by question code (case-insensitive, e.g., Q3, q3) or stableId
  const targetQ = rt.allQuestions.find(
    (q) => q.code.toLowerCase() === lower || q.stableId === name
  );
  if (targetQ) {
    return { __summary: summarizeAnswer(targetQ, rt.answers[targetQ.stableId]) };
  }

  return undefined;
}

function invokeScriptFn(rt: ExecRuntime, fn: ScriptFnValue, args: unknown[]): unknown {
  const fnScope: Scope = { vars: {}, parent: fn.closure };
  for (let i = 0; i < fn.params.length; i++) {
    fnScope.vars[fn.params[i]] = args[i];
  }
  try {
    const res = execStmt(rt, fnScope, fn.body);
    return unwrapVal(res);
  } catch (sig) {
    if (sig instanceof ReturnSignal) {
      return sig.value;
    }
    throw sig;
  }
}

function hashRandomSeed(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffleDeterministic<T>(items: T[], seedKey: string): T[] {
  const arr = [...items];
  const rng = mulberry32(hashRandomSeed(seedKey));
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Deterministic shuffle used by RandomAnswer() / RandomGridChoice().
 * Options whose code is listed in excludeCodes keep their original slot;
 * all other options are shuffled among the remaining slots.
 */
export function computeRandomizedOrderIds(
  options: Array<{ id: string; code: number }>,
  excludeCodes: unknown,
  seedKey: string
): string[] {
  const excluded = new Set<string>();
  const rawList = Array.isArray(excludeCodes)
    ? excludeCodes
    : excludeCodes === undefined || excludeCodes === null
      ? []
      : [excludeCodes];
  const collect = (value: unknown) => {
    if (Array.isArray(value)) {
      value.forEach(collect);
      return;
    }
    if (value === undefined || value === null) return;
    const str = String(value).trim();
    if (str) excluded.add(str);
  };
  rawList.forEach(collect);

  const result: string[] = new Array(options.length);
  const mutableSlots: number[] = [];
  const mutableOptions: Array<{ id: string; code: number }> = [];
  options.forEach((opt, idx) => {
    if (excluded.has(String(opt.code))) {
      result[idx] = opt.id;
    } else {
      mutableSlots.push(idx);
      mutableOptions.push(opt);
    }
  });
  const shuffled = shuffleDeterministic(mutableOptions, seedKey);
  mutableSlots.forEach((slot, i) => {
    result[slot] = shuffled[i].id;
  });
  return result;
}

function resolveQuestionRawRef(
  allQuestions: QuestionDef[],
  rawRef: unknown,
  currentQuestion?: QuestionDef
): QuestionDef | undefined {
  if (isSummaryObject(rawRef)) {
    const sid = rawRef.__summary.stableId;
    if (sid) {
      const found = allQuestions.find((q) => q.stableId === sid);
      if (found) return found;
    }
    // `this` always summarizes the current question; fall back to it if a
    // summary was constructed without identity fields.
    if (currentQuestion) return currentQuestion;
  }
  if (rawRef && typeof rawRef === 'object' && 'stableId' in (rawRef as Record<string, unknown>)) {
    const sid = String((rawRef as Record<string, unknown>).stableId);
    const found = allQuestions.find((q) => q.stableId === sid);
    if (found) return found;
  }
  return resolveQuestionByCodeOrId(allQuestions, rawRef, currentQuestion);
}

function recordQuestionRandomization(
  rt: ExecRuntime,
  q: QuestionDef,
  patch: QuestionRandomization
): void {
  const prev = rt.randomOutcome.get(q.stableId) || {};
  rt.randomOutcome.set(q.stableId, { ...prev, ...patch });
}

function callBuiltinFunction(
  rt: ExecRuntime,
  scope: Scope,
  name: string,
  rawArgs: unknown[]
): { handled: boolean; value: unknown } {
  const fn = name.toLowerCase();
  const args = rawArgs.map(unwrapVal);

  // ---- Flow-control functions ----
  if (fn === 'skip') {
    const target = rawArgs[0];
    let targetQ: QuestionDef | undefined;
    if (isSummaryObject(target)) {
      targetQ = rt.allQuestions.find((q) => q.stableId === target.__summary.stableId);
    }
    if (!targetQ) {
      targetQ = resolveQuestionByCodeOrId(rt.allQuestions, args[0], rt.question);
    }
    rt.flowOutcome.flow = {
      action: 'skip',
      targetStableId: targetQ?.stableId,
      targetCode: targetQ?.code ?? (args[0] != null ? String(args[0]) : undefined),
    };
    return { handled: true, value: true };
  }
  if (fn === 'skipcurrent') {
    rt.flowOutcome.flow = {
      action: 'skipCurrent',
      targetStableId: rt.question?.stableId,
      targetCode: rt.question?.code,
    };
    return { handled: true, value: true };
  }
  if (fn === 'gotoend') {
    rt.flowOutcome.flow = { action: 'goToEnd' };
    return { handled: true, value: true };
  }
  if (fn === 'terminate') {
    const reason = args[0] != null && String(args[0]).trim() ? String(args[0]) : 'TERMINATED';
    const message = args[1] != null ? String(args[1]) : undefined;
    rt.flowOutcome.flow = { action: 'terminate', reason, message };
    return { handled: true, value: true };
  }
  if (fn === 'submit') {
    rt.flowOutcome.flow = { action: 'submit' };
    return { handled: true, value: true };
  }
  if (fn === 'hideback') {
    rt.flowOutcome.buttonOverrides.back = 'hide';
    return { handled: true, value: true };
  }
  if (fn === 'showback') {
    rt.flowOutcome.buttonOverrides.back = 'show';
    return { handled: true, value: true };
  }
  if (fn === 'hidenext') {
    rt.flowOutcome.buttonOverrides.next = 'hide';
    return { handled: true, value: true };
  }
  if (fn === 'shownext') {
    rt.flowOutcome.buttonOverrides.next = 'show';
    return { handled: true, value: true };
  }

  if (fn === 'error' || fn === 'fail' || fn === 'invalid') {
    const msg =
      args.length > 1 && typeof args[0] === 'string'
        ? formatPipedTemplate(args[0], rawArgs.slice(1))
        : args[0] != null
          ? String(args[0])
          : 'Validation failed.';
    rt.validationOutcome = { decided: true, valid: false, severity: 'HARD', error: msg };
    rt.sectionOutcome.errors.push({ severity: 'HARD', message: msg });
    return { handled: true, value: false };
  }
  if (fn === 'warn' || fn === 'warning' || fn === 'softwarn') {
    const msg =
      args.length > 1 && typeof args[0] === 'string'
        ? formatPipedTemplate(args[0], rawArgs.slice(1))
        : args[0] != null
          ? String(args[0])
          : 'Please verify this answer.';
    rt.validationOutcome = { decided: true, valid: false, severity: 'SOFT', error: msg };
    rt.sectionOutcome.errors.push({ severity: 'SOFT', message: msg });
    return { handled: true, value: false };
  }
  if (fn === 'valid' || fn === 'ok' || fn === 'pass') {
    rt.validationOutcome = { decided: true, valid: true };
    return { handled: true, value: true };
  }
  if (fn === 'show') {
    rt.controlOutcome.visible = true;
    rt.sectionOutcome.visible = true;
    return { handled: true, value: true };
  }
  if (fn === 'hide') {
    rt.controlOutcome.visible = false;
    rt.sectionOutcome.visible = false;
    return { handled: true, value: false };
  }
  if (fn === 'hidequestion') {
    for (const a of rawArgs) {
      const q = resolveQuestionByCodeOrId(rt.allQuestions, a, rt.question);
      if (q) {
        rt.sectionOutcome.hiddenQuestionIds.add(q.stableId);
        rt.sectionOutcome.shownQuestionIds.delete(q.stableId);
      }
    }
    return { handled: true, value: true };
  }
  if (fn === 'showquestion') {
    for (const a of rawArgs) {
      const q = resolveQuestionByCodeOrId(rt.allQuestions, a, rt.question);
      if (q) {
        rt.sectionOutcome.hiddenQuestionIds.delete(q.stableId);
        rt.sectionOutcome.shownQuestionIds.add(q.stableId);
      }
    }
    return { handled: true, value: true };
  }
  if (fn === 'setanswer') {
    const q = resolveQuestionByCodeOrId(rt.allQuestions, rawArgs[0], rt.question);
    if (q) {
      rt.answers[q.stableId] = args[1];
      rt.sectionOutcome.updatedAnswers[q.stableId] = args[1];
    }
    return { handled: true, value: args[1] };
  }
  if (fn === 'setvar') {
    const key = String(args[0] ?? '');
    if (key) rt.rootScope.vars[key] = args[1];
    return { handled: true, value: args[1] };
  }
  if (fn === 'getvar') {
    const key = String(args[0] ?? '');
    return { handled: true, value: rt.rootScope.vars[key] };
  }
  if (fn === 'hideoption') {
    if (rt.question) {
      for (const o of resolveOptionMatches(rt.question.options || [], rawArgs)) {
        rt.controlOutcome.hiddenOptionIds.add(o.id);
      }
    }
    return { handled: true, value: true };
  }
  if (fn === 'showoption') {
    if (rt.question) {
      for (const o of resolveOptionMatches(rt.question.options || [], rawArgs)) {
        rt.controlOutcome.hiddenOptionIds.delete(o.id);
      }
    }
    return { handled: true, value: true };
  }
  if (fn === 'hidealloptions') {
    if (rt.question) {
      for (const o of rt.question.options || []) {
        rt.controlOutcome.hiddenOptionIds.add(o.id);
      }
    }
    return { handled: true, value: true };
  }
  if (fn === 'showalloptions') {
    rt.controlOutcome.hiddenOptionIds.clear();
    return { handled: true, value: true };
  }
  if (fn === 'hiderow') {
    if (rt.question) {
      for (const o of resolveOptionMatches(rt.question.gridRows || [], rawArgs)) {
        rt.controlOutcome.hiddenRowIds.add(o.id);
      }
    }
    return { handled: true, value: true };
  }
  if (fn === 'showrow') {
    if (rt.question) {
      for (const o of resolveOptionMatches(rt.question.gridRows || [], rawArgs)) {
        rt.controlOutcome.hiddenRowIds.delete(o.id);
      }
    }
    return { handled: true, value: true };
  }
  if (fn === 'hidecolumn' || fn === 'hidecol') {
    if (rt.question) {
      for (const o of resolveOptionMatches(rt.question.gridColumns || [], rawArgs)) {
        rt.controlOutcome.hiddenColumnIds.add(o.id);
      }
    }
    return { handled: true, value: true };
  }
  if (fn === 'showcolumn' || fn === 'showcol') {
    if (rt.question) {
      for (const o of resolveOptionMatches(rt.question.gridColumns || [], rawArgs)) {
        rt.controlOutcome.hiddenColumnIds.delete(o.id);
      }
    }
    return { handled: true, value: true };
  }
  if (fn === 'randomanswer') {
    const q = resolveQuestionRawRef(rt.allQuestions, rawArgs[0], rt.question);
    if (
      !q ||
      (q.type !== 'SINGLE_CHOICE' && q.type !== 'MULTIPLE_CHOICE' && q.type !== 'DROPDOWN')
    ) {
      return { handled: true, value: false };
    }
    const seedKey = `${rt.randomSeed}|${q.stableId}|options`;
    const optionOrder = computeRandomizedOrderIds(q.options || [], rawArgs[1], seedKey);
    recordQuestionRandomization(rt, q, { optionOrder });
    return { handled: true, value: true };
  }
  if (fn === 'randomgridchoice') {
    const q = resolveQuestionRawRef(rt.allQuestions, rawArgs[0], rt.question);
    if (!q || (q.type !== 'GRID_SINGLE' && q.type !== 'GRID_MULTI')) {
      return { handled: true, value: false };
    }
    const seedKey = `${rt.randomSeed}|${q.stableId}|columns`;
    const columnOrder = computeRandomizedOrderIds(q.gridColumns || [], rawArgs[1], seedKey);
    recordQuestionRandomization(rt, q, { columnOrder });
    return { handled: true, value: true };
  }
  if (fn === 'isempty' || fn === 'empty') {
    const a0 = rawArgs[0];
    if (isSummaryObject(a0)) return { handled: true, value: a0.__summary.isEmpty };
    return { handled: true, value: a0 == null || a0 === '' || (Array.isArray(a0) && a0.length === 0) };
  }
  if (fn === 'isanswered') {
    const a0 = rawArgs[0];
    if (isSummaryObject(a0)) return { handled: true, value: !a0.__summary.isEmpty };
    return { handled: true, value: a0 != null && a0 !== '' && !(Array.isArray(a0) && a0.length === 0) };
  }
  if (fn === 'count' || fn === 'length' || fn === 'len') {
    const a0 = rawArgs[0];
    if (isSummaryObject(a0)) return { handled: true, value: a0.__summary.count };
    if (Array.isArray(a0)) return { handled: true, value: a0.length };
    if (typeof args[0] === 'string') return { handled: true, value: args[0].length };
    return { handled: true, value: 0 };
  }
  if (fn === 'selectedcodes') {
    const a0 = rawArgs[0];
    if (isSummaryObject(a0)) return { handled: true, value: a0.__summary.codes };
    return { handled: true, value: [] };
  }
  if (fn === 'contains' || fn === 'includes') {
    return { handled: true, value: looseContains(rawArgs[0], rawArgs[1]) };
  }
  if (fn === 'format' || fn === 'textformat' || fn === 'stringformat' || fn === 'sprintf') {
    return { handled: true, value: formatPipedTemplate(String(args[0] ?? ''), rawArgs.slice(1)) };
  }
  if (fn === 'filter') {
    const arr = Array.isArray(args[0]) ? args[0] : [];
    const cb = rawArgs[1];
    if (!isScriptFn(cb)) throw new ScriptRuntimeError('filter() requires a callback function');
    return {
      handled: true,
      value: arr.filter((item, idx) => toBool(invokeScriptFn(rt, cb, [item, idx, arr]))),
    };
  }
  if (fn === 'map') {
    const arr = Array.isArray(args[0]) ? args[0] : [];
    const cb = rawArgs[1];
    if (!isScriptFn(cb)) throw new ScriptRuntimeError('map() requires a callback function');
    return {
      handled: true,
      value: arr.map((item, idx) => invokeScriptFn(rt, cb, [item, idx, arr])),
    };
  }
  if (fn === 'find') {
    const arr = Array.isArray(args[0]) ? args[0] : [];
    const cb = rawArgs[1];
    if (!isScriptFn(cb)) throw new ScriptRuntimeError('find() requires a callback function');
    return {
      handled: true,
      value: arr.find((item, idx) => toBool(invokeScriptFn(rt, cb, [item, idx, arr]))),
    };
  }
  if (fn === 'some') {
    const arr = Array.isArray(args[0]) ? args[0] : [];
    const cb = rawArgs[1];
    if (!isScriptFn(cb)) throw new ScriptRuntimeError('some() requires a callback function');
    return {
      handled: true,
      value: arr.some((item, idx) => toBool(invokeScriptFn(rt, cb, [item, idx, arr]))),
    };
  }
  if (fn === 'every') {
    const arr = Array.isArray(args[0]) ? args[0] : [];
    const cb = rawArgs[1];
    if (!isScriptFn(cb)) throw new ScriptRuntimeError('every() requires a callback function');
    return {
      handled: true,
      value: arr.every((item, idx) => toBool(invokeScriptFn(rt, cb, [item, idx, arr]))),
    };
  }
  if (fn === 'reduce') {
    const arr = Array.isArray(args[0]) ? args[0] : [];
    const cb = rawArgs[1];
    if (!isScriptFn(cb)) throw new ScriptRuntimeError('reduce() requires a callback function');
    let acc = args.length >= 3 ? args[2] : arr[0];
    const startIdx = args.length >= 3 ? 0 : 1;
    for (let i = startIdx; i < arr.length; i++) {
      acc = invokeScriptFn(rt, cb, [acc, arr[i], i, arr]);
    }
    return { handled: true, value: acc };
  }
  if (fn === 'flat' || fn === 'flatten') {
    const arr = Array.isArray(args[0]) ? args[0] : [];
    const depth = args[1] != null ? Number(args[1]) : 1;
    return { handled: true, value: arr.flat(depth) };
  }
  if (fn === 'join') {
    const arr = Array.isArray(args[0]) ? args[0] : [];
    const sep = args[1] != null ? String(args[1]) : ',';
    return { handled: true, value: arr.map((x) => formatValueForDisplay(x)).join(sep) };
  }
  if (fn === 'push') {
    const arr = Array.isArray(args[0]) ? args[0] : [];
    arr.push(...args.slice(1));
    return { handled: true, value: arr.length };
  }
  if (fn === 'slice') {
    const target = args[0];
    if (Array.isArray(target) || typeof target === 'string') {
      return {
        handled: true,
        value: target.slice(
          args[1] != null ? Number(args[1]) : undefined,
          args[2] != null ? Number(args[2]) : undefined
        ),
      };
    }
    return { handled: true, value: [] };
  }
  if (fn === 'unique') {
    const arr = Array.isArray(args[0]) ? args[0] : [];
    const out: unknown[] = [];
    for (const item of arr) {
      if (!out.some((x) => looseEquals(x, item))) out.push(item);
    }
    return { handled: true, value: out };
  }
  if (fn === 'number' || fn === 'num' || fn === 'parsefloat') {
    return { handled: true, value: Number(args[0] ?? 0) };
  }
  if (fn === 'parseint') {
    return { handled: true, value: Number.parseInt(String(args[0] ?? '0'), Number(args[1] ?? 10)) };
  }
  if (fn === 'string' || fn === 'str') {
    return { handled: true, value: formatValueForDisplay(rawArgs[0]) };
  }
  if (fn === 'boolean' || fn === 'bool') {
    return { handled: true, value: toBool(rawArgs[0]) };
  }
  if (fn === 'isarray') {
    return { handled: true, value: Array.isArray(args[0]) };
  }
  if (fn === 'typeof') {
    const v = args[0];
    if (Array.isArray(v)) return { handled: true, value: 'array' };
    if (v === null) return { handled: true, value: 'null' };
    return { handled: true, value: typeof v };
  }
  if (fn === 'abs') return { handled: true, value: Math.abs(Number(args[0] ?? 0)) };
  if (fn === 'round') return { handled: true, value: Math.round(Number(args[0] ?? 0)) };
  if (fn === 'floor') return { handled: true, value: Math.floor(Number(args[0] ?? 0)) };
  if (fn === 'ceil') return { handled: true, value: Math.ceil(Number(args[0] ?? 0)) };
  if (fn === 'min') {
    const nums = (Array.isArray(args[0]) ? args[0] : args).map(Number).filter(Number.isFinite);
    return { handled: true, value: nums.length ? Math.min(...nums) : 0 };
  }
  if (fn === 'max') {
    const nums = (Array.isArray(args[0]) ? args[0] : args).map(Number).filter(Number.isFinite);
    return { handled: true, value: nums.length ? Math.max(...nums) : 0 };
  }
  if (fn === 'sum') {
    const nums = (Array.isArray(args[0]) ? args[0] : args).map(Number).filter(Number.isFinite);
    return { handled: true, value: nums.reduce((a, b) => a + b, 0) };
  }
  if (fn === 'avg') {
    const nums = (Array.isArray(args[0]) ? args[0] : args).map(Number).filter(Number.isFinite);
    return { handled: true, value: nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0 };
  }
  if (fn === 'regex' || fn === 'regexmatch') {
    try {
      return { handled: true, value: new RegExp(String(args[1] ?? '')).test(String(args[0] ?? '')) };
    } catch {
      return { handled: true, value: false };
    }
  }
  if (fn === 'jsonparse') {
    try {
      return { handled: true, value: JSON.parse(String(args[0] ?? '')) };
    } catch (e) {
      throw new ScriptRuntimeError(e instanceof Error ? e.message : 'Invalid JSON');
    }
  }
  if (fn === 'jsonstringify') {
    return { handled: true, value: JSON.stringify(args[0]) };
  }
  if (fn === 'now') {
    return { handled: true, value: new Date().toISOString() };
  }
  if (fn === 'today') {
    return { handled: true, value: new Date().toISOString().slice(0, 10) };
  }
  if (fn === 'trim') {
    return { handled: true, value: String(args[0] ?? '').trim() };
  }
  if (fn === 'lower' || fn === 'tolowercase') {
    return { handled: true, value: String(args[0] ?? '').toLowerCase() };
  }
  if (fn === 'upper' || fn === 'touppercase') {
    return { handled: true, value: String(args[0] ?? '').toUpperCase() };
  }

  void scope;
  return { handled: false, value: undefined };
}

function callMethodOnTarget(
  rt: ExecRuntime,
  targetRaw: unknown,
  method: string,
  rawArgs: unknown[]
): unknown {
  const m = method.toLowerCase();
  const target = unwrapVal(targetRaw);
  const args = rawArgs.map(unwrapVal);

  // Math namespace
  if (target && typeof target === 'object' && '__mathNS' in (target as Record<string, unknown>)) {
    const mathFn = (Math as unknown as Record<string, unknown>)[method];
    if (typeof mathFn === 'function') {
      return (mathFn as (...xs: number[]) => number)(...args.map(Number));
    }
  }

  // JSON namespace
  if (target && typeof target === 'object' && '__jsonNS' in (target as Record<string, unknown>)) {
    if (m === 'parse') {
      try {
        return JSON.parse(String(args[0] ?? ''));
      } catch (e) {
        throw new ScriptRuntimeError(e instanceof Error ? e.message : 'Invalid JSON');
      }
    }
    if (m === 'stringify') return JSON.stringify(args[0]);
  }

  // Array methods
  if (Array.isArray(target)) {
    if (m === 'filter') {
      const cb = rawArgs[0];
      if (!isScriptFn(cb)) throw new ScriptRuntimeError('array.filter() requires a callback function');
      return target.filter((item, idx) => toBool(invokeScriptFn(rt, cb, [item, idx, target])));
    }
    if (m === 'map') {
      const cb = rawArgs[0];
      if (!isScriptFn(cb)) throw new ScriptRuntimeError('array.map() requires a callback function');
      return target.map((item, idx) => invokeScriptFn(rt, cb, [item, idx, target]));
    }
    if (m === 'find') {
      const cb = rawArgs[0];
      if (!isScriptFn(cb)) throw new ScriptRuntimeError('array.find() requires a callback function');
      return target.find((item, idx) => toBool(invokeScriptFn(rt, cb, [item, idx, target])));
    }
    if (m === 'some') {
      const cb = rawArgs[0];
      if (!isScriptFn(cb)) throw new ScriptRuntimeError('array.some() requires a callback function');
      return target.some((item, idx) => toBool(invokeScriptFn(rt, cb, [item, idx, target])));
    }
    if (m === 'every') {
      const cb = rawArgs[0];
      if (!isScriptFn(cb)) throw new ScriptRuntimeError('array.every() requires a callback function');
      return target.every((item, idx) => toBool(invokeScriptFn(rt, cb, [item, idx, target])));
    }
    if (m === 'foreach') {
      const cb = rawArgs[0];
      if (!isScriptFn(cb)) throw new ScriptRuntimeError('array.forEach() requires a callback function');
      target.forEach((item, idx) => {
        invokeScriptFn(rt, cb, [item, idx, target]);
      });
      return undefined;
    }
    if (m === 'reduce') {
      const cb = rawArgs[0];
      if (!isScriptFn(cb)) throw new ScriptRuntimeError('array.reduce() requires a callback function');
      let acc = args.length >= 2 ? args[1] : target[0];
      const startIdx = args.length >= 2 ? 0 : 1;
      for (let i = startIdx; i < target.length; i++) {
        acc = invokeScriptFn(rt, cb, [acc, target[i], i, target]);
      }
      return acc;
    }
    if (m === 'contains' || m === 'includes') {
      return target.some((el) => looseEquals(el, args[0]));
    }
    if (m === 'indexof') {
      return target.findIndex((el) => looseEquals(el, args[0]));
    }
    if (m === 'push') {
      return target.push(...args);
    }
    if (m === 'pop') {
      return target.pop();
    }
    if (m === 'slice') {
      return target.slice(
        args[0] != null ? Number(args[0]) : undefined,
        args[1] != null ? Number(args[1]) : undefined
      );
    }
    if (m === 'concat') {
      return target.concat(...args);
    }
    if (m === 'flat' || m === 'flatten') {
      return target.flat(args[0] != null ? Number(args[0]) : 1);
    }
    if (m === 'join') {
      return target.map((x) => formatValueForDisplay(x)).join(args[0] != null ? String(args[0]) : ',');
    }
    if (m === 'reverse') {
      return [...target].reverse();
    }
    if (m === 'sort') {
      const cb = rawArgs[0];
      if (isScriptFn(cb)) {
        return [...target].sort((a, b) => Number(invokeScriptFn(rt, cb, [a, b])));
      }
      return [...target].sort((a, b) => (Number(a) - Number(b)) || String(a).localeCompare(String(b)));
    }
    if (m === 'unique') {
      const out: unknown[] = [];
      for (const item of target) {
        if (!out.some((x) => looseEquals(x, item))) out.push(item);
      }
      return out;
    }
  }

  // Summary object `.contains(...)`
  if (isSummaryObject(targetRaw) && (m === 'contains' || m === 'includes')) {
    return looseContains(targetRaw, rawArgs[0]);
  }

  // String methods
  if (typeof target === 'string' || isSummaryObject(targetRaw)) {
    const str = isSummaryObject(targetRaw) ? targetRaw.__summary.text : String(target);
    if (m === 'format') return formatPipedTemplate(str, rawArgs);
    if (m === 'trim') return str.trim();
    if (m === 'tolowercase' || m === 'lower') return str.toLowerCase();
    if (m === 'touppercase' || m === 'upper') return str.toUpperCase();
    if (m === 'split') return str.split(args[0] != null ? String(args[0]) : '');
    if (m === 'replace') return str.replace(String(args[0] ?? ''), String(args[1] ?? ''));
    if (m === 'replaceall') return str.split(String(args[0] ?? '')).join(String(args[1] ?? ''));
    if (m === 'substring' || m === 'slice') {
      return str.slice(
        args[0] != null ? Number(args[0]) : 0,
        args[1] != null ? Number(args[1]) : undefined
      );
    }
    if (m === 'startswith') return str.startsWith(String(args[0] ?? ''));
    if (m === 'endswith') return str.endsWith(String(args[0] ?? ''));
    if (m === 'contains' || m === 'includes') {
      return str.toLowerCase().includes(String(args[0] ?? '').toLowerCase());
    }
    if (m === 'indexof') return str.indexOf(String(args[0] ?? ''));
  }

  throw new ScriptRuntimeError(`Method "${method}" is not defined on target`);
}

function assignTarget(rt: ExecRuntime, scope: Scope, target: Expr, op: string, rhsVal: unknown): unknown {
  const computeNew = (cur: unknown) => {
    if (op === '=') return rhsVal;
    const cu = unwrapVal(cur);
    const ru = unwrapVal(rhsVal);
    if (op === '+=') {
      if (typeof cu === 'string' || typeof ru === 'string') return `${cu ?? ''}${ru ?? ''}`;
      return Number(cu ?? 0) + Number(ru ?? 0);
    }
    if (op === '-=') return Number(cu ?? 0) - Number(ru ?? 0);
    if (op === '*=') return Number(cu ?? 0) * Number(ru ?? 0);
    if (op === '/=') {
      const d = Number(ru ?? 0);
      return d === 0 ? 0 : Number(cu ?? 0) / d;
    }
    if (op === '%=') {
      const d = Number(ru ?? 0);
      return d === 0 ? 0 : Number(cu ?? 0) % d;
    }
    return rhsVal;
  };

  if (target.kind === 'ident') {
    const cur = op === '=' ? undefined : getScopeVar(scope, target.name).value;
    const next = computeNew(cur);
    setScopeVar(scope, target.name, next);
    return next;
  }

  if (target.kind === 'index') {
    const obj = unwrapVal(evalExpr(rt, scope, target.object));
    const idx = unwrapVal(evalExpr(rt, scope, target.index));
    if (Array.isArray(obj) && typeof idx === 'number') {
      const next = computeNew(obj[idx]);
      obj[idx] = next;
      return next;
    }
    if (obj && typeof obj === 'object') {
      const rec = obj as Record<string, unknown>;
      const k = String(idx);
      const next = computeNew(rec[k]);
      rec[k] = next;
      return next;
    }
    throw new ScriptRuntimeError('Cannot assign to index of non-array/object');
  }

  if (target.kind === 'member') {
    const obj = unwrapVal(evalExpr(rt, scope, target.object));
    if (obj && typeof obj === 'object') {
      const rec = obj as Record<string, unknown>;
      const next = computeNew(rec[target.property]);
      rec[target.property] = next;
      return next;
    }
    throw new ScriptRuntimeError('Cannot assign property on non-object');
  }

  throw new ScriptRuntimeError('Invalid assignment target');
}

function evalExpr(rt: ExecRuntime, scope: Scope, expr: Expr): unknown {
  if (++rt.steps > rt.maxSteps) {
    throw new ScriptRuntimeError('Script exceeded maximum execution steps');
  }

  switch (expr.kind) {
    case 'literal':
      return expr.value;

    case 'ident':
      return lookupVariable(rt, scope, expr.name);

    case 'array':
      return expr.items.map((item) => unwrapVal(evalExpr(rt, scope, item)));

    case 'object': {
      const obj: Record<string, unknown> = {};
      for (const e of expr.entries) {
        obj[e.key] = unwrapVal(evalExpr(rt, scope, e.value));
      }
      return obj;
    }

    case 'fn':
      return {
        __scriptFn: true,
        name: '<anonymous>',
        params: expr.params,
        body: expr.body,
        closure: scope,
      } satisfies ScriptFnValue;

    case 'newExpr': {
      const args = expr.args.map((a) => unwrapVal(evalExpr(rt, scope, a)));
      if (expr.className.toLowerCase() === 'error') {
        return { name: 'Error', message: args[0] != null ? String(args[0]) : 'Error' };
      }
      return {};
    }

    case 'range': {
      const s = Number(unwrapVal(evalExpr(rt, scope, expr.start)));
      const e = Number(unwrapVal(evalExpr(rt, scope, expr.end)));
      const out: number[] = [];
      if (Number.isFinite(s) && Number.isFinite(e) && Math.abs(e - s) <= 500) {
        const step = s <= e ? 1 : -1;
        for (let x = s; step > 0 ? x <= e : x >= e; x += step) {
          out.push(x);
        }
      }
      return out;
    }

    case 'member': {
      const obj = evalExpr(rt, scope, expr.object);
      const prop = expr.property.toLowerCase();
      if (isSummaryObject(obj)) {
        const s = obj.__summary;
        if (prop === 'code' || prop === 'value') return s.primary;
        if (prop === 'codes') return s.codes;
        if (prop === 'text' || prop === 'label') return s.text;
        if (prop === 'labels') return s.labels;
        if (prop === 'count' || prop === 'length') return s.count;
        if (prop === 'empty' || prop === 'isempty') return s.isEmpty;
        return s.primary;
      }
      if (Array.isArray(obj) && prop === 'length') return obj.length;
      if (typeof obj === 'string' && prop === 'length') return obj.length;
      if (obj && typeof obj === 'object') {
        const rec = obj as Record<string, unknown>;
        if (expr.property in rec) return rec[expr.property];
        const foundKey = Object.keys(rec).find((k) => k.toLowerCase() === prop);
        if (foundKey) return rec[foundKey];
        return undefined;
      }
      return undefined;
    }

    case 'index': {
      const obj = unwrapVal(evalExpr(rt, scope, expr.object));
      const idx = unwrapVal(evalExpr(rt, scope, expr.index));
      if (Array.isArray(obj) && typeof idx === 'number') return obj[idx];
      if (typeof obj === 'string' && typeof idx === 'number') return obj[idx];
      if (obj && typeof obj === 'object') {
        return (obj as Record<string, unknown>)[String(idx)];
      }
      return undefined;
    }

    case 'unary': {
      const val = evalExpr(rt, scope, expr.expr);
      if (expr.op === '!') {
        if (isSummaryObject(val)) return val.__summary.isEmpty;
        return !val;
      }
      if (expr.op === '-') return -Number(unwrapVal(val));
      return val;
    }

    case 'update': {
      const prevVal = Number(unwrapVal(evalExpr(rt, scope, expr.target)) ?? 0);
      const nextVal = expr.op === '++' ? prevVal + 1 : prevVal - 1;
      assignTarget(rt, scope, expr.target, '=', nextVal);
      return expr.prefix ? nextVal : prevVal;
    }

    case 'assignExpr': {
      const rhs = unwrapVal(evalExpr(rt, scope, expr.value));
      return assignTarget(rt, scope, expr.target, expr.op, rhs);
    }

    case 'ternary': {
      const cond = toBool(evalExpr(rt, scope, expr.cond));
      return cond ? evalExpr(rt, scope, expr.whenTrue) : evalExpr(rt, scope, expr.whenFalse);
    }

    case 'binary': {
      if (expr.op === '&&') {
        const l = evalExpr(rt, scope, expr.left);
        if (!toBool(l)) return false;
        return toBool(evalExpr(rt, scope, expr.right));
      }
      if (expr.op === '||') {
        const l = evalExpr(rt, scope, expr.left);
        if (toBool(l)) return true;
        return toBool(evalExpr(rt, scope, expr.right));
      }

      const l = evalExpr(rt, scope, expr.left);
      const r = evalExpr(rt, scope, expr.right);

      switch (expr.op) {
        case '==':
          return looseEquals(l, r);
        case '!=':
          return !looseEquals(l, r);
        case 'contains':
          return looseContains(l, r);
        case 'in':
          return looseContains(r, l);
        case '<':
          return Number(unwrapVal(l)) < Number(unwrapVal(r));
        case '<=':
          return Number(unwrapVal(l)) <= Number(unwrapVal(r));
        case '>':
          return Number(unwrapVal(l)) > Number(unwrapVal(r));
        case '>=':
          return Number(unwrapVal(l)) >= Number(unwrapVal(r));
        case '+': {
          const ul = unwrapVal(l);
          const ur = unwrapVal(r);
          if (typeof ul === 'string' || typeof ur === 'string') {
            const sl = isSummaryObject(l) ? formatValueForDisplay(l) : String(ul ?? '');
            const sr = isSummaryObject(r) ? formatValueForDisplay(r) : String(ur ?? '');
            return `${sl}${sr}`;
          }
          return Number(ul ?? 0) + Number(ur ?? 0);
        }
        case '-':
          return Number(unwrapVal(l) ?? 0) - Number(unwrapVal(r) ?? 0);
        case '*':
          return Number(unwrapVal(l) ?? 0) * Number(unwrapVal(r) ?? 0);
        case '/': {
          const denom = Number(unwrapVal(r) ?? 0);
          return denom === 0 ? 0 : Number(unwrapVal(l) ?? 0) / denom;
        }
        case '%': {
          const denom = Number(unwrapVal(r) ?? 0);
          return denom === 0 ? 0 : Number(unwrapVal(l) ?? 0) % denom;
        }
        default:
          return false;
      }
    }

    case 'methodCall': {
      const target = evalExpr(rt, scope, expr.object);
      const rawArgs = expr.args.map((a) => evalExpr(rt, scope, a));
      return callMethodOnTarget(rt, target, expr.method, rawArgs);
    }

    case 'callExpr': {
      const rawArgs = expr.args.map((a) => evalExpr(rt, scope, a));

      // Named identifier call: check scoped variable -> custom user fn -> built-in fn
      if (expr.callee.kind === 'ident') {
        const name = expr.callee.name;
        const scoped = getScopeVar(scope, name);
        if (scoped.found && isScriptFn(scoped.value)) {
          return invokeScriptFn(rt, scoped.value, rawArgs);
        }
        const userFn = rt.functions.get(name) || rt.functions.get(name.toLowerCase());
        if (userFn) {
          return invokeScriptFn(rt, userFn, rawArgs);
        }
        const builtin = callBuiltinFunction(rt, scope, name, rawArgs);
        if (builtin.handled) return builtin.value;
        throw new ScriptRuntimeError(`Undefined function "${name}"`);
      }

      const calleeVal = evalExpr(rt, scope, expr.callee);
      if (isScriptFn(calleeVal)) {
        return invokeScriptFn(rt, calleeVal, rawArgs);
      }
      throw new ScriptRuntimeError('Target is not a callable function');
    }
  }
}

function toBool(v: unknown): boolean {
  if (isSummaryObject(v)) return !v.__summary.isEmpty;
  return Boolean(v);
}

function execStmt(rt: ExecRuntime, scope: Scope, stmt: Stmt): unknown {
  if (++rt.steps > rt.maxSteps) {
    throw new ScriptRuntimeError('Script exceeded maximum execution steps');
  }

  switch (stmt.kind) {
    case 'block': {
      const blockScope: Scope = { vars: {}, parent: scope };
      let last: unknown;
      for (const s of stmt.body) {
        last = execStmt(rt, blockScope, s);
      }
      return last;
    }

    case 'if': {
      const condVal = evalExpr(rt, scope, stmt.cond);
      if (toBool(condVal)) {
        return execStmt(rt, scope, stmt.thenBranch);
      }
      if (stmt.elseBranch) {
        return execStmt(rt, scope, stmt.elseBranch);
      }
      return undefined;
    }

    case 'loopIn': {
      const rawIter = evalExpr(rt, scope, stmt.iterable);
      let items: unknown[] = [];
      if (isSummaryObject(rawIter)) {
        items = rawIter.__summary.codes.length > 0 ? rawIter.__summary.codes : rawIter.__summary.ids;
      } else if (Array.isArray(rawIter)) {
        items = rawIter;
      } else if (typeof rawIter === 'string') {
        items = rawIter.split('');
      }
      let iterations = 0;
      const loopScope: Scope = { vars: {}, parent: scope };
      for (const item of items) {
        if (++iterations > 1000) break;
        loopScope.vars[stmt.varName] = item;
        try {
          execStmt(rt, loopScope, stmt.body);
        } catch (sig) {
          if (sig instanceof BreakSignal) break;
          if (sig instanceof ContinueSignal) continue;
          throw sig;
        }
      }
      return undefined;
    }

    case 'for': {
      const forScope: Scope = { vars: {}, parent: scope };
      if (stmt.init) execStmt(rt, forScope, stmt.init);
      let iterations = 0;
      while (stmt.cond ? toBool(evalExpr(rt, forScope, stmt.cond)) : true) {
        if (++iterations > 1000) {
          throw new ScriptRuntimeError('Loop exceeded maximum iterations (1000)');
        }
        try {
          execStmt(rt, forScope, stmt.body);
        } catch (sig) {
          if (sig instanceof BreakSignal) break;
          if (sig instanceof ContinueSignal) {
            if (stmt.update) evalExpr(rt, forScope, stmt.update);
            continue;
          }
          throw sig;
        }
        if (stmt.update) evalExpr(rt, forScope, stmt.update);
      }
      return undefined;
    }

    case 'while': {
      let iterations = 0;
      while (toBool(evalExpr(rt, scope, stmt.cond))) {
        if (++iterations > 1000) {
          throw new ScriptRuntimeError('Loop exceeded maximum iterations (1000)');
        }
        try {
          execStmt(rt, scope, stmt.body);
        } catch (sig) {
          if (sig instanceof BreakSignal) break;
          if (sig instanceof ContinueSignal) continue;
          throw sig;
        }
      }
      return undefined;
    }

    case 'try': {
      try {
        return execStmt(rt, scope, stmt.tryBlock);
      } catch (err) {
        if (err instanceof ReturnSignal || err instanceof BreakSignal || err instanceof ContinueSignal) {
          throw err;
        }
        if (stmt.catchBlock) {
          const catchScope: Scope = { vars: {}, parent: scope };
          if (stmt.catchVar) {
            const errObj =
              err instanceof ScriptRuntimeError && err.rawValue !== undefined
                ? err.rawValue
                : {
                    name: err instanceof Error ? err.name : 'Error',
                    message: err instanceof Error ? err.message : String(err),
                  };
            catchScope.vars[stmt.catchVar] = errObj;
          }
          return execStmt(rt, catchScope, stmt.catchBlock);
        }
        return undefined;
      } finally {
        if (stmt.finallyBlock) {
          execStmt(rt, scope, stmt.finallyBlock);
        }
      }
    }

    case 'throw': {
      const val = unwrapVal(evalExpr(rt, scope, stmt.value));
      const msg =
        val && typeof val === 'object' && 'message' in (val as Record<string, unknown>)
          ? String((val as { message: unknown }).message)
          : String(val ?? 'Error');
      throw new ScriptRuntimeError(msg, val);
    }

    case 'fnDecl': {
      const fnVal: ScriptFnValue = {
        __scriptFn: true,
        name: stmt.name,
        params: stmt.params,
        body: stmt.body,
        closure: scope,
      };
      rt.functions.set(stmt.name, fnVal);
      rt.functions.set(stmt.name.toLowerCase(), fnVal);
      scope.vars[stmt.name] = fnVal;
      return fnVal;
    }

    case 'seq': {
      let last: unknown;
      for (const s of stmt.body) {
        last = execStmt(rt, scope, s);
      }
      return last;
    }

    case 'varDecl': {
      const val = unwrapVal(evalExpr(rt, scope, stmt.value));
      scope.vars[stmt.name] = val;
      return val;
    }

    case 'return': {
      const val = stmt.value ? unwrapVal(evalExpr(rt, scope, stmt.value)) : true;
      throw new ReturnSignal(val);
    }

    case 'break':
      throw new BreakSignal();

    case 'continue':
      throw new ContinueSignal();

    case 'expr':
      return evalExpr(rt, scope, stmt.expr);
  }
}

function registerScriptSource(rt: ExecRuntime, source: string, fallbackName?: string, fallbackParams?: string[]): void {
  const trimmed = source.trim();
  if (!trimmed) return;

  const tokens = tokenize(trimmed);
  const stmts = new Parser(tokens).parseProgram();
  const hasFnDecl = stmts.some((s) => s.kind === 'fnDecl');

  if (!hasFnDecl && fallbackName) {
    const fnVal: ScriptFnValue = {
      __scriptFn: true,
      name: fallbackName,
      params: fallbackParams || [],
      body: { kind: 'block', body: stmts },
      closure: rt.rootScope,
    };
    rt.functions.set(fallbackName, fnVal);
    rt.functions.set(fallbackName.toLowerCase(), fnVal);
    rt.rootScope.vars[fallbackName] = fnVal;
    return;
  }

  for (const s of stmts) {
    execStmt(rt, rt.rootScope, s);
  }
}

function loadLibraryIntoRuntime(rt: ExecRuntime, library?: ScriptLibraryContext): void {
  if (!library) return;

  // 1. Load global Public Functions first
  if (library.publicFunctions && library.publicFunctions.length > 0) {
    for (const pf of library.publicFunctions) {
      if (pf.isActive === false) continue;
      try {
        registerScriptSource(rt, pf.code, pf.name, pf.params || []);
      } catch {
        // Skip malformed public function so it doesn't crash unrelated scripts
      }
    }
  }

  // 2. Load project Private Functions second (Private overrides Public with same name!)
  if (library.privateScript && library.privateScript.trim()) {
    try {
      registerScriptSource(rt, library.privateScript);
    } catch {
      // Ignore malformed project script
    }
  }
}

function createRuntime(options: {
  question?: QuestionDef;
  section?: SectionDef;
  allQuestions: QuestionDef[];
  answers: Record<string, unknown>;
  initialEnv?: Record<string, unknown>;
  library?: ScriptLibraryContext;
  randomSeed?: number | string;
}): ExecRuntime {
  const rt: ExecRuntime = {
    question: options.question,
    section: options.section,
    allQuestions: options.allQuestions,
    answers: { ...options.answers },
    rootScope: { vars: { ...(options.initialEnv || {}) }, parent: null },
    functions: new Map(),
    steps: 0,
    maxSteps: 10000,
    validationOutcome: { decided: false, valid: true },
    controlOutcome: {
      visible: true,
      hiddenOptionIds: new Set<string>(),
      hiddenRowIds: new Set<string>(),
      hiddenColumnIds: new Set<string>(),
    },
    sectionOutcome: {
      visible: true,
      hiddenQuestionIds: new Set<string>(),
      shownQuestionIds: new Set<string>(),
      updatedAnswers: {},
      errors: [],
    },
    flowOutcome: { flow: null, buttonOverrides: {} },
    randomSeed: options.randomSeed ?? 1,
    randomOutcome: new Map<string, QuestionRandomization>(),
  };
  loadLibraryIntoRuntime(rt, options.library);
  return rt;
}

export function flattenQuestions(definition: QuestionnaireDefinition): QuestionDef[] {
  return definition.sections.flatMap((s) => s.questions);
}

export function evaluateControlScript(
  question: QuestionDef,
  allQuestions: QuestionDef[],
  answers: Record<string, unknown>,
  library?: ScriptLibraryContext,
  env?: Record<string, unknown>,
  randomSeed?: number | string
): ScriptControlResult {
  const result: ScriptControlResult = {
    visible: true,
    hiddenOptionIds: new Set<string>(),
    hiddenRowIds: new Set<string>(),
    hiddenColumnIds: new Set<string>(),
    flow: null,
    buttonOverrides: {},
  };

  const script = question.controlScript?.trim();
  if (!script) return result;

  try {
    const tokens = tokenize(script);
    const stmts = new Parser(tokens).parseProgram();
    const rt = createRuntime({
      question,
      allQuestions,
      answers,
      initialEnv: env,
      library,
      randomSeed,
    });
    rt.controlOutcome = result;

    try {
      for (const s of stmts) {
        execStmt(rt, rt.rootScope, s);
      }
    } catch (sig) {
      if (sig instanceof ReturnSignal) {
        if (typeof sig.value === 'boolean') {
          result.visible = sig.value;
        }
      } else {
        throw sig;
      }
    }

    result.flow = rt.flowOutcome.flow;
    result.buttonOverrides = { ...rt.flowOutcome.buttonOverrides };
    if (rt.randomOutcome.size > 0) {
      result.randomizations = Object.fromEntries(rt.randomOutcome);
      const own = rt.randomOutcome.get(question.stableId);
      if (own?.optionOrder) result.optionOrder = own.optionOrder;
      if (own?.columnOrder) result.columnOrder = own.columnOrder;
    }
    return result;
  } catch {
    return result;
  }
}

export function evaluateValidationScript(
  question: QuestionDef,
  allQuestions: QuestionDef[],
  answers: Record<string, unknown>,
  library?: ScriptLibraryContext,
  env?: Record<string, unknown>,
  language?: string
): ScriptValidationResult {
  const script = question.validation?.customScript?.trim();
  if (!script) return { valid: true };

  const hasLangTranslation = Boolean(
    language && question.validation?.customErrorTranslations?.[language]?.trim()
  );
  const fallbackMsg =
    (language && question.validation?.customErrorTranslations?.[language]?.trim()) ||
    question.validation?.customErrorMessage ||
    'Answer failed custom validation.';
  const fallbackHtml = hasLangTranslation
    ? language
      ? question.validation?.customErrorTranslationsHtml?.[language]?.trim() || undefined
      : undefined
    : question.validation?.customErrorMessageHtml?.trim() || undefined;
  const fallbackSeverity: ValidationSeverity = question.validation?.customErrorSeverity || 'HARD';

  return runValidationScriptCore(script, {
    question,
    allQuestions,
    answers,
    library,
    env,
    defaultMessage: fallbackMsg,
    defaultHtml: fallbackHtml,
    defaultSeverity: fallbackSeverity,
  });
}

export function evaluateValidationRules(
  rules: ValidationRule[] | undefined,
  context: {
    question?: QuestionDef;
    section?: SectionDef;
    allQuestions: QuestionDef[];
    answers: Record<string, unknown>;
    library?: ScriptLibraryContext;
    env?: Record<string, unknown>;
    language?: string;
  }
): Array<{ ruleId: string; severity: ValidationSeverity; message: string; html?: string }> {
  if (!rules || rules.length === 0) return [];
  const findings: Array<{
    ruleId: string;
    severity: ValidationSeverity;
    message: string;
    html?: string;
  }> = [];

  for (const rule of rules) {
    const script = rule.script?.trim();
    if (!script) continue;
    const hasLangTranslation = Boolean(context.language && rule.messageTranslations?.[context.language]?.trim());
    const localizedMessage =
      (context.language && rule.messageTranslations?.[context.language]?.trim()) ||
      rule.message ||
      'Validation rule failed.';
    const localizedHtml = hasLangTranslation
      ? context.language
        ? rule.messageTranslationsHtml?.[context.language]?.trim() || undefined
        : undefined
      : rule.message?.trim()
        ? rule.messageHtml?.trim() || undefined
        : undefined;

    const res = runValidationScriptCore(script, {
      question: context.question,
      section: context.section,
      allQuestions: context.allQuestions,
      answers: context.answers,
      library: context.library,
      env: context.env,
      defaultMessage: localizedMessage,
      defaultHtml: localizedHtml,
      defaultSeverity: rule.severity,
    });

    if (!res.valid) {
      // Prefer localized rule message when language translation exists or rule.message is configured
      const finalMessage = hasLangTranslation
        ? localizedMessage
        : rule.message?.trim()
          ? res.error && res.error !== localizedMessage && !script.includes('error()') && !script.includes('warn()')
            ? res.error
            : localizedMessage
          : res.error || localizedMessage;
      const finalHtml =
        finalMessage === localizedMessage || finalMessage === rule.message?.trim()
          ? localizedHtml
          : undefined;

      findings.push({
        ruleId: rule.id,
        severity: res.severity || rule.severity,
        message: finalMessage,
        ...(finalHtml ? { html: finalHtml } : {}),
      });
    }
  }

  return findings;
}

function runValidationScriptCore(
  script: string,
  opts: {
    question?: QuestionDef;
    section?: SectionDef;
    allQuestions: QuestionDef[];
    answers: Record<string, unknown>;
    library?: ScriptLibraryContext;
    env?: Record<string, unknown>;
    defaultMessage: string;
    defaultHtml?: string;
    defaultSeverity: ValidationSeverity;
  }
): ScriptValidationResult {
  try {
    const tokens = tokenize(script);
    const stmts = new Parser(tokens).parseProgram();
    const rt = createRuntime({
      question: opts.question,
      section: opts.section,
      allQuestions: opts.allQuestions,
      answers: opts.answers,
      initialEnv: opts.env,
      library: opts.library,
    });

    let lastVal: unknown;
    try {
      for (const s of stmts) {
        lastVal = execStmt(rt, rt.rootScope, s);
      }
    } catch (sig) {
      if (sig instanceof ReturnSignal) {
        if (typeof sig.value === 'string' && sig.value.trim()) {
          return { valid: false, severity: opts.defaultSeverity, error: sig.value };
        }
        if (sig.value === false) {
          return {
            valid: false,
            severity: opts.defaultSeverity,
            error: opts.defaultMessage,
            ...(opts.defaultHtml ? { html: opts.defaultHtml } : {}),
          };
        }
        return { valid: true };
      }
      throw sig;
    }

    if (rt.validationOutcome.decided) {
      const explicitError = rt.validationOutcome.error;
      return {
        valid: rt.validationOutcome.valid,
        severity: rt.validationOutcome.severity || opts.defaultSeverity,
        error: explicitError || opts.defaultMessage,
        ...(!explicitError && opts.defaultHtml ? { html: opts.defaultHtml } : {}),
      };
    }

    // Support direct expression validation like `value >= 10` or `Q3 == 1`
    if (stmts.length === 1 && stmts[0].kind === 'expr') {
      const boolRes = toBool(lastVal);
      if (!boolRes) {
        return {
          valid: false,
          severity: opts.defaultSeverity,
          error: opts.defaultMessage,
          ...(opts.defaultHtml ? { html: opts.defaultHtml } : {}),
        };
      }
    }

    return { valid: true };
  } catch {
    return { valid: true };
  }
}

export function evaluateSectionScript(
  script: string | null | undefined,
  section: SectionDef,
  allQuestions: QuestionDef[],
  answers: Record<string, unknown>,
  env: Record<string, unknown> = {},
  library?: ScriptLibraryContext,
  randomSeed?: number | string
): SectionScriptResult {
  const emptyResult: SectionScriptResult = {
    visible: true,
    hiddenQuestionIds: new Set<string>(),
    shownQuestionIds: new Set<string>(),
    updatedAnswers: {},
    env: { ...env },
    errors: [],
    flow: null,
    buttonOverrides: {},
    randomizations: {},
  };

  const trimmed = script?.trim();
  if (!trimmed) return emptyResult;

  try {
    const tokens = tokenize(trimmed);
    const stmts = new Parser(tokens).parseProgram();
    const rt = createRuntime({
      section,
      allQuestions,
      answers,
      initialEnv: env,
      library,
      randomSeed,
    });

    try {
      for (const s of stmts) {
        execStmt(rt, rt.rootScope, s);
      }
    } catch (sig) {
      if (sig instanceof ReturnSignal) {
        if (typeof sig.value === 'boolean') {
          rt.sectionOutcome.visible = sig.value;
        }
      } else {
        throw sig;
      }
    }

    const exportedEnv: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rt.rootScope.vars)) {
      if (!isScriptFn(v)) {
        exportedEnv[k] = v;
      }
    }

    return {
      visible: rt.sectionOutcome.visible,
      hiddenQuestionIds: rt.sectionOutcome.hiddenQuestionIds,
      shownQuestionIds: rt.sectionOutcome.shownQuestionIds,
      updatedAnswers: rt.sectionOutcome.updatedAnswers,
      env: exportedEnv,
      errors: rt.sectionOutcome.errors,
      flow: rt.flowOutcome.flow,
      buttonOverrides: { ...rt.flowOutcome.buttonOverrides },
      randomizations: Object.fromEntries(rt.randomOutcome),
    };
  } catch {
    return emptyResult;
  }
}

export function runScriptTest(params: {
  script: string;
  functionName?: string;
  functionParams?: string[];
  args?: unknown[];
  testExpression?: string;
  answers?: Record<string, unknown>;
  allQuestions?: QuestionDef[];
  library?: ScriptLibraryContext;
  randomSeed?: number | string;
}): { ok: boolean; result?: unknown; error?: string; durationMs: number } {
  const start = Date.now();
  try {
    const rt = createRuntime({
      allQuestions: params.allQuestions || [],
      answers: params.answers || {},
      library: params.library,
      randomSeed: params.randomSeed,
    });

    if (params.script.trim()) {
      registerScriptSource(rt, params.script, params.functionName, params.functionParams);
    }

    let result: unknown;
    if (params.testExpression && params.testExpression.trim()) {
      const exprTokens = tokenize(params.testExpression.trim());
      const stmts = new Parser(exprTokens).parseProgram();
      try {
        for (const s of stmts) {
          result = unwrapVal(execStmt(rt, rt.rootScope, s));
        }
      } catch (sig) {
        if (sig instanceof ReturnSignal) {
          result = sig.value;
        } else {
          throw sig;
        }
      }
    } else if (params.functionName) {
      const fn = rt.functions.get(params.functionName) || rt.functions.get(params.functionName.toLowerCase());
      if (!fn) {
        throw new Error(`Function "${params.functionName}" was not found in script`);
      }
      result = invokeScriptFn(rt, fn, params.args || []);
    }

    return { ok: true, result, durationMs: Date.now() - start };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Script execution failed',
      durationMs: Date.now() - start,
    };
  }
}

// ============================================================
// Simple Show/Hide Rules: Evaluation & Auto-conversion to Code
// ============================================================

export function evaluateSingleConditionRule(
  rule: Pick<ConditionRuleItem, 'questionStableId' | 'operator' | 'value'>,
  answers: Record<string, unknown>,
  allQuestions?: QuestionDef[]
): boolean {
  if (!rule.questionStableId) return true;
  const q = allQuestions?.find((x) => x.stableId === rule.questionStableId);
  const raw = answers[rule.questionStableId];
  const summary = summarizeAnswer(q, raw);

  if (rule.operator === 'is_empty') return summary.isEmpty;
  if (rule.operator === 'is_not_empty') return !summary.isEmpty;

  if (summary.isEmpty) {
    return rule.operator === 'not_equals' || rule.operator === 'not_contains';
  }

  const targetVal = summary.primary;
  const ruleVal = rule.value;

  switch (rule.operator) {
    case 'equals':
      return looseEquals({ __summary: summary }, ruleVal) || String(targetVal) === ruleVal;
    case 'not_equals':
      return !(looseEquals({ __summary: summary }, ruleVal) || String(targetVal) === ruleVal);
    case 'contains':
      return looseContains({ __summary: summary }, ruleVal);
    case 'not_contains':
      return !looseContains({ __summary: summary }, ruleVal);
    case 'greater_than':
      return Number(targetVal) > Number(ruleVal);
    case 'less_than':
      return Number(targetVal) < Number(ruleVal);
    case 'greater_or_equal':
      return Number(targetVal) >= Number(ruleVal);
    case 'less_or_equal':
      return Number(targetVal) <= Number(ruleVal);
    default:
      return true;
  }
}

export function evaluateConditionGroup(
  group: ConditionGroup | null | undefined,
  legacyCondition: QuestionCondition | null | undefined,
  answers: Record<string, unknown>,
  allQuestions?: QuestionDef[]
): boolean {
  if (group && group.rules && group.rules.length > 0) {
    // Evaluate with standard AND > OR precedence (split OR groups, AND within each group)
    const orTerms: boolean[] = [];
    let currentAnd = evaluateSingleConditionRule(group.rules[0], answers, allQuestions);

    for (let i = 1; i < group.rules.length; i++) {
      const rule = group.rules[i];
      const res = evaluateSingleConditionRule(rule, answers, allQuestions);
      if (rule.connector === 'OR') {
        orTerms.push(currentAnd);
        currentAnd = res;
      } else {
        currentAnd = currentAnd && res;
      }
    }
    orTerms.push(currentAnd);
    return orTerms.some(Boolean);
  }

  if (legacyCondition && legacyCondition.questionStableId) {
    return evaluateSingleConditionRule(legacyCondition, answers, allQuestions);
  }

  return true;
}

function formatRuleValueLiteral(q: QuestionDef | undefined, rawVal: string): string {
  if (q && (q.type === 'SINGLE_CHOICE' || q.type === 'DROPDOWN' || q.type === 'MULTIPLE_CHOICE')) {
    const opt = (q.options || []).find((o) => o.id === rawVal || String(o.code) === rawVal);
    if (opt) return String(opt.code);
  }
  if (/^-?\d+(\.\d+)?$/.test(rawVal.trim())) {
    return rawVal.trim();
  }
  return JSON.stringify(rawVal);
}

export function simpleRulesToCode(
  group: ConditionGroup | null | undefined,
  legacyCondition: QuestionCondition | null | undefined,
  allQuestions: QuestionDef[]
): string {
  const rules: ConditionRuleItem[] =
    group && group.rules && group.rules.length > 0
      ? group.rules
      : legacyCondition && legacyCondition.questionStableId
        ? [{ id: 'legacy', ...legacyCondition }]
        : [];

  if (rules.length === 0) return '';

  const parts: string[] = [];
  rules.forEach((rule, idx) => {
    const q = allQuestions.find((x) => x.stableId === rule.questionStableId);
    const code = q?.code || rule.questionStableId;
    const valLit = formatRuleValueLiteral(q, rule.value);

    let expr = '';
    switch (rule.operator) {
      case 'equals':
        expr = `${code} == ${valLit}`;
        break;
      case 'not_equals':
        expr = `${code} != ${valLit}`;
        break;
      case 'contains':
        expr = `${code} contains ${valLit}`;
        break;
      case 'not_contains':
        expr = `not (${code} contains ${valLit})`;
        break;
      case 'greater_than':
        expr = `${code} > ${Number(rule.value) || 0}`;
        break;
      case 'less_than':
        expr = `${code} < ${Number(rule.value) || 0}`;
        break;
      case 'greater_or_equal':
        expr = `${code} >= ${Number(rule.value) || 0}`;
        break;
      case 'less_or_equal':
        expr = `${code} <= ${Number(rule.value) || 0}`;
        break;
      case 'is_empty':
        expr = `isEmpty(${code})`;
        break;
      case 'is_not_empty':
        expr = `isAnswered(${code})`;
        break;
    }

    if (idx > 0) {
      parts.push(rule.connector === 'OR' ? '||' : '&&');
    }
    parts.push(expr);
  });

  return `if (${parts.join(' ')}) {\n  show();\n} else {\n  hide();\n}`;
}

// ============================================================
// Flow-Order Reference Checker (for Section Reordering Warnings)
// ============================================================

export function extractScriptQuestionRefs(
  script: string | null | undefined,
  allQuestions: QuestionDef[]
): QuestionDef[] {
  const trimmed = script?.trim();
  if (!trimmed) return [];
  try {
    const tokens = tokenize(trimmed);
    const byCode = new Map<string, QuestionDef>();
    const byStableId = new Map<string, QuestionDef>();
    for (const q of allQuestions) {
      byCode.set(q.code.toLowerCase(), q);
      byStableId.set(q.stableId, q);
    }

    const found = new Map<string, QuestionDef>();
    for (let i = 0; i < tokens.length; i++) {
      const t = tokens[i];
      if (t.type !== 'IDENT') continue;
      // Skip property access like `obj.Q1` or `function Q1`
      if (i > 0 && tokens[i - 1].type === 'PUNC' && tokens[i - 1].value === '.') continue;
      if (i > 0 && tokens[i - 1].type === 'IDENT' && ['function', 'let', 'var', 'const'].includes(tokens[i - 1].value)) {
        continue;
      }
      // Skip function calls `Q1(...)`
      if (tokens[i + 1]?.type === 'PUNC' && tokens[i + 1].value === '(') continue;

      const q = byCode.get(t.value.toLowerCase()) || byStableId.get(t.value);
      if (q) {
        found.set(q.stableId, q);
      }
    }
    return Array.from(found.values());
  } catch {
    return [];
  }
}

export function detectOutOfOrderReferences(definition: QuestionnaireDefinition): FlowOrderWarning[] {
  const warnings: FlowOrderWarning[] = [];
  const allQuestions = flattenQuestions(definition);
  const indexByStableId = new Map<string, number>();
  allQuestions.forEach((q, idx) => indexByStableId.set(q.stableId, idx));

  let cursor = 0;
  for (const sec of definition.sections) {
    const secStartIdx = cursor;
    const secEndIdx = cursor + sec.questions.length - 1;

    // Section Start script: cannot depend on questions inside or after this section
    for (const ref of extractScriptQuestionRefs(sec.startScript, allQuestions)) {
      const refIdx = indexByStableId.get(ref.stableId) ?? -1;
      if (refIdx >= secStartIdx) {
        warnings.push({
          scope: 'SECTION_START',
          sectionId: sec.id,
          sectionTitle: sec.title,
          referencedQuestionCode: ref.code,
          referencedQuestionStableId: ref.stableId,
          message: `Section "${sec.title}" Start Script references "${ref.code}", which is not earlier in the survey flow.`,
        });
      }
    }

    // Section End & Validation scripts: cannot depend on questions in later sections
    for (const ref of extractScriptQuestionRefs(sec.endScript, allQuestions)) {
      const refIdx = indexByStableId.get(ref.stableId) ?? -1;
      if (refIdx > secEndIdx) {
        warnings.push({
          scope: 'SECTION_END',
          sectionId: sec.id,
          sectionTitle: sec.title,
          referencedQuestionCode: ref.code,
          referencedQuestionStableId: ref.stableId,
          message: `Section "${sec.title}" End Script references "${ref.code}", which appears in a later section.`,
        });
      }
    }

    const secValScripts = [
      sec.validationScript || '',
      ...(sec.validationRules || []).map((r) => r.script),
    ].join('\n');
    for (const ref of extractScriptQuestionRefs(secValScripts, allQuestions)) {
      const refIdx = indexByStableId.get(ref.stableId) ?? -1;
      if (refIdx > secEndIdx) {
        warnings.push({
          scope: 'SECTION_VALIDATION',
          sectionId: sec.id,
          sectionTitle: sec.title,
          referencedQuestionCode: ref.code,
          referencedQuestionStableId: ref.stableId,
          message: `Section "${sec.title}" Validation references "${ref.code}", which appears in a later section.`,
        });
      }
    }

    // Per-question checks
    for (const q of sec.questions) {
      const qIdx = indexByStableId.get(q.stableId) ?? cursor;

      // Simple show/hide rules
      const condIds = new Set<string>();
      if (q.conditionMode !== 'code') {
        if (q.condition?.questionStableId) condIds.add(q.condition.questionStableId);
        for (const r of q.conditionGroup?.rules || []) {
          if (r.questionStableId) condIds.add(r.questionStableId);
        }
      }
      for (const refId of condIds) {
        const refIdx = indexByStableId.get(refId);
        if (refIdx !== undefined && refIdx >= qIdx) {
          const refQ = allQuestions[refIdx];
          warnings.push({
            scope: 'QUESTION_CONDITION',
            sectionId: sec.id,
            sectionTitle: sec.title,
            questionStableId: q.stableId,
            questionCode: q.code,
            referencedQuestionCode: refQ.code,
            referencedQuestionStableId: refQ.stableId,
            message: `${q.code} Show/Hide rule refers to "${refQ.code}", which is no longer earlier in the flow.`,
          });
        }
      }

      // Control script (ignored in Simple mode, where condition rows are authoritative)
      const controlScriptToCheck = q.conditionMode === 'simple' ? null : q.controlScript;
      for (const ref of extractScriptQuestionRefs(controlScriptToCheck, allQuestions)) {
        if (ref.stableId === q.stableId) continue;
        const refIdx = indexByStableId.get(ref.stableId) ?? -1;
        if (refIdx >= qIdx) {
          warnings.push({
            scope: 'QUESTION_CONTROL',
            sectionId: sec.id,
            sectionTitle: sec.title,
            questionStableId: q.stableId,
            questionCode: q.code,
            referencedQuestionCode: ref.code,
            referencedQuestionStableId: ref.stableId,
            message: `${q.code} Control Script refers to "${ref.code}", which is no longer earlier in the flow.`,
          });
        }
      }

      // Validation scripts & rules
      const qValScripts = [
        q.validation?.customScript || '',
        ...(q.validation?.rules || []).map((r) => r.script),
      ].join('\n');
      for (const ref of extractScriptQuestionRefs(qValScripts, allQuestions)) {
        if (ref.stableId === q.stableId) continue;
        const refIdx = indexByStableId.get(ref.stableId) ?? -1;
        if (refIdx > qIdx) {
          warnings.push({
            scope: 'QUESTION_VALIDATION',
            sectionId: sec.id,
            sectionTitle: sec.title,
            questionStableId: q.stableId,
            questionCode: q.code,
            referencedQuestionCode: ref.code,
            referencedQuestionStableId: ref.stableId,
            message: `${q.code} Validation refers to "${ref.code}", which appears later in the flow.`,
          });
        }
      }

      cursor++;
    }
  }

  return warnings;
}

// ============================================================
// Loop helpers (chapter loops)
// ============================================================

export const MAX_LOOP_ITERATIONS = 100;

export interface LoopResolution {
  items: unknown[];
  enabled: boolean;
  error?: string;
}

export function getAnswerForIteration(
  answers: Record<string, unknown>,
  stableId: string,
  index0: number
): unknown {
  const raw = answers[stableId];
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && '__loop' in (raw as Record<string, unknown>)) {
    const arr = (raw as { __loop?: unknown[] }).__loop || [];
    return arr[index0];
  }
  return undefined;
}

export function wrapLoopAnswers(stableId: string, iterationCount: number, perIteration: unknown[]): { __loop: unknown[] } {
  const arr = new Array(Math.max(iterationCount, perIteration.length)).fill(undefined);
  for (let i = 0; i < perIteration.length; i++) arr[i] = perIteration[i];
  return { __loop: arr };
}

export function buildLoopEnv(
  items: unknown[],
  index0: number,
  baseEnv: Record<string, unknown> = {}
): Record<string, unknown> {
  const item = items[index0];
  return {
    ...baseEnv,
    loopItem: item,
    item,
    loopIndex: index0 + 1,
    index: index0 + 1,
    loopIndex0: index0,
    loopItems: items,
    loopTotal: items.length,
    loopCount: items.length,
  };
}

export function runScriptValue(
  script: string,
  ctx: {
    allQuestions: QuestionDef[];
    answers: Record<string, unknown>;
    library?: ScriptLibraryContext;
    env?: Record<string, unknown>;
    question?: QuestionDef;
    section?: SectionDef;
  }
): { ok: boolean; value?: unknown; error?: string } {
  const trimmed = script.trim();
  if (!trimmed) return { ok: true, value: undefined };
  try {
    const tokens = tokenize(trimmed);
    const stmts = new Parser(tokens).parseProgram();
    const rt = createRuntime({
      question: ctx.question,
      section: ctx.section,
      allQuestions: ctx.allQuestions,
      answers: ctx.answers,
      initialEnv: ctx.env,
      library: ctx.library,
    });
    let last: unknown;
    try {
      for (const s of stmts) {
        last = execStmt(rt, rt.rootScope, s);
      }
    } catch (sig) {
      if (sig instanceof ReturnSignal) {
        // If script declared a function with the same name as the loop code, call it
        return { ok: true, value: sig.value };
      }
      throw sig;
    }
    // If the script declared a single function, call it to compute the loop source
    if (stmts.length > 0 && stmts.every((st) => st.kind === 'fnDecl' || st.kind === 'block')) {
      const firstFn = stmts.find((st) => st.kind === 'fnDecl') as { kind: 'fnDecl'; name: string } | undefined;
      if (firstFn) {
        const fn = rt.functions.get(firstFn.name) || rt.functions.get(firstFn.name.toLowerCase());
        if (fn) {
          return { ok: true, value: invokeScriptFn(rt, fn, []) };
        }
      }
    }
    return { ok: true, value: unwrapVal(last) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Script execution failed' };
  }
}

export function resolveLoopItems(
  loop: LoopConfig | null | undefined,
  allQuestions: QuestionDef[],
  answers: Record<string, unknown>,
  library?: ScriptLibraryContext,
  env: Record<string, unknown> = {}
): LoopResolution {
  if (!loop || !loop.enabled) return { items: [], enabled: false };
  const maxIter = Math.min(
    Math.max(1, Number(loop.maxIterations ?? MAX_LOOP_ITERATIONS) || MAX_LOOP_ITERATIONS),
    500
  );
  const clampCount = (n: number) => Math.max(0, Math.min(maxIter, Math.floor(Number.isFinite(n) ? n : 0)));

  if (loop.source === 'fixed') {
    const n = clampCount(Number(loop.fixedCount ?? 0));
    return { items: Array.from({ length: n }, (_, i) => i + 1), enabled: true };
  }

  if (loop.source === 'question') {
    const q = allQuestions.find((x) => x.stableId === loop.questionStableId);
    if (!q) return { items: [], enabled: true, error: 'Loop source question not found' };
    const raw = answers[q.stableId];
    let numVal: unknown = raw;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const obj = raw as Record<string, unknown>;
      if (obj.special) return { items: [], enabled: true };
      if ('value' in obj) numVal = obj.value;
    }
    const n = clampCount(Number(numVal));
    return { items: Array.from({ length: n }, (_, i) => i + 1), enabled: true };
  }

  if (loop.source === 'maOptions') {
    const q = allQuestions.find((x) => x.stableId === loop.questionStableId);
    if (!q) return { items: [], enabled: true, error: 'Loop MA question not found' };
    const raw = answers[q.stableId];
    const selected: string[] =
      raw && typeof raw === 'object' && !Array.isArray(raw) && 'value' in (raw as Record<string, unknown>)
        ? Array.isArray((raw as { value?: unknown[] }).value)
          ? ((raw as { value?: unknown[] }).value as unknown[]).map(String)
          : []
        : Array.isArray(raw)
          ? raw.map(String)
          : [];
    const items: unknown[] = [];
    for (const opt of q.options || []) {
      if (selected.includes(opt.id)) {
        items.push({ label: opt.label, code: opt.code, value: opt.id, id: opt.id, index: items.length + 1 });
        if (items.length >= maxIter) break;
      }
    }
    return { items, enabled: true };
  }

  if (loop.source === 'code') {
    const res = runScriptValue(loop.code || '', { allQuestions, answers, library, env });
    if (!res.ok) return { items: [], enabled: true, error: res.error || 'Loop code failed' };
    const val = res.value;
    if (Array.isArray(val)) return { items: val.slice(0, maxIter), enabled: true };
    if (typeof val === 'number') {
      const n = clampCount(val);
      return { items: Array.from({ length: n }, (_, i) => i + 1), enabled: true };
    }
    if (val == null) return { items: [], enabled: true };
    return { items: [val], enabled: true };
  }

  return { items: [], enabled: true };
}

// ============================================================
// Chapter (section) visibility rules
// ============================================================

export function evaluateSectionRuleVisibility(
  section: SectionDef,
  allQuestions: QuestionDef[],
  answers: Record<string, unknown>
): boolean {
  if (section.conditionMode === 'code') return true;
  const hasRule =
    Boolean(section.condition?.questionStableId) ||
    Boolean(section.conditionGroup?.rules && section.conditionGroup.rules.length > 0);
  if (!hasRule) return true;
  return evaluateConditionGroup(section.conditionGroup, section.condition, answers, allQuestions);
}

export function evaluateSectionState(
  section: SectionDef,
  allQuestions: QuestionDef[],
  answers: Record<string, unknown>,
  env: Record<string, unknown> = {},
  library?: ScriptLibraryContext,
  randomSeed?: number | string
): SectionScriptResult & { ruleHidden: boolean } {
  const ruleVisible = evaluateSectionRuleVisibility(section, allQuestions, answers);
  if (!ruleVisible) {
    return {
      visible: false,
      hiddenQuestionIds: new Set<string>(),
      shownQuestionIds: new Set<string>(),
      updatedAnswers: {},
      env: { ...env },
      errors: [],
      flow: null,
      buttonOverrides: {},
      randomizations: {},
      ruleHidden: true,
    };
  }
  let codeRuleHidden = false;
  let visibilityRandomizations: Record<string, QuestionRandomization> = {};
  if (section.conditionMode === 'code' && section.visibilityScript?.trim()) {
    const ruleRes = evaluateSectionScript(
      section.visibilityScript,
      section,
      allQuestions,
      answers,
      env,
      library,
      randomSeed
    );
    if (!ruleRes.visible) {
      codeRuleHidden = true;
      return {
        visible: false,
        hiddenQuestionIds: new Set<string>(),
        shownQuestionIds: new Set<string>(),
        updatedAnswers: {},
        env: { ...env },
        errors: [],
        flow: null,
        buttonOverrides: {},
        randomizations: {},
        ruleHidden: true,
      };
    }
    visibilityRandomizations = ruleRes.randomizations || {};
  }

  const startRes = evaluateSectionScript(
    section.startScript,
    section,
    allQuestions,
    answers,
    env,
    library,
    randomSeed
  );
  // Whichever chapter script ran before the page rendered can request
  // display-order randomization; a Start script call overrides a Show/Hide call.
  const mergedRandomizations: Record<string, QuestionRandomization> = {
    ...visibilityRandomizations,
  };
  for (const [stableId, rnd] of Object.entries(startRes.randomizations || {})) {
    mergedRandomizations[stableId] = { ...(mergedRandomizations[stableId] || {}), ...rnd };
  }
  return {
    ...startRes,
    randomizations: mergedRandomizations,
    ruleHidden: codeRuleHidden,
  };
}

export function describeConditionText(
  group: ConditionGroup | null | undefined,
  legacyCondition: QuestionCondition | null | undefined,
  allQuestions: QuestionDef[]
): string {
  const rules: ConditionRuleItem[] =
    group && group.rules && group.rules.length > 0
      ? group.rules
      : legacyCondition && legacyCondition.questionStableId
        ? [{ id: 'legacy', ...legacyCondition }]
        : [];
  if (rules.length === 0) return '';
  const opLabel: Record<ConditionOperator, string> = {
    equals: '=',
    not_equals: '!=',
    contains: 'contains',
    not_contains: 'not contains',
    greater_than: '>',
    less_than: '<',
    greater_or_equal: '>=',
    less_or_equal: '<=',
    is_empty: 'is empty',
    is_not_empty: 'is answered',
  };
  const parts = rules.map((r, idx) => {
    const q = allQuestions.find((x) => x.stableId === r.questionStableId);
    const label = q ? q.code : r.questionStableId || '?';
    let valText = '';
    if (r.operator !== 'is_empty' && r.operator !== 'is_not_empty') {
      const opt = q?.options?.find((o) => o.id === r.value || String(o.code) === r.value);
      valText = opt ? opt.label : r.value;
    }
    const expr = `${label} ${opLabel[r.operator] || r.operator}${valText ? ` ${valText}` : ''}`;
    if (idx === 0) return expr;
    return `${r.connector === 'OR' ? 'OR' : 'AND'} ${expr}`;
  });
  return `Visible when: ${parts.join(' ')}`;
}

export function describeSectionVisibility(
  section: SectionDef,
  allQuestions: QuestionDef[]
): string {
  if (section.conditionMode === 'code') {
    return section.visibilityScript?.trim()
      ? `Show/Hide code: ${section.visibilityScript.trim()}`
      : '';
  }
  return describeConditionText(section.conditionGroup, section.condition, allQuestions);
}

// ============================================================
// Code validation (syntax + unknown variables / functions)
// ============================================================

export interface ScriptValidationOptions {
  questionCodes?: string[];
  functionNames?: string[];
  extraVariables?: string[];
  allowAssignToUnknown?: boolean;
}

export interface ScriptValidationIssue {
  message: string;
  line?: number;
  column?: number;
}

const BUILTIN_NAME_LIST = [
  'error', 'fail', 'invalid', 'warn', 'warning', 'softwarn', 'valid', 'ok', 'pass',
  'show', 'hide', 'hidequestion', 'showquestion', 'setanswer', 'setvar', 'getvar',
  'hideoption', 'showoption', 'hidealloptions', 'showalloptions', 'hiderow', 'showrow',
  'hidecolumn', 'hidecol', 'showcolumn', 'showcol',
  'randomanswer', 'randomgridchoice',
  'isempty', 'empty', 'isanswered', 'count', 'length', 'len', 'selectedcodes',
  'contains', 'includes', 'format', 'textformat', 'stringformat', 'sprintf',
  'filter', 'map', 'find', 'some', 'every', 'reduce', 'flat', 'flatten', 'join',
  'push', 'slice', 'unique', 'number', 'num', 'parsefloat', 'parseint', 'string', 'str',
  'boolean', 'bool', 'isarray', 'typeof', 'abs', 'round', 'floor', 'ceil', 'min', 'max',
  'sum', 'avg', 'regex', 'regexmatch', 'jsonparse', 'jsonstringify', 'now', 'today',
  'trim', 'lower', 'tolowercase', 'upper', 'touppercase',
  // Flow-control + navigation functions
  'skip', 'skipcurrent', 'gotoend', 'terminate', 'submit',
  'hideback', 'showback', 'hidenext', 'shownext',
];

const BUILTIN_NAMES = new Set(BUILTIN_NAME_LIST.map((n) => n.toLowerCase()));

const GLOBAL_VARIABLE_NAMES = new Set([
  'this', 'value', 'answer', 'current', 'options', 'rows', 'columns', 'cols', 'math', 'json',
  'loopitem', 'item', 'loopindex', 'index', 'loopindex0', 'loopitems', 'looptotal', 'loopcount',
  'contains', 'includes',
]);

const RESERVED_VARIABLE_NAMES = new Set([
  'if', 'else', 'for', 'foreach', 'while', 'loop', 'try', 'catch', 'finally', 'throw',
  'function', 'return', 'let', 'var', 'const', 'true', 'false', 'null', 'undefined',
  'and', 'or', 'not', 'in', 'of', 'contains', 'break', 'continue', 'new',
]);

export function isReservedVariableName(name: string): boolean {
  return RESERVED_VARIABLE_NAMES.has(name.trim().toLowerCase());
}

interface ValidationWalkContext {
  scopes: Array<Set<string>>;
  functionNames: Set<string>; // lowercase
  questionCodes: Set<string>; // lowercase
  extraVariables: Set<string>;
  allowAssignToUnknown: boolean;
  issues: ScriptValidationIssue[];
}

function isKnownVariable(ctx: ValidationWalkContext, name: string): boolean {
  for (let i = ctx.scopes.length - 1; i >= 0; i--) {
    if (ctx.scopes[i].has(name)) return true;
  }
  const lower = name.toLowerCase();
  if (GLOBAL_VARIABLE_NAMES.has(lower)) return true;
  if (ctx.questionCodes.has(lower)) return true;
  if (ctx.functionNames.has(lower)) return true;
  if (BUILTIN_NAMES.has(lower)) return true;
  if (ctx.extraVariables.has(name) || ctx.extraVariables.has(lower)) return true;
  return false;
}

function collectDirectScopeDecls(stmts: Stmt[], target: Set<string>): void {
  for (const st of stmts) {
    if (st.kind === 'varDecl') target.add(st.name);
    else if (st.kind === 'fnDecl') target.add(st.name);
    else if (st.kind === 'seq') collectDirectScopeDecls(st.body, target);
  }
}

function collectImplicitAssignsExpr(expr: Expr, target: Set<string>): void {
  switch (expr.kind) {
    case 'assignExpr':
      if (expr.target.kind === 'ident') target.add(expr.target.name);
      collectImplicitAssignsExpr(expr.value, target);
      collectImplicitAssignsExpr(expr.target, target);
      break;
    case 'update':
      if (expr.target.kind === 'ident') target.add(expr.target.name);
      break;
    case 'array': expr.items.forEach((x) => collectImplicitAssignsExpr(x, target)); break;
    case 'object': expr.entries.forEach((e) => collectImplicitAssignsExpr(e.value, target)); break;
    case 'member': collectImplicitAssignsExpr(expr.object, target); break;
    case 'index':
      collectImplicitAssignsExpr(expr.object, target);
      collectImplicitAssignsExpr(expr.index, target);
      break;
    case 'callExpr':
      collectImplicitAssignsExpr(expr.callee, target);
      expr.args.forEach((x) => collectImplicitAssignsExpr(x, target));
      break;
    case 'methodCall':
      collectImplicitAssignsExpr(expr.object, target);
      expr.args.forEach((x) => collectImplicitAssignsExpr(x, target));
      break;
    case 'fn': collectImplicitAssignsStmt(expr.body, target); break;
    case 'newExpr': expr.args.forEach((x) => collectImplicitAssignsExpr(x, target)); break;
    case 'unary': collectImplicitAssignsExpr(expr.expr, target); break;
    case 'binary':
      collectImplicitAssignsExpr(expr.left, target);
      collectImplicitAssignsExpr(expr.right, target);
      break;
    case 'ternary':
      collectImplicitAssignsExpr(expr.cond, target);
      collectImplicitAssignsExpr(expr.whenTrue, target);
      collectImplicitAssignsExpr(expr.whenFalse, target);
      break;
    case 'range':
      collectImplicitAssignsExpr(expr.start, target);
      collectImplicitAssignsExpr(expr.end, target);
      break;
    default: break;
  }
}

function collectImplicitAssignsStmt(stmt: Stmt, target: Set<string>): void {
  switch (stmt.kind) {
    case 'block':
    case 'seq': stmt.body.forEach((x) => collectImplicitAssignsStmt(x, target)); break;
    case 'if':
      collectImplicitAssignsExpr(stmt.cond, target);
      collectImplicitAssignsStmt(stmt.thenBranch, target);
      if (stmt.elseBranch) collectImplicitAssignsStmt(stmt.elseBranch, target);
      break;
    case 'loopIn':
      collectImplicitAssignsExpr(stmt.iterable, target);
      collectImplicitAssignsStmt(stmt.body, target);
      break;
    case 'for':
      if (stmt.init) collectImplicitAssignsStmt(stmt.init, target);
      if (stmt.cond) collectImplicitAssignsExpr(stmt.cond, target);
      if (stmt.update) collectImplicitAssignsExpr(stmt.update, target);
      collectImplicitAssignsStmt(stmt.body, target);
      break;
    case 'while':
      collectImplicitAssignsExpr(stmt.cond, target);
      collectImplicitAssignsStmt(stmt.body, target);
      break;
    case 'try':
      collectImplicitAssignsStmt(stmt.tryBlock, target);
      if (stmt.catchBlock) collectImplicitAssignsStmt(stmt.catchBlock, target);
      if (stmt.finallyBlock) collectImplicitAssignsStmt(stmt.finallyBlock, target);
      break;
    case 'throw': collectImplicitAssignsExpr(stmt.value, target); break;
    case 'fnDecl': collectImplicitAssignsStmt(stmt.body, target); break;
    case 'varDecl': collectImplicitAssignsExpr(stmt.value, target); break;
    case 'return': if (stmt.value) collectImplicitAssignsExpr(stmt.value, target); break;
    case 'expr': collectImplicitAssignsExpr(stmt.expr, target); break;
    default: break;
  }
}

function walkExprForValidation(ctx: ValidationWalkContext, expr: Expr): void {
  switch (expr.kind) {
    case 'literal': break;
    case 'ident': {
      if (!isKnownVariable(ctx, expr.name)) {
        ctx.issues.push({
          message: `Unknown variable "${expr.name}"`,
          line: expr.line,
          column: expr.col,
        });
      }
      break;
    }
    case 'array': expr.items.forEach((x) => walkExprForValidation(ctx, x)); break;
    case 'object': expr.entries.forEach((e) => walkExprForValidation(ctx, e.value)); break;
    case 'member': walkExprForValidation(ctx, expr.object); break;
    case 'index':
      walkExprForValidation(ctx, expr.object);
      walkExprForValidation(ctx, expr.index);
      break;
    case 'callExpr': {
      if (expr.callee.kind === 'ident') {
        const name = expr.callee.name;
        const inScope = ctx.scopes.some((s) => s.has(name));
        const lower = name.toLowerCase();
        const known =
          inScope ||
          ctx.functionNames.has(lower) ||
          BUILTIN_NAMES.has(lower) ||
          GLOBAL_VARIABLE_NAMES.has(lower) &&
            ['filter', 'map', 'find', 'some', 'every', 'reduce', 'flat', 'flatten', 'join', 'push', 'slice', 'unique', 'number', 'num', 'string', 'str', 'boolean', 'bool', 'contains', 'includes', 'isempty', 'empty', 'isanswered', 'count', 'length', 'len', 'selectedcodes', 'abs', 'round', 'floor', 'ceil', 'min', 'max', 'sum', 'avg', 'trim', 'lower', 'upper', 'regex', 'regexmatch', 'jsonparse', 'jsonstringify', 'format', 'textformat', 'stringformat', 'sprintf', 'typeof', 'isarray', 'parseint', 'parsefloat'].includes(lower);
        if (!known) {
          ctx.issues.push({
            message: `Unknown function "${name}"`,
            line: expr.callee.line,
            column: expr.callee.col,
          });
        }
      } else {
        walkExprForValidation(ctx, expr.callee);
      }
      expr.args.forEach((a) => walkExprForValidation(ctx, a));
      break;
    }
    case 'methodCall':
      walkExprForValidation(ctx, expr.object);
      expr.args.forEach((a) => walkExprForValidation(ctx, a));
      break;
    case 'fn': {
      const scope = new Set<string>(expr.params);
      ctx.scopes.push(scope);
      walkStmtForValidation(ctx, expr.body);
      ctx.scopes.pop();
      break;
    }
    case 'newExpr': expr.args.forEach((a) => walkExprForValidation(ctx, a)); break;
    case 'unary': walkExprForValidation(ctx, expr.expr); break;
    case 'update': walkExprForValidation(ctx, expr.target); break;
    case 'assignExpr':
      walkExprForValidation(ctx, expr.target);
      walkExprForValidation(ctx, expr.value);
      break;
    case 'binary':
      walkExprForValidation(ctx, expr.left);
      walkExprForValidation(ctx, expr.right);
      break;
    case 'ternary':
      walkExprForValidation(ctx, expr.cond);
      walkExprForValidation(ctx, expr.whenTrue);
      walkExprForValidation(ctx, expr.whenFalse);
      break;
    case 'range':
      walkExprForValidation(ctx, expr.start);
      walkExprForValidation(ctx, expr.end);
      break;
  }
}

function walkStmtForValidation(ctx: ValidationWalkContext, stmt: Stmt): void {
  switch (stmt.kind) {
    case 'block': {
      const scope = new Set<string>();
      collectDirectScopeDecls(stmt.body, scope);
      ctx.scopes.push(scope);
      stmt.body.forEach((s) => walkStmtForValidation(ctx, s));
      ctx.scopes.pop();
      break;
    }
    case 'seq': {
      const scope = new Set<string>();
      collectDirectScopeDecls(stmt.body, scope);
      ctx.scopes.push(scope);
      stmt.body.forEach((s) => walkStmtForValidation(ctx, s));
      ctx.scopes.pop();
      break;
    }
    case 'if':
      walkExprForValidation(ctx, stmt.cond);
      walkStmtForValidation(ctx, stmt.thenBranch);
      if (stmt.elseBranch) walkStmtForValidation(ctx, stmt.elseBranch);
      break;
    case 'loopIn': {
      walkExprForValidation(ctx, stmt.iterable);
      const scope = new Set<string>([stmt.varName]);
      ctx.scopes.push(scope);
      walkStmtForValidation(ctx, stmt.body);
      ctx.scopes.pop();
      break;
    }
    case 'for': {
      const scope = new Set<string>();
      if (stmt.init && stmt.init.kind === 'varDecl') scope.add(stmt.init.name);
      ctx.scopes.push(scope);
      if (stmt.init) walkStmtForValidation(ctx, stmt.init);
      if (stmt.cond) walkExprForValidation(ctx, stmt.cond);
      if (stmt.update) walkExprForValidation(ctx, stmt.update);
      walkStmtForValidation(ctx, stmt.body);
      ctx.scopes.pop();
      break;
    }
    case 'while':
      walkExprForValidation(ctx, stmt.cond);
      walkStmtForValidation(ctx, stmt.body);
      break;
    case 'try':
      walkStmtForValidation(ctx, stmt.tryBlock);
      ctx.scopes.push(new Set(stmt.catchVar ? [stmt.catchVar] : []));
      if (stmt.catchBlock) walkStmtForValidation(ctx, stmt.catchBlock);
      ctx.scopes.pop();
      if (stmt.finallyBlock) walkStmtForValidation(ctx, stmt.finallyBlock);
      break;
    case 'throw': walkExprForValidation(ctx, stmt.value); break;
    case 'fnDecl': {
      const scope = new Set<string>([...stmt.params, stmt.name]);
      ctx.scopes.push(scope);
      walkStmtForValidation(ctx, stmt.body);
      ctx.scopes.pop();
      break;
    }
    case 'varDecl': walkExprForValidation(ctx, stmt.value); break;
    case 'return': if (stmt.value) walkExprForValidation(ctx, stmt.value); break;
    case 'expr': walkExprForValidation(ctx, stmt.expr); break;
    case 'break':
    case 'continue': break;
  }
}

export function validateScript(
  script: string,
  opts: ScriptValidationOptions = {}
): { valid: boolean; error?: string; line?: number; column?: number; errors: ScriptValidationIssue[] } {
  const trimmed = script.trim();
  if (!trimmed) return { valid: true, errors: [] };

  let stmts: Stmt[];
  try {
    const tokens = tokenize(trimmed);
    stmts = new Parser(tokens).parseProgram();
  } catch (err) {
    if (err instanceof ScriptSyntaxError) {
      const issue = { message: err.message, line: err.line, column: err.column };
      return { valid: false, error: err.message, line: err.line, column: err.column, errors: [issue] };
    }
    const msg = err instanceof Error ? err.message : 'Syntax error';
    return { valid: false, error: msg, errors: [{ message: msg }] };
  }

  const functionNames = new Set<string>((opts.functionNames || []).map((n) => n.toLowerCase()));
  // Functions declared inside this script are callable anywhere in the script
  const collectFnDecls = (list: Stmt[]) => {
    for (const st of list) {
      if (st.kind === 'fnDecl') functionNames.add(st.name.toLowerCase());
      else if (st.kind === 'block' || st.kind === 'seq') collectFnDecls(st.body);
    }
  };
  collectFnDecls(stmts);

  const topScope = new Set<string>();
  collectDirectScopeDecls(stmts, topScope);
  if (opts.allowAssignToUnknown !== false) {
    const implicit = new Set<string>();
    stmts.forEach((st) => collectImplicitAssignsStmt(st, implicit));
    implicit.forEach((n) => topScope.add(n));
  }

  const ctx: ValidationWalkContext = {
    scopes: [topScope],
    functionNames,
    questionCodes: new Set((opts.questionCodes || []).map((c) => c.toLowerCase())),
    extraVariables: new Set([...(opts.extraVariables || []), ...Array.from(topScope)]),
    allowAssignToUnknown: opts.allowAssignToUnknown !== false,
    issues: [],
  };
  stmts.forEach((st) => walkStmtForValidation(ctx, st));

  if (ctx.issues.length === 0) return { valid: true, errors: [] };
  const first = ctx.issues[0];
  return {
    valid: false,
    error: first.line ? `Line ${first.line}: ${first.message}` : first.message,
    line: first.line,
    column: first.column,
    errors: ctx.issues,
  };
}

export function collectSetVarNames(definition: QuestionnaireDefinition): string[] {
  const names = new Set<string>();
  const re = /setVar\s*\(\s*["']([A-Za-z_$][A-Za-z0-9_$]*)["']/g;
  for (const script of collectAllDefinitionScripts(definition)) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(script)) !== null) names.add(m[1]);
  }
  return Array.from(names);
}

export function collectAllDefinitionScripts(definition: QuestionnaireDefinition): string[] {
  const out: string[] = [];
  const push = (v: string | null | undefined) => {
    if (v && v.trim()) out.push(v);
  };
  for (const sec of definition.sections || []) {
    push(sec.startScript);
    push(sec.endScript);
    push(sec.validationScript);
    push(sec.visibilityScript);
    push(sec.loop?.code);
    for (const r of sec.validationRules || []) push(r.script);
    for (const q of sec.questions || []) {
      push(q.controlScript);
      push(q.validation?.customScript);
      for (const r of q.validation?.rules || []) push(r.script);
    }
  }
  return out;
}

export function validateDefinitionScripts(
  definition: QuestionnaireDefinition,
  opts: { functionNames?: string[]; extraVariables?: string[] } = {}
): CodeValidationIssue[] {
  const issues: CodeValidationIssue[] = [];
  const allQuestions = flattenQuestions(definition);
  const questionCodes = allQuestions.map((q) => q.code).filter(Boolean);
  const functionNames = opts.functionNames || [];
  const extraVariables = [
    ...(opts.extraVariables || []),
    ...collectSetVarNames(definition),
    'loopItem', 'item', 'loopIndex', 'index', 'loopIndex0', 'loopItems', 'loopTotal', 'loopCount',
  ];

  // Duplicate / reserved variable names
  const seen = new Map<string, QuestionDef>();
  for (const q of allQuestions) {
    const code = (q.code || '').trim();
    if (!code) {
      issues.push({
        scope: 'question.variable',
        sectionId: findSectionIdForQuestion(definition, q.stableId),
        questionStableId: q.stableId,
        field: 'code',
        message: 'Variable name cannot be empty',
      });
      continue;
    }
    if (isReservedVariableName(code)) {
      issues.push({
        scope: 'question.variable',
        sectionId: findSectionIdForQuestion(definition, q.stableId),
        questionStableId: q.stableId,
        questionCode: code,
        field: 'code',
        message: `Variable name "${code}" is a reserved word`,
      });
    }
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(code)) {
      issues.push({
        scope: 'question.variable',
        sectionId: findSectionIdForQuestion(definition, q.stableId),
        questionStableId: q.stableId,
        questionCode: code,
        field: 'code',
        message: `Variable name "${code}" must start with a letter or underscore and contain only letters, digits and underscores`,
      });
    }
    const key = code.toLowerCase();
    if (seen.has(key)) {
      issues.push({
        scope: 'question.variable',
        sectionId: findSectionIdForQuestion(definition, q.stableId),
        questionStableId: q.stableId,
        questionCode: code,
        field: 'code',
        message: `Duplicate variable name "${code}" (already used by ${seen.get(key)?.code})`,
      });
    } else {
      seen.set(key, q);
    }
  }

  const check = (
    script: string | null | undefined,
    meta: Omit<CodeValidationIssue, 'message' | 'line' | 'column'>,
    scriptFunctionNames?: string[]
  ) => {
    if (!script || !script.trim()) return;
    const res = validateScript(script, {
      questionCodes,
      functionNames: [...functionNames, ...(scriptFunctionNames || [])],
      extraVariables,
    });
    for (const issue of res.errors) {
      issues.push({
        ...meta,
        line: issue.line,
        column: issue.column,
        message: issue.message,
      });
    }
  };

  for (const sec of definition.sections || []) {
    const secMeta = { sectionId: sec.id, sectionTitle: sec.title };
    if (sec.conditionMode === 'code') {
      check(sec.visibilityScript, { ...secMeta, scope: 'section.visibility', field: 'visibilityScript' });
    }
    check(sec.startScript, { ...secMeta, scope: 'section.start', field: 'startScript' });
    check(sec.endScript, { ...secMeta, scope: 'section.end', field: 'endScript' });
    check(sec.validationScript, { ...secMeta, scope: 'section.validation', field: 'validationScript' });
    for (const rule of sec.validationRules || []) {
      check(rule.script, { ...secMeta, scope: 'section.validationRule', field: `validationRules:${rule.id}` });
    }
    if (sec.loop?.enabled && sec.loop.source === 'code') {
      check(sec.loop.code, { ...secMeta, scope: 'section.loop', field: 'loop.code' });
    }
    for (const q of sec.questions || []) {
      const qMeta = {
        ...secMeta,
        questionStableId: q.stableId,
        questionCode: q.code,
        field: '',
      };
      if (q.conditionMode === 'code' || (q.conditionMode === undefined && q.controlScript?.trim())) {
        check(q.controlScript, { ...qMeta, scope: 'question.control', field: 'controlScript' });
      }
      check(q.validation?.customScript, { ...qMeta, scope: 'question.validation', field: 'validation.customScript' });
      for (const rule of q.validation?.rules || []) {
        check(rule.script, { ...qMeta, scope: 'question.validationRule', field: `validation.rules:${rule.id}` });
      }
    }
  }

  return issues;
}

function findSectionIdForQuestion(definition: QuestionnaireDefinition, stableId: string): string | undefined {
  for (const sec of definition.sections || []) {
    if ((sec.questions || []).some((q) => q.stableId === stableId)) return sec.id;
  }
  return undefined;
}

// ============================================================
// Variable rename helpers (identifier + piping aware)
// ============================================================

export function renameIdentifierInScript(
  script: string,
  oldName: string,
  newName: string
): { text: string; count: number } {
  if (!script || !oldName) return { text: script, count: 0 };
  const lowerOld = oldName.toLowerCase();
  let out = '';
  let i = 0;
  let count = 0;
  const n = script.length;
  while (i < n) {
    const c = script[i];
    if (c === '/' && script[i + 1] === '/') {
      const nl = script.indexOf('\n', i);
      const end = nl === -1 ? n : nl;
      out += script.slice(i, end);
      i = end;
      continue;
    }
    if (c === '/' && script[i + 1] === '*') {
      const close = script.indexOf('*/', i + 2);
      const end = close === -1 ? n : close + 2;
      out += script.slice(i, end);
      i = end;
      continue;
    }
    if (c === '"' || c === "'") {
      const quote = c;
      let j = i + 1;
      while (j < n) {
        if (script[j] === '\\') {
          j += 2;
          continue;
        }
        if (script[j] === quote) {
          j++;
          break;
        }
        j++;
      }
      out += script.slice(i, j);
      i = j;
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < n && /[A-Za-z0-9_$]/.test(script[j])) j++;
      const ident = script.slice(i, j);
      if (ident.toLowerCase() === lowerOld) {
        out += newName;
        count++;
      } else {
        out += ident;
      }
      i = j;
      continue;
    }
    out += c;
    i++;
  }
  return { text: out, count };
}

export function renamePipingInText(
  text: string,
  oldCode: string,
  newCode: string
): { text: string; count: number } {
  if (!text || !oldCode || !text.includes('{')) return { text, count: 0 };
  const escaped = oldCode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\{${escaped}(?=\\s*[.}])`, 'gi');
  let count = 0;
  const next = text.replace(re, () => {
    count++;
    return `{${newCode}`;
  });
  return { text: next, count };
}

export function planVariableRename(
  definition: QuestionnaireDefinition,
  stableId: string,
  newCodeRaw: string
): { changes: RenameChange[]; updated: QuestionnaireDefinition; oldCode: string; newCode: string } {
  const newCode = newCodeRaw.trim();
  const updated = JSON.parse(JSON.stringify(definition)) as QuestionnaireDefinition;
  const changes: RenameChange[] = [];
  let oldCode = '';

  for (const sec of updated.sections || []) {
    const q = (sec.questions || []).find((x) => x.stableId === stableId);
    if (q) {
      oldCode = q.code;
      break;
    }
  }
  if (!oldCode || oldCode === newCode) {
    return { changes, updated: definition, oldCode, newCode };
  }

  const renameScript = (script: string | null | undefined, desc: string, meta: Partial<RenameChange>): string | null | undefined => {
    if (!script || !script.trim()) return script;
    const res = renameIdentifierInScript(script, oldCode, newCode);
    if (res.count > 0) {
      changes.push({ scope: 'code', field: '', description: `${desc} (${res.count} reference${res.count > 1 ? 's' : ''})`, count: res.count, ...meta });
      return res.text;
    }
    return script;
  };
  const renameText = (text: string | undefined, desc: string, meta: Partial<RenameChange>): string | undefined => {
    if (!text) return text;
    const res = renamePipingInText(text, oldCode, newCode);
    if (res.count > 0) {
      changes.push({ scope: 'piping', field: '', description: `${desc} (${res.count} piping)`, count: res.count, ...meta });
      return res.text;
    }
    return text;
  };

  // Survey-level translations
  for (const key of ['titleTranslations', 'descriptionTranslations', 'thankYouTranslations'] as const) {
    const map = updated[key];
    if (map) {
      for (const [lang, text] of Object.entries(map)) {
        const next = renameText(text, `Survey ${key} (${lang})`, { field: key });
        if (next !== undefined) map[lang] = next;
      }
    }
  }

  for (const sec of updated.sections || []) {
    const secMeta = { sectionId: sec.id, sectionTitle: sec.title };
    sec.startScript = renameScript(sec.startScript, `Section "${sec.title}" Start script`, { ...secMeta, field: 'startScript' }) ?? null;
    sec.endScript = renameScript(sec.endScript, `Section "${sec.title}" End script`, { ...secMeta, field: 'endScript' }) ?? null;
    sec.validationScript = renameScript(sec.validationScript, `Section "${sec.title}" Validation script`, { ...secMeta, field: 'validationScript' }) ?? null;
    sec.visibilityScript = renameScript(sec.visibilityScript, `Section "${sec.title}" Show/Hide code`, { ...secMeta, field: 'visibilityScript' }) ?? null;
    if (sec.loop?.code) {
      sec.loop.code = renameScript(sec.loop.code, `Section "${sec.title}" Loop code`, { ...secMeta, field: 'loop.code' }) ?? sec.loop.code;
    }
    for (const rule of sec.validationRules || []) {
      const next = renameScript(rule.script, `Section "${sec.title}" validation rule "${rule.name || rule.id}"`, { ...secMeta, field: 'validationRules' });
      if (typeof next === 'string') rule.script = next;
    }
    sec.title = renameText(sec.title, `Section "${sec.title}" title`, { ...secMeta, field: 'title' }) ?? sec.title;
    sec.description = renameText(sec.description, `Section "${sec.title}" description`, { ...secMeta, field: 'description' }) ?? sec.description;

    for (const q of sec.questions || []) {
      const qMeta = { ...secMeta, questionStableId: q.stableId, questionCode: oldCode };
      if (q.stableId === stableId) {
        changes.push({
          scope: 'variable',
          ...qMeta,
          field: 'code',
          description: `Question variable: "${oldCode}" → "${newCode}"`,
          count: 1,
        });
        q.code = newCode;
      }
      q.controlScript = renameScript(q.controlScript, `${oldCode} Show/Hide / Control code`, { ...qMeta, field: 'controlScript' }) ?? null;
      if (q.validation) {
        q.validation.customScript = renameScript(q.validation.customScript, `${oldCode} validation code`, { ...qMeta, field: 'validation.customScript' }) ?? null;
        for (const rule of q.validation.rules || []) {
          const next = renameScript(rule.script, `${oldCode} validation rule "${rule.name || rule.id}"`, { ...qMeta, field: 'validation.rules' });
          if (typeof next === 'string') rule.script = next;
        }
      }
      q.label = renameText(q.label, `${oldCode} question text piping`, { ...qMeta, field: 'label' }) ?? q.label;
      if (q.helpText) q.helpText = renameText(q.helpText, `${oldCode} help text piping`, { ...qMeta, field: 'helpText' });
      if (q.placeholder) q.placeholder = renameText(q.placeholder, `${oldCode} placeholder piping`, { ...qMeta, field: 'placeholder' });
      if (q.translations) {
        for (const [lang, t] of Object.entries(q.translations)) {
          if (t.label) t.label = renameText(t.label, `${oldCode} question text piping (${lang})`, { ...qMeta, field: 'translations' });
          if (t.helpText) t.helpText = renameText(t.helpText, `${oldCode} help text piping (${lang})`, { ...qMeta, field: 'translations' });
          if (t.placeholder) t.placeholder = renameText(t.placeholder, `${oldCode} placeholder piping (${lang})`, { ...qMeta, field: 'translations' });
        }
      }
      const renameOptList = (list: QuestionOption[] | undefined, desc: string) => {
        for (const o of list || []) {
          const n = renameText(o.label, `${oldCode} ${desc} piping`, { ...qMeta, field: desc });
          if (n !== undefined) o.label = n;
          if (o.translations) {
            for (const [lang, t] of Object.entries(o.translations)) {
              const nt = renameText(t, `${oldCode} ${desc} piping (${lang})`, { ...qMeta, field: desc });
              if (nt !== undefined) o.translations![lang] = nt;
            }
          }
        }
      };
      renameOptList(q.options, 'option');
      renameOptList(q.gridRows, 'grid row');
      renameOptList(q.gridColumns, 'grid column');
    }
  }

  return { changes, updated, oldCode, newCode };
}
