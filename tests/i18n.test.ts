import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createTranslator, LanguageProvider, LanguageSelector, resolveLocale } from '../src/client/i18n';

test('locale defaults to Russian and the selector stays hidden with one language', () => {
  for (const value of [null, '', 'ru', 'unsupported', 'toString', '__proto__']) {
    assert.equal(resolveLocale(value), 'ru');
  }
  const tree = createElement(LanguageProvider, null, createElement(LanguageSelector));
  assert.equal(renderToStaticMarkup(tree), '');
});

test('partial dictionaries fall back to Russian and interpolate named values once', () => {
  const t = createTranslator({'vote.progress': '{total} / {count} / {total}'});
  assert.equal(t('vote.progress', {count:0, total:8}), '8 / 0 / 8');
  assert.equal(t('category.space'), 'Космос');
  assert.equal(t('round.label', {round:2, total:3}), 'Раунд 2 из 3');
  assert.equal(t('player.self', {name:'{name} $&'}), '{name} $& (вы)');
});

// These checks run in tsc, never in the test runtime.
function checkMessageTypes(t: ReturnType<typeof createTranslator>) {
  // @ts-expect-error Unknown key.
  t('category.unknown');
  // @ts-expect-error Missing parameter.
  t('vote.progress', {count:3});
  // @ts-expect-error No parameters expected.
  t('category.math', {count:4});
}
