import type { Config } from 'tailwindcss';

const config: Config = {
  content: ['./app/**/*.{js,ts,jsx,tsx,mdx}', './components/**/*.{js,ts,jsx,tsx,mdx}'],
  theme: {
    extend: {
      colors: {
        ink: '#102033',
        canvas: '#f7f6f1',
        lime: '#b7f36b',
        coral: '#f16f64',
        amber: '#f4b642',
        jade: '#3bb98a',
        mist: '#e9e8e1',
      },
      boxShadow: {
        card: '0 12px 30px rgba(16, 32, 51, 0.06)',
        soft: '0 2px 12px rgba(16, 32, 51, 0.05)',
      },
    },
  },
  plugins: [],
};

export default config;
