import { BadRequestException } from "@nestjs/common";
import { Prisma } from "../generated/prisma/client.js";
import { parseInput, toolSchemas, type Plan } from "./agent.contracts.js";
export const MONTHLY_UNITS = [
  "instancia-mes",
  "gb-mes",
  "pacote-mes",
  "servico-mes",
  "plano-mes",
];
type Price = {
  id: string;
  cloudServiceId: string;
  currency: string;
  billingUnit: string;
  region: string;
  unitPrice: Prisma.Decimal;
  validFrom: Date;
  validTo: Date | null;
  collectedAt: Date;
  sourceUrl: string;
  cloudService: {
    name: string;
    active: boolean;
    provider: { active: boolean; name: string };
  };
};
export function calculateQuote(
  items: Plan["items"],
  prices: Price[],
  now = new Date(),
) {
  parseInput(toolSchemas.simular_custo, { items });
  const day = new Date(now.toISOString().slice(0, 10));
  if (new Set(items.map((item) => item.priceId)).size !== items.length)
    throw new BadRequestException("Não repita o mesmo preço no plano.");
  const lines = items.map((item) => {
    const price = prices.find((candidate) => candidate.id === item.priceId);
    if (
      !price ||
      !price.cloudService.active ||
      !price.cloudService.provider.active ||
      price.currency !== "USD" ||
      !MONTHLY_UNITS.includes(price.billingUnit) ||
      price.validFrom > day ||
      (price.validTo && price.validTo < day) ||
      price.unitPrice.isNegative() ||
      !price.unitPrice.isFinite()
    ) {
      throw new BadRequestException(
        "Preço indisponível, vencido ou unidade/moeda não suportada. Consulte o catálogo novamente.",
      );
    }
    return {
      ...item,
      cloudServiceId: price.cloudServiceId,
      service: price.cloudService.name,
      provider: price.cloudService.provider.name,
      region: price.region,
      billingUnit: price.billingUnit,
      unitPrice: price.unitPrice.toString(),
      monthlyCost: price.unitPrice
        .mul(item.quantity)
        .toDecimalPlaces(4)
        .toFixed(4),
      collectedAt: price.collectedAt.toISOString(),
      sourceUrl: price.sourceUrl,
    };
  });
  return {
    currency: "USD" as const,
    asOf: day.toISOString().slice(0, 10),
    monthlyCost: lines
      .reduce((sum, line) => sum.add(line.monthlyCost), new Prisma.Decimal(0))
      .toFixed(4),
    limitations:
      "Estimativa das unidades mensais informadas. Não inclui impostos, descontos nem consumo não modelado. Quantidades são premissas para revisão.",
    items: lines,
  };
}
export type Quote = ReturnType<typeof calculateQuote>;
