/** A terminal chat with the agent's server. Start the server, then: bun tui.ts */
const API_URL = process.env.API_URL ?? "http://127.0.0.1:8787";
const dim = (text: string) => `\x1b[2m${text}\x1b[0m`;

type Event =
  | { type: "thread"; id: string }
  | { type: "tool"; name: string }
  | { type: "section"; title: string; status: string; error?: string }
  | { type: "text"; text: string }
  | { type: "error"; message: string };

let thread: string | undefined;
let midLine = false;
// Notes go on their own lines, between the parts of the reply.
const note = (text: string) => {
  process.stdout.write(`${midLine ? "\n" : ""}${dim(text)}\n`);
  midLine = false;
};

function show(event: Event) {
  if (event.type === "thread") thread = event.id;
  else if (event.type === "tool") note(`[${event.name}]`);
  else if (event.type === "section") note(`  ${event.status}: ${event.title}${event.error ? ` (${event.error})` : ""}`);
  else if (event.type === "error") note(`Error: ${event.message}`);
  else {
    process.stdout.write(event.text);
    midLine = !event.text.endsWith("\n");
  }
}

async function send(message: string) {
  const response = await fetch(API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ message, thread }),
  });
  let rest = "";
  for await (const chunk of response.body!.pipeThrough(new TextDecoderStream())) {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop()!;
    for (const line of lines) if (line) show(JSON.parse(line) as Event);
  }
  if (midLine) process.stdout.write("\n");
  midLine = false;
}

process.stdout.write(`${dim(`Agent at ${API_URL}. Ctrl+C to leave.`)}\n> `);
for await (const line of console) {
  if (line.trim()) await send(line.trim()).catch((error) => note(`Error: ${error.message}. Is the server running?`));
  process.stdout.write("\n> ");
}
