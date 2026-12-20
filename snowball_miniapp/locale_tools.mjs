// Проверка будущих загружаемых пакетов без изменения работающего RU/EN клиента.
import { STRINGS, GAME_TIPS, PLANNED_LOCALES, LOCALE_EFFECT_IDS, LOCALE_ACHIEVEMENT_IDS, validateLocalePayload } from './app.js';

export const NEW_LANGUAGES = PLANNED_LOCALES;

// Шаблон не содержит непроверенный машинный перевод: его нельзя выпускать
// как готовый пакет, пока все строки и советы не заполнены и не проверены.
export function makeLocaleTemplate(code) {
  if (!NEW_LANGUAGES.includes(code)) throw new Error('Unsupported locale');
  return {
    language: code,
    direction: code === 'fa' ? 'rtl' : 'ltr',
    strings: Object.fromEntries(Object.keys(STRINGS.en).map(key => [key, ''])),
    tips: GAME_TIPS.en.map(() => ''),
    effects: Object.fromEntries(LOCALE_EFFECT_IDS.map(id => [id, ''])),
    achievements: Object.fromEntries(LOCALE_ACHIEVEMENT_IDS.map(
      id => [id, { title: '', desc: '' }])),
  };
}

export const validateLocalePack = validateLocalePayload;
