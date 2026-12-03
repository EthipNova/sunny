export interface DailyRevenuePayment {
  amount: number;
  status: string;
  verified_at?: string | null;
  created_at: string;
}

const nairobiDateTimeFormatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "Africa/Nairobi",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function readDatePart(parts: Intl.DateTimeFormatPart[], type: string): number {
  const value = parts.find((part) => part.type === type)?.value;
  if (!value) {
    throw new Error(`Missing ${type} while calculating the Africa/Nairobi day boundary`);
  }
  return Number(value);
}

function localMidnightAsUtc(year: number, month: number, day: number): number {
  const wallTimeAsUtc = Date.UTC(year, month - 1, day);
  let timestamp = wallTimeAsUtc;

  for (let attempt = 0; attempt < 3; attempt++) {
    const parts = nairobiDateTimeFormatter.formatToParts(new Date(timestamp));
    const representedLocalTimeAsUtc = Date.UTC(
      readDatePart(parts, "year"),
      readDatePart(parts, "month") - 1,
      readDatePart(parts, "day"),
      readDatePart(parts, "hour"),
      readDatePart(parts, "minute"),
      readDatePart(parts, "second")
    );
    const adjustedTimestamp = wallTimeAsUtc - (representedLocalTimeAsUtc - timestamp);
    if (adjustedTimestamp === timestamp) return timestamp;
    timestamp = adjustedTimestamp;
  }

  return timestamp;
}

function getNairobiDayBounds(now: Date): { start: number; end: number } {
  const dateParts = nairobiDateTimeFormatter.formatToParts(now);
  const year = readDatePart(dateParts, "year");
  const month = readDatePart(dateParts, "month");
  const day = readDatePart(dateParts, "day");
  const tomorrow = new Date(Date.UTC(year, month - 1, day + 1));

  return {
    start: localMidnightAsUtc(year, month, day),
    end: localMidnightAsUtc(
      tomorrow.getUTCFullYear(),
      tomorrow.getUTCMonth() + 1,
      tomorrow.getUTCDate()
    ),
  };
}

export function calculateDailyPaymentRevenue(
  payments: readonly DailyRevenuePayment[],
  now: Date = new Date()
): number {
  const { start, end } = getNairobiDayBounds(now);

  return payments.reduce((total, payment) => {
    if (payment.status !== "verified" && payment.status !== "paid") return total;

    const paymentTime = new Date(payment.verified_at ?? payment.created_at).getTime();
    if (!Number.isFinite(paymentTime) || paymentTime < start || paymentTime >= end) {
      return total;
    }

    return total + (Number(payment.amount) || 0);
  }, 0);
}
