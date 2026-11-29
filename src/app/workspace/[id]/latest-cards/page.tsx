import { notFound } from "next/navigation";
import Image from "next/image";
import { LeafCardTile } from "@/components/LeafCardTile";
import { WorkspaceSidebar } from "@/components/WorkspaceSidebar";
import { WorkspaceViewNav } from "@/components/WorkspaceViewNav";
import { AuthControls } from "@/components/AuthControls";
import { getAuthUserId } from "@/lib/auth";
import { getLeafCardsByWorkspace } from "@/lib/latestCards";
import { workspaceIdParamSchema } from "@/lib/validations";
import { getWorkspaceById } from "@/lib/workspaces";

interface LatestCardsPageProps {
  params: Promise<{ id?: string }>;
}

export default async function LatestCardsPage({ params }: LatestCardsPageProps) {
  const userId = await getAuthUserId();
  if (!userId) {
    notFound();
  }

  const { id } = await params;
  const parsedId = workspaceIdParamSchema.safeParse(id);

  if (!parsedId.success) {
    notFound();
  }

  const workspace = await getWorkspaceById(parsedId.data, userId);

  if (!workspace) {
    notFound();
  }

  const leafCards = await getLeafCardsByWorkspace(workspace.id, userId);

  return (
    <main className="flex min-h-screen bg-background">
      <WorkspaceSidebar currentWorkspaceId={workspace.id} />

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-40 border-b border-border/40 bg-background">
          <div className="mx-auto flex max-w-screen-2xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6">
            <div className="flex items-center gap-3">
              <Image
                src="/img/logo/continuum-logo-light.svg"
                alt="Continuum"
                width={130}
                height={28}
                className="block h-7 w-auto dark:hidden"
                unoptimized
              />
              <Image
                src="/img/logo/continuum-logo-dark.svg"
                alt="Continuum"
                width={130}
                height={28}
                className="hidden h-7 w-auto dark:block"
                unoptimized
              />
            </div>
            <div className="flex min-w-0 items-center gap-3">
              <p className="truncate text-sm text-muted" title={workspace.name}>
                {workspace.name}
              </p>
              <AuthControls />
            </div>
          </div>
        </header>

        <section className="mx-auto w-full max-w-screen-2xl px-4 py-6 sm:px-6" aria-labelledby="latest-cards-heading">
          <WorkspaceViewNav workspaceId={workspace.id} />

          <div className="mb-5">
            <h1 id="latest-cards-heading" className="text-xl font-semibold text-foreground">
              Leaf Cards
            </h1>
            <p className="mt-1 text-sm text-muted">
              All leaf cards per stream, ordered by stream position.
            </p>
          </div>

          {leafCards.length === 0 ? (
            <div className="rounded-xl border border-border/50 bg-card/50 p-8 text-center">
              <h2 className="text-base font-semibold text-foreground">No leaf cards yet</h2>
              <p className="mt-2 text-sm text-muted">
                This workspace has no streams with cards. Add a card in any stream to populate this view.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              {leafCards.map((item) => (
                <LeafCardTile key={item.card.id} item={item} />
              ))}
            </div>
          )}
        </section>
      </div>
    </main>
  );
}