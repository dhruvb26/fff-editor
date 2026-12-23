/**
 * Shows the forms in workspace/outputs: the PDF on the left, and the notes the agent saved for each
 * field on the right.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";

const PORT = Number(process.env.PORT ?? 8788);
const folder = join(import.meta.dirname, "..", "workspace", "outputs");

Bun.serve({
  port: PORT,
  hostname: process.env.HOST ?? "127.0.0.1",
  fetch(request) {
    const url = new URL(request.url);
    const path = url.searchParams.get("path") ?? "";
    if (url.pathname === "/pdfs") return Response.json(readdirSync(folder).filter((name) => name.endsWith(".pdf")).sort());
    if (url.pathname === "/pdf") return new Response(Bun.file(join(folder, path)));
    if (url.pathname === "/notes") return new Response(Bun.file(join(folder, path.replace(/\.pdf$/, ".notes.json"))));
    return new Response(Bun.file(join(import.meta.dirname, "index.html")));
  },
});

console.log(`Showing workspace/outputs at http://127.0.0.1:${PORT}`);
