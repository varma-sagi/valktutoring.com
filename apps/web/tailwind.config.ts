import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        // Material Design 3 Single-Color Academic Slate Blue System
        m3: {
          'brand-blue': '#355478',
          'brand-red': '#B33A3A',
          'brand-yellow': '#8F6524',
          'brand-green': '#2E6F5E',

          primary: '#355478',
          'primary-hover': '#284260',
          'on-primary': '#FFFFFF',
          'primary-container': '#D6E3F0',
          'primary-container-soft': '#EEF3F8',
          'on-primary-container': '#162B42',

          secondary: '#2E6F5E',
          'secondary-hover': '#235749',
          'on-secondary': '#FFFFFF',
          'secondary-container': '#CFE5DF',
          'secondary-container-soft': '#EAF3F0',
          'on-secondary-container': '#153E34',

          tertiary: '#8F6524',
          'tertiary-container': '#F2E2BE',
          'tertiary-container-soft': '#FBF5E8',
          'on-tertiary-container': '#543A0E',

          error: '#B33A3A',
          'error-hover': '#8F2A2A',
          'on-error': '#FFFFFF',
          'error-container': '#F4D0D0',
          'error-container-soft': '#FBECEC',
          'on-error-container': '#6E1B1B',

          surface: '#F7F9FB',
          'surface-lowest': '#FFFFFF',
          'surface-low': '#F7F9FB',
          'surface-container': '#EFF3F7',
          'surface-high': '#E5EBF1',
          'surface-highest': '#D8E0E8',
          'on-surface': '#1A232E',
          'on-surface-variant': '#4C5968',
          outline: '#7A8796',
          'outline-variant': '#D9E1EA',
        },
        brand: {
          50: '#EEF3F8',
          100: '#D6E3F0',
          400: '#5E7FA4',
          500: '#4E6C8F',
          600: '#355478',
          700: '#284260',
          900: '#162B42',
        },
      },
      boxShadow: {
        'm3-1': '0 1px 2px rgba(60,64,67,0.12), 0 1px 3px 1px rgba(60,64,67,0.08)',
        'm3-2': '0 2px 6px 2px rgba(60,64,67,0.10), 0 1px 2px rgba(60,64,67,0.14)',
        'm3-3': '0 4px 12px 3px rgba(60,64,67,0.12), 0 1px 3px rgba(60,64,67,0.15)',
      },
      borderRadius: {
        'm3-md': '12px',
        'm3-lg': '16px',
        'm3-xl': '24px',
        'm3-2xl': '28px',
      },
      transitionTimingFunction: {
        m3: 'cubic-bezier(0.2, 0, 0, 1)',
      },
    },
  },
  plugins: [],
};

export default config;
