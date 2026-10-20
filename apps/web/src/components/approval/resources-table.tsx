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
          </colgroup>
          <thead>
            <tr>
              <th scope="col">Recurso</th>
              <th scope="col">Serviço</th>
              <th scope="col">Configuração</th>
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
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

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
