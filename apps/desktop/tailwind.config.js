/** @type {import('tailwindcss').Config} */
const color = (name) => `rgb(var(--${name}) / <alpha-value>)`

module.exports = {
  darkMode: ['class'],
  content: ['./src/**/*.{ts,tsx}', './index.html'],
  theme: {
    // The whole scale. See src/renderer/DESIGN.md.
    fontSize: {
      xs: ['12.5px', '17px'],
      sm: ['14px', '20px'],
      base: ['15px', '23px'],
      lg: ['17px', '23px'],
      xl: ['20px', '27px'],
      '2xl': ['26px', '32px'],
      '3xl': ['32px', '38px'],
    },
    extend: {
      fontFamily: {
        display: ['var(--font-display)'],
        sans: ['var(--font-body)'],
        mono: ['var(--font-mono)'],
      },
      colors: {
        page: color('page'),
        side: color('side'),
        card: color('card'),
        well: color('well'),
        line: color('line'),
        edge: color('edge'),
        ink: color('ink'),
        body: color('body'),
        soft: color('soft'),
        coral: { DEFAULT: color('coral'), hover: color('coral-hover'), ink: color('coral-ink') },
        sea: { DEFAULT: color('sea'), tint: color('sea-tint') },
        ok: { DEFAULT: color('ok'), tint: color('ok-tint') },
        warn: { DEFAULT: color('warn'), tint: color('warn-tint') },
        bad: { DEFAULT: color('bad'), tint: color('bad-tint'), solid: color('bad-solid') },
      },
      borderRadius: {
        ctl: '10px',
        card: '14px',
        panel: '18px',
        // Speech bubbles: what the app or the assistant says, and what the person says.
        say: '5px 16px 16px 16px',
        out: '16px 16px 5px 16px',
      },
      boxShadow: {
        float: 'var(--shadow-float)',
      },
      maxWidth: {
        page: '900px',
      },
      transitionTimingFunction: {
        sea: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
      },
      keyframes: {
        rise: { from: { opacity: '0', transform: 'translateY(8px)' } },
        fade: { from: { opacity: '0' } },
      },
      animation: {
        rise: 'rise 180ms cubic-bezier(0.2, 0.8, 0.2, 1)',
        fade: 'fade 140ms ease-out',
      },
    },
  },
  plugins: [],
}
