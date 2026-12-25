import React, { createContext, useContext, useEffect, useState } from 'react';
import { ru } from './ru';

type Key = keyof typeof ru;
type Fields<S extends string> = S extends `${string}{${infer Name}}${infer Rest}`
  ? Name | Fields<Rest> : never;
type Args<K extends Key> = [Fields<typeof ru[K]>] extends [never]
  ? [] : [params: Record<Fields<typeof ru[K]>, string | number>];

export type Dictionary = Partial<Record<Key, string>>;

export function createTranslator(messages: Dictionary) {
  return function t<K extends Key>(key: K, ...args: Args<K>): string {
    const params: Record<string, string | number> = args[0] ?? {};
    return (messages[key] ?? ru[key]).replace(/\{(\w+)\}/g, (_, field) => String(params[field]));
  };
}

const languages = { ru: { label: 'Русский', t: createTranslator(ru) } };
type Locale = keyof typeof languages;
const storageKey = 'quiz.locale';

export function resolveLocale(value: string | null): Locale {
  return value && Object.hasOwn(languages, value) ? value as Locale : 'ru';
}

function initialLocale(): Locale {
  try { return resolveLocale(localStorage.getItem(storageKey)); }
  catch { return 'ru'; }
}

const Language = createContext<{locale: Locale; change: (locale: Locale) => void}>({
  locale: 'ru', change: () => {},
});

export function LanguageProvider({children}: React.PropsWithChildren) {
  const [locale, change] = useState(initialLocale);
  useEffect(() => {
    document.documentElement.lang = locale;
    try { localStorage.setItem(storageKey, locale); }
    catch { /* The in-memory choice still works with storage disabled. */ }
  }, [locale]);
  return <Language.Provider value={{locale, change}}>{children}</Language.Provider>;
}

export function useT() {
  return languages[useContext(Language).locale].t;
}

export function LanguageSelector() {
  const {locale, change} = useContext(Language);
  const t = useT();
  if (Object.keys(languages).length < 2) return null;
  return <label>{t('language')}
    <select value={locale} onChange={event => change(resolveLocale(event.target.value))}>
      {Object.entries(languages).map(([id, language]) =>
        <option key={id} value={id} lang={id}>{language.label}</option>)}
    </select>
  </label>;
}
