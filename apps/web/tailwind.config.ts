import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./src/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        // Material Design 3 Google-inspired Color System
        m3: {
          'brand-blue': '#4285F4',
          'brand-red': '#EA4335',
          'brand-yellow': '#FBBC05',
          'brand-green': '#34A853',

          primary: '#1A73E8',
          'primary-hover': '#1557B0',
          'on-primary': '#FFFFFF',
          'primary-container': '#D2E3FC',
          'primary-container-soft': '#E8F0FE',
          'on-primary-container': '#041E49',

          secondary: '#1E8E3E',
          'secondary-hover': '#137333',
          'on-secondary': '#FFFFFF',
          'secondary-container': '#CEEAD6',
          'secondary-container-soft': '#E6F4EA',
          'on-secondary-container': '#0D652D',

          tertiary: '#B06000',
          'tertiary-container': '#FEEFC3',
          'tertiary-container-soft': '#FEF7E0',
          'on-tertiary-container': '#693900',

          error: '#D93025',
          'error-hover': '#A50E0E',
          'on-error': '#FFFFFF',
          'error-container': '#FAD2CF',
          'error-container-soft': '#FCE8E6',
          'on-error-container': '#8C1D18',

          surface: '#F8F9FA',
          'surface-lowest': '#FFFFFF',
          'surface-low': '#F8F9FA',
          'surface-container': '#F1F3F4',
          'surface-high': '#E8EAED',
          'surface-highest': '#DADCE0',
          'on-surface': '#1F1F1F',
          'on-surface-variant': '#444746',
          outline: '#747775',
          'outline-variant': '#DADCE0',
        },
        brand: {
          50: '#E8F0FE',
          100: '#D2E3FC',
          400: '#669DF6',
          500: '#4285F4',
          600: '#1A73E8',
          700: '#1557B0',
          900: '#041E49',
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
