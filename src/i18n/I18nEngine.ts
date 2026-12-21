import { en } from './locales/en.ts';
import { de } from './locales/de.ts';

export type LocaleCode = 'en' | 'de';

export interface I18nConfig {
  defaultLocale?: LocaleCode;
  fallbackLocale?: LocaleCode;
}

export class I18nEngine {
  private static instance: I18nEngine;
  private currentLocale: LocaleCode;
  private fallbackLocale: LocaleCode;
  private dictionaries: Record<LocaleCode, any> = {
    en,
    de
  };

  constructor(config: I18nConfig = {}) {
    const envLocale = this.detectSystemLocale();
    this.currentLocale = config.defaultLocale || envLocale || 'en';
    this.fallbackLocale = config.fallbackLocale || 'en';
  }

  public static getInstance(): I18nEngine {
    if (!I18nEngine.instance) {
      I18nEngine.instance = new I18nEngine();
    }
    return I18nEngine.instance;
  }

  public setLocale(locale: LocaleCode): void {
    if (this.dictionaries[locale]) {
      this.currentLocale = locale;
    } else {
      console.warn(`[MCCA i18n] Unsupported locale "${locale}", retaining "${this.currentLocale}".`);
    }
  }

  public getLocale(): LocaleCode {
    return this.currentLocale;
  }

  public getSupportedLocales(): LocaleCode[] {
    return Object.keys(this.dictionaries) as LocaleCode[];
  }

  public getLocaleDisplayName(locale?: LocaleCode): string {
    const target = locale || this.currentLocale;
    switch (target) {
      case 'de':
        return 'Deutsch';
      case 'en':
      default:
        return 'English';
    }
  }

  public t(keyPath: string, params?: Record<string, string | number>): string {
    let template = this.resolveKey(this.dictionaries[this.currentLocale], keyPath);

    // Fallback if key missing in current locale
    if (!template && this.currentLocale !== this.fallbackLocale) {
      template = this.resolveKey(this.dictionaries[this.fallbackLocale], keyPath);
    }

    if (!template) {
      return keyPath;
    }

    if (!params) {
      return template;
    }

    return Object.entries(params).reduce((str, [paramKey, paramVal]) => {
      const regex = new RegExp(`{{\\s*${paramKey}\\s*}}`, 'g');
      return str.replace(regex, String(paramVal));
    }, template);
  }

  private resolveKey(dict: any, keyPath: string): string | null {
    const parts = keyPath.split('.');
    let current = dict;
    for (const part of parts) {
      if (current && typeof current === 'object' && part in current) {
        current = current[part];
      } else {
        return null;
      }
    }
    return typeof current === 'string' ? current : null;
  }

  private detectSystemLocale(): LocaleCode {
    const env = (process.env.MCCA_LOCALE || process.env.LC_ALL || process.env.LANG || '').toLowerCase();
    if (env.startsWith('de')) {
      return 'de';
    }
    return 'en';
  }
}

// Convenience global translation function
export const i18n = I18nEngine.getInstance();
export const t = (key: string, params?: Record<string, string | number>) => i18n.t(key, params);
