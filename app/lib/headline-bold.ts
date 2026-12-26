import { Barlow_Condensed } from "next/font/google";

/**
 * The headline face's lighter weight, asked for ahead of the page.
 *
 * Every page can show this weight: app/layout.tsx lets a page fetch it when it is needed. That comes some seconds
 * after the page on a weak signal, and until then plain, wider letters stand in. A badge of a fixed size can take
 * that, but running text wraps differently and moves what is below it. So a page or layout that sets running text in
 * this weight imports this file, and its pages ask for the weight first. Other pages don't wait for it.
 */
export const headlineBold = Barlow_Condensed({
  subsets: ["latin"],
  variable: "--font-display",
  weight: "700",
  display: "swap",
});
