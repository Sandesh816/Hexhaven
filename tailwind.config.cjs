/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        felt: {
          950: '#07191d',
          900: '#0b2229',
          850: '#102f36',
          800: '#153b42'
        },
        brass: {
          500: '#b58a3a',
          400: '#d4af5a',
          300: '#e6c87a'
        },
        bone: {
          50: '#fffaf0',
          100: '#f7f2e7',
          200: '#e6dcc8'
        }
      },
      fontFamily: {
        display: ['Fraunces', 'Georgia', 'serif'],
        sans: ['Inter', 'ui-sans-serif', 'system-ui', 'sans-serif']
      },
      boxShadow: {
        token: '0 3px 8px rgba(0,0,0,0.35)'
      }
    }
  },
  plugins: [],
};
