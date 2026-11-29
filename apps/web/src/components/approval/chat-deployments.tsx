"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Rocket } from "lucide-react";
import { useApiResource } from "../../infrastructure/agent/use-api-resource";
import {
  activeDeployment,
  deploymentEndpoint,
  deploymentPath,
  deploymentStatus,
  type DeploymentState,
} from "../../infrastructure/deployments/deployments-client";
import styles from "./approval.module.css";

export function ChatDeployments({
  projectId,
  ownerId,
}: {
  projectId: string;
  ownerId: string;
}) {
  const { data, reload } = useApiResource<DeploymentState>(
    deploymentPath(projectId),
    ownerId,
  );
  const environments = data?.enabled ? data.environments : [];
  const inProgress = environments.some(({ runs }) =>
    runs.some(activeDeployment),
  );
  useEffect(() => {
    if (!inProgress) return;
    const timer = window.setInterval(reload, 5000);
    return () => window.clearInterval(timer);
  }, [inProgress, reload]);

  if (!environments.some(({ runs }) => runs.length)) return null;

  return (
    <section
      className={`${styles.artifact} ${styles.chatDeployments}`}
      aria-label="Deploy na AWS"
    >
      <ul className={styles.checklist} aria-live="polite">
        {environments.map(({ id, name, runs, hasResources, needsReview }) => {
          const latest = runs[0];
          if (!latest) return null;
          const deployed = runs.find((run) => run.status === "SUCCEEDED");
          const endpoint =
            hasResources && !needsReview ? deploymentEndpoint(deployed) : null;
          return (
            <li key={id} className={styles.check}>
              <Rocket size={16} aria-hidden="true" />
              <div>
                <strong>
                  {latest.operation === "DESTROY" ? "Remoção" : "Deploy na AWS"}{" "}
                  · {name}
                </strong>
                <div>{deploymentStatus(latest.status)}</div>
                {endpoint ? (
                  <div className={styles.deploymentEndpoint}>
                    <div>{endpoint.label}</div>
                    <a
                      className="text-link"
                      href={endpoint.url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {endpoint.url}
                    </a>
                  </div>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      <div className={styles.reviewLinks}>
        <Link
          href={`/projetos/${projectId}/deploys`}
          className="btn btn-secondary"
        >
          Ver logs e planos
        </Link>
      </div>
    </section>
  );
}
