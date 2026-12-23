# fff-editor

An agent that fills in PDF forms from the documents you give it, and records why it filled each field the way it did. It is written in TypeScript on [deepagents](https://github.com/langchain-ai/deepagentsjs).

## Setup

You need [Docker](https://www.docker.com), and a `.env` file with these:

- `OPENROUTER_API_KEY`
- Optional: `OPENROUTER_MODEL` as `provider/model`, for a model that supports tool calling. Without it, the agent uses `openai/gpt-6.1-terra`
- `REDUCTO_API_KEY`, for reading PDFs with [Reducto](https://studio.reducto.ai)
- Optional: the `LANGSMITH_*` variables for tracing, and `LANGSMITH_READ`, a key that may read runs, for cost and time in the evals. To skip setting these up, copy them from [this Doppler link](https://share.doppler.com/s/cg4e3gs6arvnc116f85gekgmdwpygthm5rqostiq#rwwgisX24lA2waTSdpi3xOgQdThtuWpdZ7HdPG6jgdqcZ0IwtYiPW1cT9aCpUlC2) into `.env`

Put the blank forms and the source documents in `workspace/`, for example in `workspace/forms` and `workspace/context`.

## Run it

Start the database and the agent's server, then open the chat:

```bash
docker compose --profile server up --detach
docker compose run --rm tui
```

Type a message, such as `Fill in /forms/G-1145.pdf using the documents in /context`. The agent sees `workspace/` as `/`. It saves each filled form in `workspace/outputs/`, under the form's file name, with a notes file next to it that says what it entered in every field and why, or why it left the field blank.

To look at the results, start the viewer and open http://127.0.0.1:8788. It shows the PDF on the left and the notes for each field on the right.

```bash
docker compose --profile viewer up --detach
```

### Sandboxed sessions

A session is one conversation in a container of its own. It works on a copy of the folder you give it, cannot change anything on your computer, and cannot see another session's files. Each time the agent finishes replying, what it saved in `outputs/` is copied back into the folder, so the session does not have to end for you to get the filled forms.

```bash
./session.sh workspaces/1
```

## Evals

The evals compare filled forms with correct ones, field by field. They do not run the agent: have it fill the forms first. Put the correct PDFs in `evals/expected/`, under the same file names as the blank forms.

```bash
docker compose run --rm eval bun run eval:usage
docker compose run --rm eval
docker compose run --rm eval bun run eval:graph
```

The first reads what the forms cost and how long they took from LangSmith, and can be skipped. The second compares `workspace/outputs` with `evals/expected`, and writes a report next to the outputs. The third draws it as `report.png`.

A field counts only if its value is exactly the expected one. The report gives precision, recall and F1 for each model, and what happened to its fields: correct, wrong, missing, or filled where the correct form is blank.

This is the report for one case of 11 forms and 10 source documents, filled once by each of five models:

![Scores, fields by outcome, accuracy against cost, and F1 by form, for five models](report.png)

These forms were filled by an earlier version, in which a second model reviewed every answer and left out the ones it doubted. That review has since been removed.

## How it is built

![A message goes to the main agent, which splits the form into sections for subagents. Each answer is checked before it is saved to the PDF.](architecture.png)

- **The agent** is in `src/`. A main agent takes your message. To fill a form, it splits the form into sections and starts a subagent for each one. Every answer must quote a real source, and code checks the quote before the answer is written to the PDF.
- **The server** takes a message and answers with what happens, line by line. The chat, in `tui.ts`, is one file that talks to it.
- **Threads** are saved in Postgres after every step, with LangGraph's checkpointer, so an interrupted turn is finished by the next message.
- **The viewer**, in `viewer/`, is a small local web page.
- **The evals**, in `evals/`, are a scorer, a script that reads usage from LangSmith, and a script that draws the report.
- **`skills/`** holds the agent's guidance for working with PDFs, and the script that reads and writes a PDF's fields.

## What the agent can access

Its file tools reach only `workspace/` and `skills/`. It can also run shell commands, which do not get your API keys. In a container, those commands can reach only what the container holds. On macOS without a container, they are blocked from the rest of your home folder. On other systems without a container, there is no such limit.
