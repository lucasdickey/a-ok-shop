"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useCart, CartItem } from "@/app/components/cart/CartProvider";
import { MONTHLY_DEAL, MONTHLY_DEAL_HANDLE, monthlyDealVariantId } from "@/app/lib/monthly-deal";
import { isUsOnly } from "@/app/lib/us-only";
import { cartOfferField } from "@/app/lib/cap-offer";
import { checkoutProblem } from "@/app/lib/checkout-message";
import { getSourceTag } from "@/app/lib/source-tag";
import { expressFor, expressShortLine, standardShortLine } from "@/app/lib/delivery-time";
import { productShippingLine, toCents } from "@/app/lib/free-shipping";
import { returnsLines } from "@/app/lib/returns";
import ChristmasOrderBy from "@/app/components/ChristmasOrderBy";
import ShippingNotice from "@/app/components/ShippingNotice";
import SizeChart from "@/app/components/product/SizeChart";
import { sizeChartFor } from "@/app/lib/size-charts";

// Printful's measurements for the deal's blank, in the sizes it sells, as a catalog product page shows them.
const DEAL_SIZE_CHART = sizeChartFor(MONTHLY_DEAL.garment, MONTHLY_DEAL.sizes);

// The return rule, in the product pages' and cart's own words.
const DEAL_RETURNS = returnsLines({ sized: true, chart: Boolean(DEAL_SIZE_CHART) });

export default function MonthlyDealsPage() {
  const [selectedSize, setSelectedSize] = useState<string>("");
  const [selectedColor, setSelectedColor] = useState<string>("");
  const [selectedImageIndex, setSelectedImageIndex] = useState<number>(0);
  const [isProcessingCheckout, setIsProcessingCheckout] = useState(false);
  const { cart, addToCart, subtotal, clearCart } = useCart();

  const handleAddToCart = () => {
    if (!selectedSize || !selectedColor) {
      alert("Please select both size and color");
      return;
    }

    const cartItem: CartItem = {
      id: monthlyDealVariantId(selectedSize, selectedColor),
      title: `${MONTHLY_DEAL.title} - ${selectedSize} - ${selectedColor}`,
      price: MONTHLY_DEAL.price,
      quantity: 1,
      image: MONTHLY_DEAL.images[0],
      variantId: monthlyDealVariantId(selectedSize, selectedColor),
      handle: MONTHLY_DEAL_HANDLE,
      size: selectedSize,
      color: selectedColor
    };

    addToCart(cartItem);
    
    // Reset selections after adding to cart
    setSelectedSize("");
    setSelectedColor("");
  };

  const handleCheckout = async () => {
    if (cart.length === 0) return;
    
    setIsProcessingCheckout(true);

    try {
      // Create Stripe checkout session
      const response = await fetch("/api/monthly-deals/create-checkout-session", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          items: cart,
          subtotal,
          // A cap added from the cart's offer keeps its tag (app/lib/cap-offer.ts).
          cart_offer: cartOfferField(cart),
          // The post or ad that brought the visitor (?src=hn), as the cart's checkout sends it.
          source_tag: getSourceTag(),
        }),
      });

      if (!response.ok) {
        const { error } = await response.json().catch(() => ({ error: undefined }));
        throw new Error(typeof error === "string" ? error : "");
      }

      const { url } = await response.json();
      
      // Clear cart before redirecting to Stripe
      clearCart();
      
      // Redirect to Stripe Checkout
      window.location.href = url;
    } catch (error) {
      console.error("Error creating checkout session:", error);
      alert(checkoutProblem(error));
      setIsProcessingCheckout(false);
    }
  };

  const savings = MONTHLY_DEAL.originalPrice - MONTHLY_DEAL.price;
  const savingsPercent = Math.round((savings / MONTHLY_DEAL.originalPrice) * 100);

  // The deal is a US-only offer (app/lib/us-only.ts). Checkout enforces it.
  const usOnly = isUsOnly(MONTHLY_DEAL_HANDLE, selectedColor);
  const countries = usOnly ? ["US"] : undefined;
  const offersExpress = expressFor([MONTHLY_DEAL_HANDLE]);

  return (
    <div className="container mx-auto py-6 px-8 md:px-16 lg:px-24 xl:px-32">
      {/* Compact Header */}
      <div className="text-center mb-6">
        <h1 className="text-4xl md:text-5xl font-bebas-neue text-dark mb-2">
          THE HOODIE DEAL
        </h1>
        <p className="text-lg text-gray-600 max-w-xl mx-auto mb-4">
          One hoodie. Marked down. Same ape.
        </p>
        {/* Inline Deal Banner. It names no month: this page is built ahead of time, so a typed or
            computed month goes stale, as a typed one did for over a year. Nor does the page call
            the deal monthly, as the hoodie doesn't change.
            tests/monthly-deal-no-month.test.ts keeps it that way. */}
        <div className="bg-gradient-to-r from-red-600 to-red-700 text-white rounded-lg py-3 px-6 inline-block">
          <span className="font-bebas-neue text-lg mr-2">THE DEAL:</span>
          <span className="text-base">Save ${savings.toFixed(2)} ({savingsPercent}% off)</span>
        </div>
      </div>

      {/* Product Section */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-12 mb-8">
        {/* Product Image Carousel */}
        <div className="space-y-4">
          {/* Main Image */}
          <div className="relative aspect-square overflow-hidden rounded-lg bg-gray-100 border-2 border-[#1F1F1F]">
            <Image
              src={MONTHLY_DEAL.images[selectedImageIndex]}
              alt={`${MONTHLY_DEAL.photoColor} ${MONTHLY_DEAL.title}, view ${selectedImageIndex + 1}`}
              fill
              className="object-cover"
              priority
              key={selectedImageIndex} // Force re-render when index changes
            />
          </div>
          {/* Every photo shows photoColor: say so when the shopper picks a colour no photo shows. */}
          {selectedColor && selectedColor !== MONTHLY_DEAL.photoColor && (
            <p className="text-center text-sm text-gray-600">Shown in {MONTHLY_DEAL.photoColor}.</p>
          )}
          
          {/* Image Thumbnails, when there is more than one photo */}
          {MONTHLY_DEAL.images.length > 1 && (
          <div className="flex gap-2 justify-center">
            {MONTHLY_DEAL.images.map((image, index) => (
              <button
                key={index}
                onClick={() => {
                  console.log(`Clicked thumbnail ${index}, setting selectedImageIndex to ${index}`);
                  setSelectedImageIndex(index);
                }}
                className={`relative w-20 h-20 rounded-lg overflow-hidden border-2 transition-all ${
                  selectedImageIndex === index 
                    ? 'border-[#1F1F1F] scale-105' 
                    : 'border-gray-300 hover:border-gray-400'
                }`}
              >
                <Image
                  src={image}
                  alt={`${MONTHLY_DEAL.photoColor} ${MONTHLY_DEAL.title}, view ${index + 1}`}
                  fill
                  className="object-cover"
                />
              </button>
            ))}
          </div>
          )}
        </div>

        {/* Product Details */}
        <div className="space-y-6">
          <div>
            <h1 className="text-3xl font-bebas-neue text-dark mb-2">
              {MONTHLY_DEAL.title}
            </h1>
            <p className="text-gray-600 text-lg leading-relaxed">
              {MONTHLY_DEAL.description}
            </p>
          </div>

          {/* Pricing */}
          <div className="flex items-center gap-4">
            <span className="text-3xl font-bebas-neue text-[#8B1E24]">
              ${MONTHLY_DEAL.price.toFixed(2)}
            </span>
            <span className="text-xl text-gray-400 line-through">
              ${MONTHLY_DEAL.originalPrice.toFixed(2)}
            </span>
            <span className="bg-red-100 text-red-800 px-3 py-1 rounded-full text-sm font-medium">
              Save {savingsPercent}%
            </span>
          </div>
          {/* Where it ships, what that costs, how long it takes and the Christmas line: each from the code a
              catalog product page reads (app/products/[handle]/ProductPageClient.tsx), so they change together. */}
          <div>
            <ShippingNotice
              countries={countries}
              limit={usOnly ? "We can't yet promise delivery to Canada within two weeks for this one." : undefined}
            />
            <p className="mt-1 text-xs text-dark-light">{productShippingLine(toCents(MONTHLY_DEAL.price))}</p>
            <p className="mt-1 text-xs text-dark-light">{standardShortLine(countries)}</p>
            {offersExpress && <p className="mt-1 text-xs text-dark-light">{expressShortLine()}</p>}
            <ChristmasOrderBy
              placement="product_page"
              className="mt-1"
              expressOffered={offersExpress}
              lines={[{ handle: MONTHLY_DEAL_HANDLE, color: selectedColor, size: selectedSize }]}
              countries={countries}
            />
          </div>

          {/* Color Selection */}
          <div>
            <h3 className="text-lg font-medium mb-3">Color</h3>
            <div className="flex gap-3">
              {MONTHLY_DEAL.colors.map((color) => (
                <button
                  key={color}
                  onClick={() => setSelectedColor(color)}
                  className={`px-4 py-2 border-2 rounded-lg transition-all ${
                    selectedColor === color
                      ? "border-[#1F1F1F] bg-[#1F1F1F] text-white"
                      : "border-gray-300 hover:border-gray-400"
                  }`}
                >
                  {color}
                </button>
              ))}
            </div>
          </div>

          {/* Size Selection */}
          <div>
            <h3 className="text-lg font-medium mb-3">Size</h3>
            <div className="flex gap-3 flex-wrap">
              {MONTHLY_DEAL.sizes.map((size) => (
                <button
                  key={size}
                  onClick={() => setSelectedSize(size)}
                  className={`px-4 py-2 border-2 rounded-lg transition-all min-w-[3rem] ${
                    selectedSize === size
                      ? "border-[#1F1F1F] bg-[#1F1F1F] text-white"
                      : "border-gray-300 hover:border-gray-400"
                  }`}
                >
                  {size}
                </button>
              ))}
            </div>
            {/* The return rule where the size is chosen, as on a catalog product page (app/lib/returns.ts). */}
            <p className="mt-3 text-sm" data-testid="returns-line">
              <span className="font-semibold">{DEAL_RETURNS.rule}</span> {DEAL_RETURNS.refund}{" "}
              <Link href="/returns" className="underline underline-offset-4">
                Return policy
              </Link>
            </p>
            {DEAL_SIZE_CHART && <SizeChart chart={DEAL_SIZE_CHART} selectedSize={selectedSize} />}
          </div>

          {/* Add to Cart Button */}
          <button
            onClick={handleAddToCart}
            disabled={!selectedSize || !selectedColor}
            className={`w-full py-4 px-6 rounded-lg font-bebas-neue text-xl tracking-wide transition-all ${
              selectedSize && selectedColor
                ? "bg-[#1F1F1F] text-white hover:bg-gray-800"
                : "bg-gray-300 text-gray-500 cursor-not-allowed"
            }`}
          >
            {!selectedSize || !selectedColor
              ? "SELECT SIZE & COLOR"
              : "ADD TO CART - $" + MONTHLY_DEAL.price.toFixed(2)
            }
          </button>

          {/* Features */}
          <div>
            <h3 className="text-lg font-medium mb-3">Features</h3>
            <ul className="space-y-2">
              {MONTHLY_DEAL.features.map((feature, index) => (
                <li key={index} className="flex items-center gap-2">
                  <span className="w-2 h-2 bg-[#8B1E24] rounded-full"></span>
                  <span className="text-gray-600">{feature}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}