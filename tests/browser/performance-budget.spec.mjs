import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { aggregateSamples, checkBudgets, loadBudget, measureLessonLoad } from './performance-budget.mjs';

test('fixture lesson stays within the mobile performance budget', async ({ browser, baseURL }) => {
  const config = loadBudget();
  const url = `${baseURL}${config.target}`;
  const samples = [];

  for (let i = 0; i < config.profile.samples; i++) {
    const sample = await measureLessonLoad(browser, url, config.profile);
    expect(sample.externalRequests, 'lesson page must not make external requests').toEqual([]);
    expect(sample.failedRequests, 'all lesson assets must load with 2xx status').toEqual([]);
    expect(sample.formulaCount, 'fixture lesson must contain formulas').toBeGreaterThan(0);
    expect(sample.renderedMathCount, 'every formula must render').toBe(sample.totalMathCount);
    expect(sample.mathErrors, 'no formula may fail to render').toBe(0);
    expect(sample.hasHorizontalOverflow, 'page must not overflow horizontally at 375 px').toBe(false);
    expect(sample.bytes.html, 'HTML transfer bytes must be measured').toBeGreaterThan(0);
    expect(sample.bytes.css, 'CSS transfer bytes must be measured').toBeGreaterThan(0);
    expect(sample.bytes.js, 'JS transfer bytes must be measured').toBeGreaterThan(0);
    expect(sample.bytes.fonts, 'KaTeX font transfer bytes must be measured').toBeGreaterThan(0);
    expect(sample.timing.textDisplayMs, 'FCP must be recorded').toBeGreaterThan(0);
    expect(sample.timing.formulasDisplayMs, 'formulas display time must follow FCP').toBeGreaterThanOrEqual(sample.timing.textDisplayMs);
    samples.push(sample);
  }

  const summary = aggregateSamples(samples);
  const report = {
    target: config.target,
    profile: config.profile,
    budgets: config.budgets,
    measured: summary,
    samples: samples.map(({ bytes, timing, cls, shiftCount, formulaCount }) => ({
      bytes,
      timing,
      cls,
      shiftCount,
      formulaCount,
    })),
    resources: samples[0].resources,
  };

  mkdirSync('test-results', { recursive: true });
  writeFileSync('test-results/mobile-performance-budget.json', `${JSON.stringify(report, null, 2)}\n`);
  await test.info().attach('mobile-performance-budget', {
    body: JSON.stringify(report, null, 2),
    contentType: 'application/json',
  });

  const violations = checkBudgets(summary, config.budgets);
  expect(violations, `Mobile performance budget exceeded:\n${violations.join('\n')}`).toEqual([]);
});

test('budget check names the metric and value when any budget is exceeded', () => {
  const { budgets } = loadBudget();

  // Values equal to the limits pass.
  const atLimit = {
    bytes: { ...budgets.bytes, other: 0 },
    timing: { ...budgets.timing, mathRenderMs: 10 },
    cls: budgets.cls,
  };
  expect(checkBudgets(atLimit, budgets)).toEqual([]);

  // Exceeding each metric produces a failure naming that metric and its measured value.
  const overLimit = {
    bytes: {
      total: budgets.bytes.total + 123,
      html: budgets.bytes.html + 45,
      css: budgets.bytes.css + 67,
      js: budgets.bytes.js + 89,
      fonts: budgets.bytes.fonts + 11,
      other: 0,
    },
    timing: {
      textDisplayMs: budgets.timing.textDisplayMs + 250,
      formulasDisplayMs: budgets.timing.formulasDisplayMs + 500,
      mathRenderMs: 12,
    },
    cls: Number((budgets.cls + 0.05).toFixed(4)),
  };
  const violations = checkBudgets(overLimit, budgets);
  expect(violations).toHaveLength(8);
  expect(violations).toEqual(expect.arrayContaining([
    expect.stringContaining(`bytes.total: measured ${overLimit.bytes.total} B`),
    expect.stringContaining(`bytes.html: measured ${overLimit.bytes.html} B`),
    expect.stringContaining(`bytes.css: measured ${overLimit.bytes.css} B`),
    expect.stringContaining(`bytes.js: measured ${overLimit.bytes.js} B`),
    expect.stringContaining(`bytes.fonts: measured ${overLimit.bytes.fonts} B`),
    expect.stringContaining(`timing.textDisplayMs: measured ${overLimit.timing.textDisplayMs} ms`),
    expect.stringContaining(`timing.formulasDisplayMs: measured ${overLimit.timing.formulasDisplayMs} ms`),
    expect.stringContaining(`cls: measured ${overLimit.cls.toFixed(4)}`),
  ]));

  // Aggregation uses max for deterministic bytes/CLS and median for timings.
  const aggregated = aggregateSamples([
    { bytes: { html: 10, css: 20, js: 30, fonts: 40, other: 5, total: 105 }, timing: { textDisplayMs: 700, formulasDisplayMs: 2500, mathRenderMs: 10 }, cls: 0.001 },
    { bytes: { html: 12, css: 20, js: 35, fonts: 40, other: 5, total: 112 }, timing: { textDisplayMs: 900, formulasDisplayMs: 2900, mathRenderMs: 15 }, cls: 0.02 },
    { bytes: { html: 10, css: 25, js: 30, fonts: 41, other: 5, total: 111 }, timing: { textDisplayMs: 720, formulasDisplayMs: 2520, mathRenderMs: 11 }, cls: 0.002 },
  ]);
  expect(aggregated).toEqual({
    bytes: { html: 12, css: 25, js: 35, fonts: 41, other: 5, total: 112 },
    timing: { textDisplayMs: 720, formulasDisplayMs: 2520, mathRenderMs: 11 },
    cls: 0.02,
  });
});
