import type { SizeChart as SizeChartData } from '@/app/lib/size-charts';

/*
 * Printful's measurements for the product's garment (app/lib/size-charts.ts), folded away under one
 * tap so the size picker stays close to Add to Cart. Each cell gives inches, then centimetres.
 */
function Cell({ value }: { value?: string }) {
  if (!value) return <td className="px-2 py-1.5" />;
  const [inches, cm] = value.split(' / ');
  return (
    <td className="px-2 py-1.5 align-top">
      <span className="block font-semibold">{inches}</span>
      <span className="block text-dark-light">{cm}</span>
    </td>
  );
}

export default function SizeChart({ chart, selectedSize }: { chart: SizeChartData; selectedSize?: string | null }) {
  const hasSleeve = chart.rows.some((row) => row.sleeve);
  return (
    <details className="group mt-3 border-2 border-dark bg-club-slip">
      <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between px-3 font-mono text-xs uppercase">
        <span>Size chart · {chart.fit}</span>
        <span aria-hidden="true" className="transition-transform group-open:rotate-45">+</span>
      </summary>
      <div className="border-t-2 border-dashed border-dark px-1 pb-3 pt-2">
        {/* In the largest letters the table is wider than the phone. Then it slides in this box, by finger or arrow
            keys, and not the whole page. */}
        <div role="region" aria-label="Size chart" tabIndex={0} className="overflow-x-auto">
          <table className="w-full text-left font-mono text-[11px]">
            <caption className="sr-only">Garment measurements by size, in inches and centimetres</caption>
            <thead>
              <tr className="uppercase text-dark-light">
                <th scope="col" className="px-2 py-1 font-normal">Size</th>
                <th scope="col" className="px-2 py-1 font-normal">Chest, flat</th>
                <th scope="col" className="px-2 py-1 font-normal">Length</th>
                {hasSleeve && <th scope="col" className="px-2 py-1 font-normal">Sleeve</th>}
              </tr>
            </thead>
            <tbody>
              {chart.rows.map((row) => (
                <tr
                  key={row.size}
                  className={`border-t border-dashed border-dark ${row.size === selectedSize ? 'bg-club-yellow' : ''}`}
                >
                  <th scope="row" className="px-2 py-1.5 align-top font-bold">{row.size}</th>
                  <Cell value={row.chest} />
                  <Cell value={row.length} />
                  {hasSleeve && <Cell value={row.sleeve} />}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-2 px-2 text-xs text-dark-light">
          The {chart.garment}. Chest is measured flat across, armpit to armpit, so it is half the way round.
          Length runs from the top of the shoulder by the collar to the hem.
          {chart.sleeveFrom ? ` Sleeve runs from ${chart.sleeveFrom}.` : ''} {chart.tolerance}
        </p>
        <p className="mt-2 px-2 text-xs font-semibold">{chart.choose}</p>
      </div>
    </details>
  );
}
