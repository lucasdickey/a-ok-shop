import Image from "next/image";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import NewsletterSignup from "@/app/components/NewsletterSignup";
import ProductLink from "@/app/components/product/ProductLink";
import { shareMetadata } from "@/app/lib/share";
import {
  PREVIEW_WIDTH,
  WALLPAPER_SIZES,
  WALLPAPERS_DESCRIPTION,
  WALLPAPERS_PATH,
  WALLPAPERS_SHARE_IMAGE,
  WALLPAPERS_SOURCE_TAG,
  WALLPAPERS_TITLE,
  wallpaperFile,
  wallpaperPreview,
  wallpapersOnSale,
  type WallpaperSize,
} from "@/app/lib/wallpapers";
import WallpapersTracker from "./WallpapersTracker";

/*
 * Free phone and desktop wallpapers made from the shop's print files, each with a link to the tee or
 * hoodie it is printed on. Designs, files and words: app/lib/wallpapers.ts; the files: npm run wallpapers.
 * Each wallpaper opens as its own file, which a phone saves with a long press and a computer with a
 * right-click; the page says so once rather than offering a download that an iPhone puts in Files.
 */

export const metadata = shareMetadata({
  path: WALLPAPERS_PATH,
  title: WALLPAPERS_TITLE,
  description: WALLPAPERS_DESCRIPTION,
  image: WALLPAPERS_SHARE_IMAGE,
});

const SIZES = Object.keys(WALLPAPER_SIZES) as WallpaperSize[];
const PREVIEW_HEIGHT = Math.round((PREVIEW_WIDTH * WALLPAPER_SIZES.phone.height) / WALLPAPER_SIZES.phone.width);

/*
 * A laptop's browser window is shorter than its screen: about 790, 720 or 660 px tall on 900, 800 and 768 px
 * screens. In a wide window under 900 px tall the heading block is lower (lower still under 660 px), and where the
 * usual row would end below the window, a row holds five (1152-1279 px wide, up to 949 px tall) or seven smaller
 * cards, so a whole card with its Phone, Desktop and product links shows before any scrolling. The ranges don't
 * overlap, as Tailwind doesn't order these rules by width. Phones, tablets in portrait and taller windows
 * (1440 x 900 included) keep the layout above.
 */
const SHORT_PAGE =
  "[@media(min-width:1024px)_and_(min-height:660px)_and_(max-height:899px)]:pt-6 [@media(min-width:1024px)_and_(max-height:659px)]:pt-2";
const SHORT_HEADER =
  "[@media(min-width:1024px)_and_(min-height:660px)_and_(max-height:899px)]:mb-6 [@media(min-width:1024px)_and_(max-height:659px)]:mb-4 [@media(min-width:1024px)_and_(max-height:899px)]:grid-cols-[auto_minmax(0,44rem)] [@media(min-width:1024px)_and_(max-height:899px)]:gap-x-10";
const SHORT_HEADING =
  "[@media(min-width:1024px)_and_(max-height:899px)]:mt-2 [@media(min-width:1024px)_and_(max-height:899px)]:text-[clamp(48px,4vw,64px)]";
const SHORT_INTRO =
  "[@media(min-width:1024px)_and_(max-height:899px)]:max-w-none [@media(min-width:1024px)_and_(max-height:899px)]:text-sm [@media(min-width:1024px)_and_(max-height:899px)]:leading-relaxed";
// Seven a row puts every design in one row; six would leave the seventh alone on a second row.
const SHORT_GRID = [
  "[@media(min-width:1152px)_and_(max-width:1279px)_and_(min-height:770px)_and_(max-height:949px)]:grid-cols-5",
  "[@media(min-width:1152px)_and_(max-width:1279px)_and_(max-height:769px)]:grid-cols-7",
  "[@media(min-width:1280px)_and_(max-width:1399px)_and_(max-height:779px)]:grid-cols-7",
  "[@media(min-width:1400px)_and_(max-height:819px)]:grid-cols-7",
].join(" ");

/* A line may break after any hyphen, so in a narrow card the brand could end one line with "A-" and start the
   next with "OK". An invisible word joiner (U+2060) after the brand's hyphen keeps it whole and changes nothing
   else: an element around the brand would move the other line breaks in the name. The joiner is drawn by CSS on
   an empty, aria-hidden span, so it is not in the link's name read aloud nor in text a visitor copies. The text
   on each side of the span stays one string, as the underline is drawn in one piece per string. */
function keepBrandWhole(title: string): ReactNode {
  const pieces = title.split("A-OK");
  return pieces.map((piece, i) => {
    const last = i === pieces.length - 1;
    return (
      <Fragment key={i}>
        {`${i > 0 ? "OK" : ""}${piece}${last ? "" : "A-"}`}
        {!last && <span aria-hidden="true" className="before:content-['\2060']" />}
      </Fragment>
    );
  });
}

export default function WallpapersPage() {
  const wallpapers = wallpapersOnSale();

  return (
    <WallpapersTracker sourceTag={WALLPAPERS_SOURCE_TAG}>
      <div className={`px-5 py-10 sm:px-8 lg:px-[4vw] lg:pb-16 lg:pt-10 ${SHORT_PAGE}`}>
        {/* On a wide screen the words sit beside the heading and five cards share a row, so the first row of
            wallpapers shows whole before any scrolling (a laptop at 1440 x 900 included; shorter windows: SHORT_*). */}
        <header
          className={`mb-12 max-w-3xl lg:mb-8 lg:grid lg:max-w-none lg:grid-cols-[auto_minmax(0,36rem)] lg:items-end lg:gap-x-12 ${SHORT_HEADER}`}
        >
          <div>
            <p className="micro">A–OK / Wallpapers</p>
            <h1
              className={`display-heading mt-4 text-[clamp(56px,8vw,112px)] lg:text-[clamp(56px,6vw,88px)] ${SHORT_HEADING}`}
            >
              Free AI <span className="text-primary">wallpapers.</span>
            </h1>
          </div>
          <div>
            <p className={`mt-6 max-w-xl text-lg leading-relaxed lg:mt-0 lg:text-base lg:leading-relaxed ${SHORT_INTRO}`}>
              The ape from our shirts, for your phone and your desktop. Each one is made from the same print file as
              the shirt or hoodie, set on a plain colour.
            </p>
            <p
              className={`mt-4 max-w-xl text-lg leading-relaxed lg:text-base lg:leading-relaxed [@media(min-width:1024px)_and_(max-height:899px)]:mt-2 ${SHORT_INTRO}`}
            >
              Open one, then save it: press and hold on a phone, right-click on a computer. Free for personal use.
            </p>
          </div>
        </header>

        <ul
          className={`grid grid-cols-2 gap-x-4 gap-y-10 sm:grid-cols-3 sm:gap-x-6 lg:grid-cols-4 xl:grid-cols-5 ${SHORT_GRID}`}
        >
          {wallpapers.map(({ design, product }) => (
            <li key={design.id} className="flex flex-col">
              <a
                href={wallpaperFile(design.id, "phone")}
                target="_blank"
                rel="noopener"
                data-wallpaper={design.id}
                data-size="phone"
                className="block"
              >
                <Image
                  src={wallpaperPreview(design.id)}
                  alt={design.alt}
                  width={PREVIEW_WIDTH}
                  height={PREVIEW_HEIGHT}
                  unoptimized
                  sizes="(min-width: 1280px) 17vw, (min-width: 1024px) 22vw, (min-width: 640px) 30vw, 45vw"
                  className="h-auto w-full rounded-[18px] border-2 border-dark"
                />
              </a>
              <p className="mt-3 flex flex-wrap gap-x-4 text-sm">
                {SIZES.map((size) => (
                  <a
                    key={size}
                    href={wallpaperFile(design.id, size)}
                    target="_blank"
                    rel="noopener"
                    data-wallpaper={design.id}
                    data-size={size}
                    aria-label={`${WALLPAPER_SIZES[size].label} wallpaper, ${WALLPAPER_SIZES[size].width} by ${WALLPAPER_SIZES[size].height}: ${design.alt}`}
                    className="inline-flex min-h-11 items-center underline decoration-primary decoration-2 underline-offset-4 hover:text-primary sm:min-h-0"
                  >
                    {WALLPAPER_SIZES[size].label}
                  </a>
                ))}
              </p>
              <p className="mt-1 text-sm leading-relaxed">
                Printed on the <ProductLink handle={product.handle}>{keepBrandWhole(product.title)}</ProductLink>
              </p>
            </li>
          ))}
        </ul>

        {/* The shop's own sign-up, beside the downloads, stored as source "wallpapers" (app/lib/newsletter.ts). */}
        <NewsletterSignup source="wallpapers" className="relative mt-16 max-w-xl border-2 border-dark bg-club-paper p-5" />

        <p className="mt-10 max-w-xl text-sm leading-relaxed text-dark-light">
          Phone wallpapers are {WALLPAPER_SIZES.phone.width} × {WALLPAPER_SIZES.phone.height}; desktop wallpapers are{" "}
          {WALLPAPER_SIZES.desktop.width} × {WALLPAPER_SIZES.desktop.height}. They are free for personal use, not for
          resale or printing. More designs are in <Link href="/products">the shop</Link>.
        </p>
      </div>
    </WallpapersTracker>
  );
}
