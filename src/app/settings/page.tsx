import { AppShell } from "@/components/shell/app-shell";
import { SettingsPageContent } from "./settings-page";

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ section?: string }>;
}) {
  const { section } = await searchParams;
  return (
    <AppShell title="设置">
      <SettingsPageContent initialSection={section} />
    </AppShell>
  );
}
