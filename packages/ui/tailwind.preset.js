import tailwindcssAnimate from 'tailwindcss-animate';
import typography from '@tailwindcss/typography';

/**
 * 三端共享的 Tailwind preset：主题（字体、颜色 token、圆角）与插件。
 * 各壳的 tailwind.config.js 只声明自己的 content。
 * @type {import('tailwindcss').Config}
 */
export default {
  darkMode: ['class'],
  content: [],
  theme: {
    extend: {
      fontFamily: {
        // 分平台字体策略。靠「字体栈顺序 + web font 惰性加载」实现，无需平台检测：
        // 浏览器逐字符取第一个含该字形的字体，而 @font-face 只有真被用到才下载。
        // - macOS/iOS：-apple-system / PingFang SC 本地命中即停，Noto Sans SC 零下载。
        // - Windows：系统无可用中文字体（微软雅黑观感差），落到自托管的 Noto Sans SC
        //   （可变字体，101 个 unicode-range 分片按需加载），西文用其自带拉丁字形。
        // - 其余平台 / 字体加载失败：Segoe UI → 雅黑 → Noto Sans CJK 兜底。
        sans: [
          '-apple-system',
          'BlinkMacSystemFont',
          '"PingFang SC"',
          '"Noto Sans SC Variable"',
          '"Segoe UI Variable Text"',
          '"Segoe UI"',
          'system-ui',
          '"Microsoft YaHei UI"',
          '"Microsoft YaHei"',
          '"Noto Sans CJK SC"',
          'sans-serif',
        ],
      },
      // 字阶（spec「字体」）：title-1 视图大标题、title-2 卡片 / Dialog 标题、
      // section 分组头、body 正文、meta 元信息。
      fontSize: {
        'title-1': ['28px', { lineHeight: '34px', letterSpacing: '-0.01em', fontWeight: '700' }],
        'title-2': ['20px', { lineHeight: '26px', letterSpacing: '-0.005em', fontWeight: '700' }],
        section: ['13px', { lineHeight: '18px', fontWeight: '700' }],
        body: ['14px', { lineHeight: '20px' }],
        meta: ['12px', { lineHeight: '16px' }],
      },
      colors: {
        border: 'hsl(var(--border))',
        input: 'hsl(var(--input))',
        ring: 'hsl(var(--ring))',
        background: 'hsl(var(--background))',
        foreground: 'hsl(var(--foreground))',
        primary: {
          DEFAULT: 'hsl(var(--primary))',
          foreground: 'hsl(var(--primary-foreground))',
          text: 'hsl(var(--primary-text))',
        },
        secondary: {
          DEFAULT: 'hsl(var(--secondary))',
          foreground: 'hsl(var(--secondary-foreground))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive))',
          foreground: 'hsl(var(--destructive-foreground))',
          text: 'hsl(var(--destructive-text))',
        },
        muted: {
          DEFAULT: 'hsl(var(--muted))',
          foreground: 'hsl(var(--muted-foreground))',
        },
        accent: {
          DEFAULT: 'hsl(var(--accent))',
          foreground: 'hsl(var(--accent-foreground))',
        },
        popover: {
          DEFAULT: 'hsl(var(--popover))',
          foreground: 'hsl(var(--popover-foreground))',
        },
        card: {
          DEFAULT: 'hsl(var(--card))',
          foreground: 'hsl(var(--card-foreground))',
        },
        sidebar: {
          DEFAULT: 'hsl(var(--sidebar))',
          accent: 'hsl(var(--sidebar-accent))',
        },
        selection: 'hsl(var(--selection))',
        today: 'hsl(var(--today))',
        deadline: 'hsl(var(--deadline))',
        success: 'hsl(var(--success))',
        warning: 'hsl(var(--warning))',
        nav: {
          inbox: 'hsl(var(--nav-inbox))',
          today: 'hsl(var(--nav-today))',
          upcoming: 'hsl(var(--nav-upcoming))',
          calendar: 'hsl(var(--nav-calendar))',
          anytime: 'hsl(var(--nav-anytime))',
          someday: 'hsl(var(--nav-someday))',
          logbook: 'hsl(var(--nav-logbook))',
        },
      },
      // 文字色自动走 --primary-text / --destructive-text：暗色模式下深底文字提亮，
      // 实心按钮与菜单高亮（bg-primary / bg-destructive）保持深底配白字，两边同过 WCAG AA。
      textColor: {
        primary: {
          DEFAULT: 'hsl(var(--primary-text))',
          foreground: 'hsl(var(--primary-foreground))',
          text: 'hsl(var(--primary-text))',
        },
        destructive: {
          DEFAULT: 'hsl(var(--destructive-text))',
          foreground: 'hsl(var(--destructive-foreground))',
          text: 'hsl(var(--destructive-text))',
        },
      },
      borderRadius: {
        xl: 'calc(var(--radius) + 4px)',
        lg: 'var(--radius)',
        md: 'calc(var(--radius) - 2px)',
        sm: 'calc(var(--radius) - 4px)',
      },
      // 动效时长 token（tokens.css 的 --dur-*）。用命名键而非 duration-[var(...)]：
      // tailwindcss-animate 也注册了 duration-*，任意值会因歧义不生成 CSS。
      transitionDuration: {
        // 未显式指定时长的 transition-*（hover 变色等）统一为 fast。
        DEFAULT: 'var(--dur-fast)',
        fast: 'var(--dur-fast)',
        base: 'var(--dur-base)',
        slow: 'var(--dur-slow)',
        expand: 'var(--dur-expand)',
      },
      transitionTimingFunction: {
        spring: 'var(--ease-spring)',
        expand: 'var(--ease-expand)',
      },
    },
  },
  plugins: [tailwindcssAnimate, typography],
};
