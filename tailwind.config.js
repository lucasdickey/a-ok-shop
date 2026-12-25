/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx}",
    "./pages/**/*.{js,ts,jsx,tsx}",
    "./components/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      // Club Receipt design (public/design-concepts/27-club-receipt.html).
      fontFamily: {
        display: ['var(--font-display)', 'Impact', 'Arial Narrow', 'sans-serif'],
        // Older pages still use font-bebas-neue; point it at the same display face.
        'bebas-neue': ['var(--font-display)', 'Impact', 'Arial Narrow', 'sans-serif'],
        body: ['var(--font-space-grotesk)', 'Arial', 'sans-serif'],
      },
      colors: {
        primary: {
          DEFAULT: '#C52224', // receipt red
          light: '#E0474A',
          dark: '#9A1A1C',
        },
        secondary: {
          DEFAULT: '#F7F3DF', // paper
          light: '#FFFBED',
          dark: '#E6DFC2',
        },
        dark: {
          DEFAULT: '#22221E', // ink
          light: '#4A4A42',
          dark: '#11110F',
        },
        light: {
          DEFAULT: '#F7F3DF', // paper
          dark: '#EDE7CC',
        },
        club: {
          yellow: '#F4EB4A',
          blue: '#3155D9',
          'blue-dark': '#193897',
          gold: '#F8BD2B',
          sky: '#C8D6EC',
          paper: '#F7F3DF',
          slip: '#FFFBED',
          ink: '#22221E',
          red: '#C52224',
        },
      },
      boxShadow: {
        'hard-sm': '3px 3px 0 #22221E',
        hard: '6px 6px 0 #22221E',
        'hard-lg': '10px 10px 0 #22221E',
        'hard-red': '5px 5px 0 #C52224',
      },
    },
  },
  plugins: [
    // sideways: a phone held on its side, where height is what runs short. Tailwind writes sm: rules after these,
    // so a class that also has an sm: version needs a "!" here.
    ({ addVariant }) => addVariant("sideways", "@media (pointer: coarse) and (orientation: landscape) and (max-height: 500px)"),
    // shallow: any screen that low, however it is held: a phone on its side, one whose owner enlarges the page, a small
    // or zoomed-in computer window. The cart uses it. Same "!" rule. An enlarged page counts up to 540px high, where
    // the full cart still opened with the shirt hidden, and up to 640px where it is narrow and the cart's lines stack.
    // It is one narrower than 320px on a device that isn't: zoom leaves min-device-width alone, so a very narrow phone
    // at its usual text size keeps the full cart.
    // snug: narrower than any phone at its usual text size, so an enlarged page. narrow: one enlarged to about 150% or
    // more, where things that stand side by side have to go under each other.
    // All three also take the mark app/lib/letter-room.ts sets when only the letters are enlarged.
    ({ addVariant }) => addVariant("shallow", [
      "@media (max-height: 480px), (max-width: 319px) and (max-height: 540px) and (min-device-width: 320px), (max-width: 269px) and (max-height: 640px) and (min-device-width: 320px)",
      ":root[data-room~='short'] &",
    ]),
    ({ addVariant }) => addVariant("snug", ["@media (max-width: 319px)", ":root[data-room~='snug'] &"]),
    ({ addVariant }) => addVariant("narrow", ["@media (max-width: 269px)", ":root[data-room~='narrow'] &"]),
  ],
};
