/** How far a download is. The text beside it says what is going on. */
export function Progress({ value, label }: { value: number; label: string }) {
  return (
    <div role="progressbar" aria-label={label} aria-valuenow={value} aria-valuemin={0} aria-valuemax={100} className="h-1.5 overflow-hidden rounded-full bg-well">
      <div className="h-full rounded-full bg-sea transition-[width] duration-300" style={{ width: `${value}%` }} />
    </div>
  )
}
