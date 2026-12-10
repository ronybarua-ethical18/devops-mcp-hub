// Turns the workspace name typed on the first-sign-in page into its Workspace ID:
// lower case, each run of other characters becomes one "-", no "-" at either end, at most 40 characters.

const MAX_LENGTH = 40;

export function workspaceIdFrom(name: string): string {
  const id = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return id.slice(0, MAX_LENGTH).replace(/-+$/, "");
}
