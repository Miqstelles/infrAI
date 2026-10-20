import { redirect } from "next/navigation";
export default async function CodePage({
  searchParams,
}: {
  searchParams: Promise<{
    github?: string | string[];
    account?: string | string[];
  }>;
}) {
  const values = await searchParams;
  const query = new URLSearchParams({ fluxo: "codigo" });
  for (const key of ["github", "account"] as const) {
    const value = values[key];
    if (typeof value === "string") query.set(key, value);
  }
  redirect(`/?${query}`);
}
