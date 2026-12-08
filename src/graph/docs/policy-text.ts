type Raw = Readonly<Record<string, unknown>>;

/**
 * Правило политики одной строкой списка свойств (D-121): правило —
 * `` `name` — подпись ``, `anyOf` — своя подпись и операнды через «или»,
 * `allOf` — операнды через «и», составное внутри составного — в скобках.
 * Отказ — тот текст, что получит пользователь: у `anyOf` — свой, у `allOf` —
 * отказы его операндов; отказы листьев `anyOf` пользователю не уходят и не
 * пишутся. Форма узнаётся по значению (сериализованное правило домена), а не
 * по ключу свойства: поставщик не важен. Каждый `op` — свой класс: сам
 * узнаёт свою форму и пишет свой текст.
 * @see src/graph/docs/policy-text.test.ts
 */
export abstract class PolicyText {
  private static readonly DMG = 'rule';

  abstract expression(): string;

  /** Отказы в кавычках, по порядку проверки. */
  abstract denials(): string[];

  /** Как операнд составного; составное — в скобках, иначе «или» и «и» не различить. */
  operand(): string {
    return this.expression();
  }

  /** Значение после `` - `key`: ``; переводы строк — `<br>`, чтобы не ломать список. */
  line(): string {
    return this.text().replace(/\r?\n/g, '<br>');
  }

  /** Правило по форме значения; не правило или форма не целиком — `undefined`. */
  // Список форм — в теле, а не в статическом поле: их классы объявлены ниже.
  static from(value: unknown): PolicyText | undefined {
    if (!PolicyText.isRaw(value) || value.dmg !== PolicyText.DMG) {
      return undefined;
    }
    for (const form of [AllowAllPolicy, LeafPolicy, AnyOfPolicy, AllOfPolicy]) {
      const found = form.read(value);
      if (found !== undefined) return found;
    }
    return undefined;
  }

  protected text(): string {
    return `${this.expression()}; отказ: ${this.denials().join('; ')}`;
  }

  protected static texts(
    raw: Raw,
  ): readonly [string, string, string] | undefined {
    const { name, label, denyMessage } = raw;
    return typeof name === 'string' &&
      typeof label === 'string' &&
      typeof denyMessage === 'string'
      ? [name, label, denyMessage]
      : undefined;
  }

  /** Операнды составного: непустые и все распознаны — пустое составное правилом не считается. */
  protected static rules(raw: Raw): PolicyText[] | undefined {
    if (!Array.isArray(raw.rules) || raw.rules.length === 0) return undefined;
    const rules: PolicyText[] = [];
    for (const item of raw.rules) {
      const rule = PolicyText.from(item);
      if (rule === undefined) return undefined;
      rules.push(rule);
    }
    return rules;
  }

  private static isRaw(value: unknown): value is Raw {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}

class AllowAllPolicy extends PolicyText {
  private static readonly OP = 'allowAll';

  static read(raw: Raw): PolicyText | undefined {
    return raw.op === AllowAllPolicy.OP ? new AllowAllPolicy() : undefined;
  }

  expression(): string {
    return 'без ограничений';
  }

  denials(): string[] {
    return [];
  }

  protected override text(): string {
    return this.expression();
  }
}

class LeafPolicy extends PolicyText {
  private static readonly OP = 'rule';

  private constructor(
    private readonly name: string,
    private readonly label: string,
    private readonly denyMessage: string,
  ) {
    super();
  }

  static read(raw: Raw): PolicyText | undefined {
    const texts = PolicyText.texts(raw);
    if (raw.op !== LeafPolicy.OP || texts === undefined) return undefined;
    return new LeafPolicy(...texts);
  }

  expression(): string {
    return `\`${this.name}\` — ${this.label}`;
  }

  denials(): string[] {
    return [`«${this.denyMessage}»`];
  }
}

class AnyOfPolicy extends PolicyText {
  private static readonly OP = 'anyOf';

  private constructor(
    private readonly name: string,
    private readonly label: string,
    private readonly denyMessage: string,
    private readonly rules: readonly PolicyText[],
  ) {
    super();
  }

  static read(raw: Raw): PolicyText | undefined {
    if (raw.op !== AnyOfPolicy.OP) return undefined;
    const texts = PolicyText.texts(raw);
    const rules = PolicyText.rules(raw);
    if (texts === undefined || rules === undefined) return undefined;
    return new AnyOfPolicy(...texts, rules);
  }

  expression(): string {
    const operands = this.rules.map((rule) => rule.operand()).join(' или ');
    return `\`${this.name}\` — ${this.label}: ${operands}`;
  }

  /** Отказы операндов пользователю не уходят: отказывает сам `anyOf`. */
  denials(): string[] {
    return [`«${this.denyMessage}»`];
  }

  override operand(): string {
    return `(${this.expression()})`;
  }
}

class AllOfPolicy extends PolicyText {
  private static readonly OP = 'allOf';

  private constructor(private readonly rules: readonly PolicyText[]) {
    super();
  }

  static read(raw: Raw): PolicyText | undefined {
    if (raw.op !== AllOfPolicy.OP) return undefined;
    const rules = PolicyText.rules(raw);
    return rules === undefined ? undefined : new AllOfPolicy(rules);
  }

  expression(): string {
    return this.rules.map((rule) => rule.operand()).join(' и ');
  }

  /** `allOf` отказывает первым непройденным правилом — возможен любой из отказов. */
  denials(): string[] {
    return this.rules.flatMap((rule) => rule.denials());
  }

  override operand(): string {
    return `(${this.expression()})`;
  }
}
