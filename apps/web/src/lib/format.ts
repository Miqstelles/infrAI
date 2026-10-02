const usd = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const amount = new Intl.NumberFormat("pt-BR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** "US$ 47,00" */
export function formatUsd(value: number): string {
  return usd.format(value).replace(/ /g, " ");
}

/** "47,00" */
export function formatAmount(value: number): string {
  return amount.format(value);
}

export function formatCurrency(value: { toString(): string } | number): string {
  return formatUsd(Number(value.toString()));
}

export function formatDate(value: Date | string): string {
  // Date-only strings ("2026-09-01") are calendar dates, not UTC midnight.
  const date =
    typeof value === "string"
      ? /^\d{4}-\d{2}-\d{2}$/.test(value)
        ? new Date(`${value}T12:00:00`)
        : new Date(value)
      : value;
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

export function formatCompactNumber(value: number): string {
  return new Intl.NumberFormat("pt-BR", { notation: "compact" }).format(value);
}

export function formatInteger(value: number): string {
  return new Intl.NumberFormat("pt-BR").format(value);
}
