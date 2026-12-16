import i18n from 'i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import { initReactI18next } from 'react-i18next';

import commonZh from './locales/zh/common.json';
import navZh from './locales/zh/nav.json';
import calendarZh from './locales/zh/calendar.json';
import taskZh from './locales/zh/task.json';
import projectZh from './locales/zh/project.json';
import headingZh from './locales/zh/heading.json';
import areaZh from './locales/zh/area.json';
import tagZh from './locales/zh/tag.json';
import authZh from './locales/zh/auth.json';
import searchZh from './locales/zh/search.json';
import themeZh from './locales/zh/theme.json';
import settingsZh from './locales/zh/settings.json';
import agentZh from './locales/zh/agent.json';
import statusbarZh from './locales/zh/statusbar.json';
import trayZh from './locales/zh/tray.json';
import reviewZh from './locales/zh/review.json';
import widgetZh from './locales/zh/widget.json';
import smartListZh from './locales/zh/smartList.json';

import commonEn from './locales/en/common.json';
import navEn from './locales/en/nav.json';
import calendarEn from './locales/en/calendar.json';
import taskEn from './locales/en/task.json';
import projectEn from './locales/en/project.json';
import headingEn from './locales/en/heading.json';
import areaEn from './locales/en/area.json';
import tagEn from './locales/en/tag.json';
import authEn from './locales/en/auth.json';
import searchEn from './locales/en/search.json';
import themeEn from './locales/en/theme.json';
import settingsEn from './locales/en/settings.json';
import agentEn from './locales/en/agent.json';
import statusbarEn from './locales/en/statusbar.json';
import trayEn from './locales/en/tray.json';
import reviewEn from './locales/en/review.json';
import widgetEn from './locales/en/widget.json';
import smartListEn from './locales/en/smartList.json';

export const defaultNS = 'common';
export const namespaces = [
  'common',
  'nav',
  'calendar',
  'task',
  'project',
  'heading',
  'area',
  'tag',
  'auth',
  'search',
  'theme',
  'settings',
  'agent',
  'statusbar',
  'tray',
  'review',
  'widget',
  'smartList',
] as const;

void i18n
  .use(initReactI18next)
  .use(LanguageDetector)
  .init({
    resources: {
      zh: {
        common: commonZh,
        nav: navZh,
        calendar: calendarZh,
        task: taskZh,
        project: projectZh,
        heading: headingZh,
        area: areaZh,
        tag: tagZh,
        auth: authZh,
        search: searchZh,
        theme: themeZh,
        settings: settingsZh,
        agent: agentZh,
        statusbar: statusbarZh,
        tray: trayZh,
        review: reviewZh,
        widget: widgetZh,
        smartList: smartListZh,
      },
      en: {
        common: commonEn,
        nav: navEn,
        calendar: calendarEn,
        task: taskEn,
        project: projectEn,
        heading: headingEn,
        area: areaEn,
        tag: tagEn,
        auth: authEn,
        search: searchEn,
        theme: themeEn,
        settings: settingsEn,
        agent: agentEn,
        statusbar: statusbarEn,
        tray: trayEn,
        review: reviewEn,
        widget: widgetEn,
        smartList: smartListEn,
      },
    },
    supportedLngs: ['zh', 'en'],
    fallbackLng: 'en',
    ns: namespaces,
    defaultNS,
    detection: {
      order: ['localStorage', 'navigator'],
      lookupLocalStorage: 'taskora-lang',
      caches: ['localStorage'],
    },
    interpolation: {
      escapeValue: false,
    },
  });

export { i18n };
