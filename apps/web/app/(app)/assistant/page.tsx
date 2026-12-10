// Assistant screen: reads the demo investigation and ?state= on the server, then hands both to the
// interactive AssistantView. ?state= is read inside <Suspense>, as Cache Components requires.
import { Suspense } from "react";
import { AssistantView } from "@/components/assistant-view";
import { getAssistantDemo, getProject } from "@/lib/data";
import { parseAssistantState } from "@/lib/assistant-state";

type SearchParams = Promise<{ state?: string | string[] }>;

async function AssistantScreen({ searchParams }: { searchParams: SearchParams }) {
  const [demo, project, { state }] = await Promise.all([
    getAssistantDemo(),
    getProject(),
    searchParams,
  ]);
  return (
    <AssistantView
      demo={demo}
      projectName={project.name}
      initialState={parseAssistantState(state)}
      showStateSwitch={process.env.NODE_ENV !== "production"}
    />
  );
}

export default function AssistantPage({ searchParams }: { searchParams: SearchParams }) {
  return (
    <Suspense fallback={<div className="glass h-64 rounded-[14px]" aria-busy="true" />}>
      <AssistantScreen searchParams={searchParams} />
    </Suspense>
  );
}
