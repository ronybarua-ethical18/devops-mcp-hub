// Layout for every signed-in screen: the sidebar (fed from the data layer) beside the page content.
// Later, this is also where the signed-in session is checked before any screen renders.
import type { ReactNode } from "react";
import { Sidebar } from "@/components/sidebar";
import { getCurrentUser, getProject, listPendingApprovals } from "@/lib/data";

export default async function AppLayout({ children }: { children: ReactNode }) {
  const [user, project, pending] = await Promise.all([
    getCurrentUser(),
    getProject(),
    listPendingApprovals(),
  ]);
  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <Sidebar user={user} project={project} pendingCount={pending.length} />
      <main className="flex min-w-0 flex-1 flex-col gap-6 px-5 pt-7 pb-10 md:px-8">{children}</main>
    </div>
  );
}
