import { DailyQuote } from './DailyQuote'
import { DailyWeather } from './DailyWeather'

export function DailyContext({ referenceDate }: { referenceDate: Date }) {
  return (
    <section aria-label="Daily context" className="daily-context min-w-0">
      <DailyQuote referenceDate={referenceDate} />
      <DailyWeather />
    </section>
  )
}
