#!/usr/bin/env python3
"""
Smaller copies of the product photos, for phones (app/lib/product-photo.ts picks them).

The shop serves its own photos as they are (1122 x 1402 px, 110-490 KB; one PNG is 2.4 MB). A phone
asks for a fraction of that: a thumbnail about 384 px wide, a card about 1080. For each photo in
public/images/products this writes WebP copies 384, 640 and 1080 px wide (never wider than the
photo) to public/images/products/sized/<width>/<name>.webp, keeping only a copy that is at least
15% smaller than the photo, and lists them in app/data/sized-product-photos.json. A photo with no
copy is served as it is, so a new photo works before this runs.

A photo wider than a product card's 7:8 box is cropped to fill it, so it is drawn wider than the card:
up to 1.8 times on the widest photos. On a big phone that can be more than 1080 px, so such a photo
also gets a copy up to 1920 px wide (its own width, if less). Without it the phone would load the
photo itself, for some a PNG ten times the size, even where the 1080 copy already holds the whole
photo (one narrower than 1080 px).

Run it after adding or changing product photos:  python3 scripts/make-phone-photos.py
Needs Pillow (pip install Pillow). A developer tool only: the shop itself needs no new package.
"""
import io
import json
import os
import sys

from PIL import Image, ImageChops, ImageCms

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PHOTOS = os.path.join(ROOT, "public", "images", "products")
SIZED = os.path.join(PHOTOS, "sized")
LIST = os.path.join(ROOT, "app", "data", "sized-product-photos.json")
WIDTHS = (384, 640, 1080)
WIDE_WIDTH = 1920  # the extra copy for a photo wider than a card's box (see above)
CARD_BOX = 7 / 8  # a product card's photo box, width over height (ProductCard's aspect-[7/8])
QUALITY = 85  # WebP quality: no visible change at phone sizes
KEEP_IF_SMALLER = 0.85  # keep a copy only when it is at least 15% smaller than the photo
EXTENSIONS = (".webp", ".png", ".jpg", ".jpeg")
SRGB = ImageCms.createProfile("sRGB")
SAME_COLOUR = 2  # levels of 255: a profile that moves no colour further is sRGB give or take rounding


def own_colour_profile(image):
    """The photo's colour profile, if it shows colours other than sRGB (which browsers assume): its
    copies keep it, so they look like the photo. An sRGB profile, or one as good as (most photos), is
    left out: no change, and up to 3 KB less per copy."""
    icc = image.info.get("icc_profile")
    if not icc:
        return None
    try:
        profile = ImageCms.ImageCmsProfile(io.BytesIO(icc))
        if profile.profile.xcolor_space.strip() != "RGB":
            return None  # the copies are RGB: another kind of profile wouldn't fit them
        rgb = image.convert("RGB")
        as_srgb = ImageCms.profileToProfile(rgb, profile, SRGB, outputMode="RGB")
    except (ImageCms.PyCMSError, OSError):
        return None  # a profile that can't be read: left out, as before
    shift = max(high for _, high in ImageChops.difference(rgb, as_srgb).getextrema())
    return icc if shift > SAME_COLOUR else None


def main() -> int:
    names = sorted(n for n in os.listdir(PHOTOS) if n.lower().endswith(EXTENSIONS))
    bases = [os.path.splitext(n)[0] for n in names]
    clashes = sorted({b for b in bases if bases.count(b) > 1})
    if clashes:
        print("Two photos share a name, so their copies would clash:", ", ".join(clashes), file=sys.stderr)
        return 1

    listed = {}
    for name in names:
        source = os.path.join(PHOTOS, name)
        base = os.path.splitext(name)[0]
        original = os.path.getsize(source)
        image = None
        kept = []
        with Image.open(source) as header:
            own_width, own_height = header.size
        widths = WIDTHS
        if own_width / own_height > CARD_BOX:
            widths = WIDTHS + (WIDE_WIDTH,)
        for width in widths:
            target = os.path.join(SIZED, str(width), base + ".webp")
            if os.path.exists(target) and os.path.getmtime(target) >= os.path.getmtime(source):
                if os.path.getsize(target) <= original * KEEP_IF_SMALLER:
                    kept.append(width)
                continue
            if image is None:
                image = Image.open(source)
                image.load()
                icc = own_colour_profile(image)
                alpha = image.mode in ("RGBA", "LA") or (image.mode == "P" and "transparency" in image.info)
                image = image.convert("RGBA" if alpha else "RGB")
            w = min(width, image.width)
            h = round(image.height * w / image.width)
            os.makedirs(os.path.dirname(target), exist_ok=True)
            extra = {"icc_profile": icc} if icc else {}
            image.resize((w, h), Image.LANCZOS).save(target, "WEBP", quality=QUALITY, method=6, **extra)
            if os.path.getsize(target) <= original * KEEP_IF_SMALLER:
                kept.append(width)
            else:
                os.remove(target)
        if kept:
            listed[name] = kept

    # Copies of photos that are gone, or no longer smaller.
    for width in WIDTHS + (WIDE_WIDTH,):
        folder = os.path.join(SIZED, str(width))
        if not os.path.isdir(folder):
            continue
        for copy in os.listdir(folder):
            base = os.path.splitext(copy)[0]
            if not any(os.path.splitext(n)[0] == base and width in listed.get(n, []) for n in names):
                os.remove(os.path.join(folder, copy))

    with open(LIST, "w") as out:
        json.dump(listed, out, indent=0, sort_keys=True)
        out.write("\n")
    print(f"{len(listed)} of {len(names)} photos have smaller copies; list in {os.path.relpath(LIST, ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
