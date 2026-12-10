// What every write control gets back from its server action: ok with a message to show,
// or not ok with a message saying what to fix. Screens show the message as it is.
export type ActionResult = { ok: true; message: string } | { ok: false; message: string };
