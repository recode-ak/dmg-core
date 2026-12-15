import { describe, expect, test } from 'bun:test';
import { DocReport } from './doc-report';

describe('DocReport', () => {
  test('нарушение несёт путь документа от корня в file — по нему launch --check относит его к части; строка отчёта не меняется', () => {
    const report = new DocReport();
    report.add('DOC-04', 'docs/product/about/product.md', 7, 'ссылка в никуда');
    report.add('DOC-14', 'docs/index.md', undefined, 'нет шапки');
    expect(
      report.violations().map((v) => ({ file: v.file, line: v.format() })),
    ).toEqual([
      { file: 'docs/index.md', line: 'DOC-14: docs/index.md — нет шапки' },
      {
        file: 'docs/product/about/product.md',
        line: 'DOC-04: docs/product/about/product.md:7 — ссылка в никуда',
      },
    ]);
  });
});
