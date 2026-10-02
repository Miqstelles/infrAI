import { formatAmount, formatDate } from "../../lib/format";
import type { ChangeKind, Proposal } from "../../lib/proposal";
import styles from "./approval.module.css";

export function ResourcesTable({
  proposal,
  changes,
}: {
  proposal: Proposal;
  changes: Record<string, ChangeKind>;
}) {
  return (
    <div className={styles.tabScroll}>
      <div className={styles.tableCard}>
        <table className={styles.table}>
          <colgroup>
            <col style={{ width: 150 }} />
            <col style={{ width: 200 }} />
            <col />
            <col style={{ width: 96 }} />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">Recurso</th>
              <th scope="col">Serviço</th>
              <th scope="col">Configuração</th>
              <th scope="col" className={styles.right}>
                US$/mês
              </th>
            </tr>
          </thead>
          <tbody>
            {proposal.items.map((item) => {
              const change = changes[item.key];
              return (
                <tr key={item.key}>
                  <td className={styles.resourceName}>
                    <span>{item.label}</span>
                    {change ? (
                      <span className={styles.rowTag}>
                        {change === "new" ? "novo" : "alterado"}
                      </span>
                    ) : null}
                  </td>
                  <td>
                    {item.service}
                    {item.address ? (
                      <span className={styles.address}>{item.address}</span>
                    ) : null}
                  </td>
                  <td className={styles.config}>
                    {item.config}
                    {item.dependsOn?.length ? (
                      <span className={styles.depends}>
                        depende de {item.dependsOn.join(", ")}
                      </span>
                    ) : null}
                  </td>
                  <td className={`${styles.right} mono`}>
                    {item.cost === null ? "—" : formatAmount(item.cost)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className={styles.priceNote}>
        {proposal.priced
          ? `Estimativa calculada pelo sistema com a tabela de preços de referência${proposal.priceDate ? ` de ${formatDate(proposal.priceDate)}` : ""}. ${proposal.limitations ?? "Valores podem mudar conforme uso real, impostos e região."}`
          : "Esta proposta não tem cotação: o catálogo não tem preço para todos os serviços. Confira os custos antes de provisionar."}
      </p>

      {proposal.assumptions.length ? (
        <section className={styles.assumptions}>
          <h3 className="caps-label">Premissas</h3>
          <ul>
            {proposal.assumptions.map((assumption) => (
              <li key={assumption}>{assumption}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
