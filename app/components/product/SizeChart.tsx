import type { SizeChart as SizeChartData } from '@/app/lib/size-charts';

/*
 * Printful's measurements for the product's garment (app/lib/size-charts.ts), folded away under one
 * tap so the size picker stays close to Add to Cart. Each cell gives inches, then centimetres.
 *
 * Four columns need 13.2em for their longest words and 4rem for their gaps. In a narrower box, as on a phone with
 * enlarged letters, the last one would stick out or be cut off. There each size becomes a block of its own, with a line
 * for each measurement and its name beside it, or above it in the largest letters. At the usual letter size that takes
 * a phone narrower than 320 points.
 */
function Cell({ name, value }: { name: string; value?: string }) {
  if (!value) return <td className="px-2 py-1.5" />;
  const [inches, cm] = value.split(' / ');
  return (
    <td className="flex-wrap gap-x-2 px-2 py-1.5 align-top [@container(max-width:calc(13.5em_+_4rem))]:flex">
      <span className="hidden uppercase text-dark-light [@container(max-width:calc(13.5em_+_4rem))]:block">{name}</span>
      <span className="ml-auto block [@container(max-width:calc(13.5em_+_4rem))]:text-right">
        <span className="block font-semibold">{inches}</span>
        <span className="block text-dark-light">{cm}</span>
      </span>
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
      <div className="border-t-2 border-dashed border-dark px-1 pb-3 pt-2 text-[11px] [container-type:inline-size]">
        <table className="w-full text-left font-mono text-[11px]">
          <caption className="sr-only">Garment measurements by size, in inches and centimetres</caption>
          <thead className="[@container(max-width:calc(13.5em_+_4rem))]:hidden">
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
                className={`border-t border-dashed border-dark [@container(max-width:calc(13.5em_+_4rem))]:block ${row.size === selectedSize ? 'bg-club-yellow' : ''}`}
              >
                <th scope="row" className="px-2 py-1.5 align-top font-bold">{row.size}</th>
                <Cell name="Chest, flat" value={row.chest} />
                <Cell name="Length" value={row.length} />
                {hasSleeve && <Cell name="Sleeve" value={row.sleeve} />}
              </tr>
            ))}
          </tbody>
        </table>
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
