import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { buildProductJsonLd, describeProduct, productMarkdownUrl } from "@/app/lib/agent-docs";
import { findCatalogVariant, getAllProducts, getProductByHandle, isShopOnlyDownload } from "@/app/lib/catalog";
import { aiPhotoCaption } from "@/app/lib/press";
import { printSizeNote } from "@/app/lib/print-size-note";
import { offSaleProductPath } from "@/app/products/categories";
import { keepSourceTag } from "@/app/lib/source-tag";
import { productAddressRedirect } from "@/app/lib/product-link";
import { goneProductPath } from "@/app/lib/gone-products";
import { productShareMetadata } from "@/app/lib/share";
import { pickGoesWith, toGoesWithCard } from "@/app/lib/goes-with";
import { CLOTHING_SIZES, getClothingSizes, isClothing, sizesInColor } from "@/app/lib/sizes";
import { garmentOf, sizeChartFor } from "@/app/lib/size-charts";
import { ProductPageContent } from "./ProductPageClient";
import TopicLinks from "@/app/components/product/TopicLinks";
import { productPagePhotoOrder } from "@/app/lib/product-photo";
import { topicLinksFor } from "@/app/lib/topic-links";
import ProductQuestions from "@/app/components/product/ProductQuestions";
import { productQuestions } from "@/app/lib/product-questions";
import { productSetLineFor } from "@/app/lib/sets-server";
import { shipsNothing } from "@/app/lib/shipping";

export const dynamic = "force-dynamic";

// DO NOT PUT IN HARDCODED VALUES IN HERE -- EVERYTHING SHOULD BE DYNAMICALLY GENERATED FROM THE CATALOG

// Page title, search description and the card a shared link shows (app/lib/share.ts).
export async function generateMetadata(props: { params: Promise<{ handle: string }> }): Promise<Metadata> {
  const params = await props.params;
  const product = getProductByHandle(params.handle);
  if (!product) return {};
  const metadata = productShareMetadata(product);
  return {
    ...metadata,
    alternates: { ...metadata.alternates, types: { "text/markdown": productMarkdownUrl(product.handle) } },
  };
}

// Server component
export default async function ProductPage(props: {
  params: Promise<{ handle: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await props.params;
  const searchParams = await props.searchParams;
  // An address typed in other capitals (/products/A-OK-Cap) finds the product too, and moves below.
  const product = await getProductByHandle(params.handle, { anyCapitals: true });

  if (!product) {
    // An old address of a product no longer in the catalog moves for good too, with a post's or ad's tag.
    const gonePath = goneProductPath(params.handle);
    if (gonePath) permanentRedirect(keepSourceTag(gonePath, searchParams));
    // An off-sale product's page moves for good to its category, so search engines drop the old address.
    const offSale = getProductByHandle(params.handle, { includeArchived: true, anyCapitals: true });
    // A post's or ad's tag (?src=x01) goes along, so an old post's link still credits it.
    if (offSale) permanentRedirect(keepSourceTag(offSaleProductPath(offSale.productType, offSale.tags), searchParams));
    notFound();
  }

  // Log the raw image data from the API
  console.log("Raw image data:", JSON.stringify(product.images.edges, null, 2));

  const images = productPagePhotoOrder(product.images.edges.map(({ node }) => node)).map((node) => {
    // Log each image node
    console.log("Image node:", node);

    // Keep URLs as-is - they're either full URLs or local paths
    let imageUrl = node.url;

    // Only handle protocol-relative URLs (starts with //)
    if (imageUrl && imageUrl.startsWith('//')) {
      imageUrl = `https:${imageUrl}`;
    }

    return {
      url: imageUrl,
      alt: node.altText || product.title,
      width: node.width,
      height: node.height,
      color: node.color,
      presentation: node.presentation,
      aiCaption: aiPhotoCaption(node),
      printSizeNote: printSizeNote(node),
    };
  });

  // Log the processed images
  console.log("Processed images:", images);

  const variants = product.variants.edges.map(({ node }) => ({
    id: node.id,
    title: node.title,
    price: parseFloat(node.price.amount),
    available: node.availableForSale,
    selectedOptions: node.selectedOptions,
  }));

  const defaultVariant = variants[0];
  const price = parseFloat(product.priceRange.minVariantPrice.amount);

  // Extract size information - include all standard clothing sizes
  const sizeValues: string[] = [];

  // First try to get size options from the product options
  const sizeOption = product.options?.find(
    (option) => option.name.toLowerCase() === "size"
  );

  if (sizeOption && sizeOption.values.length > 0) {
    // Filter to only include standard sizes
    sizeValues.push(...sizeOption.values);
  }

  // If no size options found, try to extract from variants
  if (sizeValues.length === 0) {
    const sizeSet = new Set<string>();

    variants.forEach((variant) => {
      if (variant.selectedOptions) {
        const sizeOption = variant.selectedOptions.find(
          (opt: { name: string; value: string }) =>
            opt.name.toLowerCase() === "size"
        );

        if (sizeOption) {
          sizeSet.add(sizeOption.value);
        } else if (variant.title) {
          // If variant title is a standard size
          sizeSet.add(variant.title);
        }
      }
    });

    sizeValues.push(...Array.from(sizeSet));
  }

  // Check if this is a clothing item (shirt or hoodie)
  // Same check checkout uses, so a size picked here is always recorded on the order.
  const isClothingItem = isClothing(product.productType, product.tags);

  // Values of an option that exist on a variant (in stock only, by default).
  const optionValues = (name: string, inStockOnly = true) =>
    Array.from(
      new Set(
        variants
          .filter((v) => !inStockOnly || v.available)
          .map((v) => v.selectedOptions?.find((o) => o.name.toLowerCase() === name)?.value)
          .filter((value): value is string => Boolean(value))
      )
    );

  // Printed on demand in the sizes supported by this garment blank.
  if (isClothingItem) {
    sizeValues.length = 0; // Clear any existing sizes to ensure consistent ordering
    sizeValues.push(...getClothingSizes(product));
  }

  // Sort sizes in the standard order
  sizeValues.sort((a, b) => CLOTHING_SIZES.indexOf(a) - CLOTHING_SIZES.indexOf(b));

  const hasSizeOptions = sizeValues.length > 0;

  // Printful's measurements for this garment, in the sizes sold in at least one colour; none when no
  // record names the garment (app/lib/size-charts.ts).
  const optionOf = (v: (typeof variants)[number], name: string) =>
    v.selectedOptions?.find((o) => o.name.toLowerCase() === name)?.value;
  const garment = garmentOf(
    product,
    getAllProducts(),
    (p) => findCatalogVariant(p.variants.edges[0]?.node.id ?? "")?.product.printful?.placement
  );
  const sizeChart = isClothingItem
    ? sizeChartFor(
        garment,
        sizesInColor(
          sizeValues,
          variants.map((v) => ({ color: optionOf(v, "color"), size: optionOf(v, "size"), available: v.available })),
          null
        )
      )
    : null;

  console.log("Product has size options:", hasSizeOptions);
  console.log("Size options:", sizeValues);
  console.log("Is clothing item:", isClothingItem);
  console.log("Variants:", variants);

  // Extract color information
  const colorValues: string[] = [];

  // Try to get color options from product options
  const colorOption = product.options?.find(
    (option: any) => option.name.toLowerCase() === "color"
  );

  if (colorOption && colorOption.values.length > 0) {
    console.log(
      "Found color options in product options:",
      colorOption.values
    );
    colorValues.push(...colorOption.values);
  }

  // If still no colors found, check if there are color-related selectedOptions in variants
  if (colorValues.length === 0) {
    console.log("Checking variant selectedOptions for colors");
    const colorSet = new Set<string>();

    variants.forEach((variant) => {
      if (variant.selectedOptions) {
        const colorOption = variant.selectedOptions.find(
          (opt: { name: string; value: string }) =>
            opt.name.toLowerCase() === "color"
        );

        if (colorOption) {
          console.log(
            `Found color in variant ${variant.title} selectedOptions:`,
            colorOption.value
          );
          colorSet.add(colorOption.value);
        }
      }
    });

    if (colorSet.size > 0) {
      colorValues.push(...Array.from(colorSet));
    }
  }

  // If still no colors found, try to extract from product description
  if (colorValues.length === 0 && product.description) {
    console.log("Attempting to extract colors from product description");

    // Common color names to look for
    const commonColors = [
      "black", "white", "red", "blue", "green", "yellow", "purple", "pink",
      "orange", "brown", "gray", "grey", "navy", "teal", "maroon", "olive",
      "silver", "gold", "beige", "tan", "coral", "mint", "lavender"
    ];

    // Look for color patterns in the description
    const colorPattern = new RegExp(`\\b(${commonColors.join('|')})\\b`, 'gi');
    const matches = product.description.match(colorPattern);

    if (matches && matches.length > 0) {
      console.log("Found colors in description:", matches);

      // Create a set of unique colors (case-insensitive)
      const uniqueColorsSet = new Set<string>();

      // Process each color and add to the set
      matches.forEach(color => {
        const formattedColor = color.charAt(0).toUpperCase() + color.slice(1).toLowerCase();
        uniqueColorsSet.add(formattedColor);
      });

      // Convert set to array and add to colorValues
      colorValues.push(...Array.from(uniqueColorsSet));
    }

    // Look for specific color mentions like "Color: Red, Blue" or "Color palette: cardinal red, shell white"
    const colorListPatterns = [
      /colors?:?\s*([\w\s,]+)/i,
      /colors? palette:?\s*([\w\s,]+)/i,
      /palette:?\s*([\w\s,]+)/i
    ];

    for (const pattern of colorListPatterns) {
      const colorListMatch = product.description.match(pattern);

      if (colorListMatch && colorListMatch[1]) {
        console.log("Found color list in description:", colorListMatch[1]);

        // Split by commas and clean up each color name
        // This will handle compound color names like "cardinal red" or "shell white"
        const extractedColors = colorListMatch[1].split(/,|\sand\s/).map(color => {
          const trimmed = color.trim();
          // For compound colors like "cardinal red", keep the full name
          if (trimmed.includes(' ')) {
            return trimmed.split(' ').map(word =>
              word.charAt(0).toUpperCase() + word.slice(1).toLowerCase()
            ).join(' ');
          }
          // For single word colors
          return trimmed.charAt(0).toUpperCase() + trimmed.slice(1).toLowerCase();
        }).filter(color => color.length > 0);

        if (extractedColors.length > 0) {
          console.log("Extracted color names:", extractedColors);
          colorValues.push(...extractedColors);
          break; // Stop after finding the first match
        }
      }
    }

    // Look for specific color mentions in bullet points or lists
    if (colorValues.length === 0) {
      // This pattern looks for color names that might be part of a list item
      const bulletPointColorPattern = /[•\-*]\s*([\w\s]+) (red|blue|black|white|green|yellow|purple|pink|orange|brown|gray|grey)/gi;
      let match;
      const compoundColors = new Set<string>();

      while ((match = bulletPointColorPattern.exec(product.description)) !== null) {
        if (match[1] && match[2]) {
          const compoundColor = `${match[1].trim()} ${match[2]}`.trim();
          console.log("Found compound color in bullet point:", compoundColor);
          compoundColors.add(compoundColor.charAt(0).toUpperCase() + compoundColor.slice(1).toLowerCase());
        }
      }

      if (compoundColors.size > 0) {
        colorValues.push(...Array.from(compoundColors));
      }
    }
  }

  // If still no colors found and this is a clothing item, provide standard color options
  // Since products are printed on demand, we can offer standard colors
  if (colorValues.length === 0 && isClothingItem) {
    console.log("Using standard colors for print-on-demand clothing item");
    colorValues.push(
      "Black",
      "White",
      "Red",
      "Blue",
      "Green",
      "Yellow",
      "Purple",
      "Gray",
      "Navy",
      "Brown",
      "Orange",
      "Pink"
    );
  }

  // When variants carry colors, drop listed colors that have no in-stock variant behind them.
  // Fully sold-out products still drop listed colors that have no variant at all.
  const inStockColors = optionValues("color");
  const variantColors = inStockColors.length > 0 ? inStockColors : optionValues("color", false);
  if (variantColors.length > 0) {
    const inStock = colorValues.filter((color) => variantColors.includes(color));
    colorValues.length = 0;
    colorValues.push(...inStock);
  }

  const colorAvailability: Record<string, boolean> = {};
  colorValues.forEach((color) => {
    colorAvailability[color] = true;
  });

  // Set hasColorOptions based on whether we found any colors
  const hasColorOptions = colorValues.length > 0;

  // An address naming a color that isn't on sale (one taken off sale, or never sold) moves for good to
  // the product's address without it, keeping a post's tag, so search engines drop the old address.
  // A color or size in other capitals (?color=black) moves to the catalog's spelling, keeping the pick,
  // and so does the product's own handle (/products/A-OK-Cap), all in one move.
  const mendedAddress = productAddressRedirect(product.handle, searchParams, colorValues, sizeValues, params.handle);
  if (mendedAddress) permanentRedirect(mendedAddress);

  // Other products that go with this one, by the catalog's own series, designs and tags.
  const goesWith = pickGoesWith(product, getAllProducts()).map(({ product: pick, reason }) =>
    toGoesWithCard(pick, reason)
  );

  console.log("Product has color options:", hasColorOptions);
  console.log("Color options:", colorValues);

  return (
    <div className="px-5 pb-14 pt-8 sm:px-8 lg:px-[4vw] lg:pt-12">
      <script
        type="application/ld+json"
        // Escape "<" so catalog text can never close the script tag.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(buildProductJsonLd(product)).replace(/</g, "\\u003c") }}
      />
      <ProductPageContent
        key={product.id}
        product={product}
        images={images}
        variants={variants}
        price={price}
        isClothingItem={isClothingItem}
        hasSizeOptions={hasSizeOptions}
        sizeOptions={sizeValues}
        sizeAvailability={{}}
        hasColorOptions={hasColorOptions}
        colorOptions={colorValues}
        colorAvailability={colorAvailability}
        requestedColor={typeof searchParams.color === "string" ? searchParams.color : undefined}
        requestedSize={typeof searchParams.size === "string" ? searchParams.size : undefined}
        goesWith={goesWith}
        sizeChart={sizeChart}
        setLine={productSetLineFor(product)}
      />
      {/* Answers to what decides a purchase, from the same data as the rest of the page, with FAQ markup. */}
      <ProductQuestions
        questions={productQuestions({
          handle: product.handle,
          priceCents: Math.round(price * 100),
          colors: colorValues,
          sizesByColor: describeProduct(product).sizesByColor,
          isClothing: isClothingItem,
          garment,
          sizeChart,
          now: new Date(),
          download: shipsNothing(product),
          shopDownload: isShopOnlyDownload(product.handle),
        })}
      />
      {/* The topic pages that list this product: the gift guide, LLM shirts, AI agent shirts, and the agent page. */}
      <TopicLinks links={topicLinksFor(product.handle)} />
    </div>
  );
}
