import { AppShell } from "../../../components/app-shell";
import { NewProjectWizard } from "../../../components/new-project-wizard";

export const metadata = { title: "Novo projeto" };

export default function NewProjectPage() {
  return (
    <AppShell>
      <NewProjectWizard />
    </AppShell>
  );
}
