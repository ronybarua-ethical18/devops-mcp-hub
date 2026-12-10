// Which mock state the Assistant shows, read from ?state=: answer, empty, working or error.
// Anything unknown shows the answer; a repeated parameter uses its first value.
export type AssistantState = "answer" | "empty" | "working" | "error";

const STATES: readonly AssistantState[] = ["answer", "empty", "working", "error"];

export function parseAssistantState(value: string | string[] | undefined): AssistantState {
  const first = Array.isArray(value) ? value[0] : value;
  return STATES.find((s) => s === first) ?? "answer";
}
