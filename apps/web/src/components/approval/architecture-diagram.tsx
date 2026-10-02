import {
  Activity,
  Bell,
  Box,
  Clock,
  Container,
  Cpu,
  Database,
  Globe,
  HardDrive,
  KeyRound,
  Layers,
  Lock,
  Mail,
  Network,
  Package,
  Server,
  ShieldCheck,
  Users,
  Webhook,
  type LucideIcon,
} from "lucide-react";
import {
  NODE_HEIGHT,
  NODE_WIDTH,
  type DiagramLayout,
  type IconKey,
} from "../../lib/proposal";
import styles from "./diagram.module.css";

const ICONS: Record<IconKey, LucideIcon> = {
  globe: Globe,
  shield: ShieldCheck,
  lock: Lock,
  webhook: Webhook,
  network: Network,
  users: Users,
  server: Server,
  container: Container,
  cpu: Cpu,
  database: Database,
  layers: Layers,
  "hard-drive": HardDrive,
  clock: Clock,
  bell: Bell,
  key: KeyRound,
  activity: Activity,
  mail: Mail,
  package: Package,
  box: Box,
};

export function ArchitectureDiagram({ layout }: { layout: DiagramLayout }) {
  return (
    <div className={styles.viewport}>
      <div
        className={styles.canvas}
        style={{ width: layout.width, height: layout.height }}
        role="img"
        aria-label={`Diagrama da arquitetura: ${layout.nodes.map((node) => node.title).join(", ")}`}
      >
        {layout.vpc ? (
          <div
            className={styles.vpc}
            style={{
              left: layout.vpc.x,
              top: layout.vpc.y,
              width: layout.vpc.width,
              height: layout.vpc.height,
            }}
          >
            <span>{layout.vpc.label}</span>
          </div>
        ) : null}
        <svg
          className={styles.lines}
          width={layout.width}
          height={layout.height}
          aria-hidden="true"
        >
          {layout.paths.map((path, index) => (
            <path key={index} d={path} />
          ))}
        </svg>
        {layout.nodes.map((node) => {
          const Icon = ICONS[node.icon];
          return (
            <div
              key={node.id}
              className={styles.node}
              data-change={node.change}
              data-neutral={node.neutral || undefined}
              style={{
                left: node.x,
                top: node.y,
                width: NODE_WIDTH,
                height: NODE_HEIGHT,
              }}
            >
              <span className={styles.icon}>
                <Icon size={18} aria-hidden="true" />
              </span>
              <div className={styles.text}>
                <div className={styles.title}>{node.title}</div>
                <div className={styles.spec}>{node.spec}</div>
              </div>
              {node.change ? (
                <span className={styles.badge}>
                  {node.change === "new" ? "novo" : "alterado"}
                </span>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
