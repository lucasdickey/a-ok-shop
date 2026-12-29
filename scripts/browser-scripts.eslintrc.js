/**
 * Reads every script the build made for the browser (`npm run check:browser-scripts`, run after `npm run build`), and
 * fails if the oldest browsers in package.json's browserslist couldn't read one. They would show the page, but its
 * buttons wouldn't work.
 */
module.exports = {
  root: true,
  // Chrome 64 and Safari 12 read JavaScript as it was in 2018. Anything newer is a parsing error.
  parserOptions: { ecmaVersion: 2018 },
  rules: {
    'no-restricted-syntax': [
      'error',
      {
        // The one part of 2018 that Safari learned only in 16.4: (?<=…) and (?<!…) in a pattern.
        selector: 'Literal[regex.pattern=/\\(\\?<[=!]/]',
        message: "Safari before 16.4 can't read a pattern that looks behind.",
      },
    ],
  },
};
