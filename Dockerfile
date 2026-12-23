# The agent's server, the terminal chat, and the viewer of filled forms.
FROM oven/bun:1.3.2 AS server

WORKDIR /app
RUN apt-get update \
  && apt-get install -y --no-install-recommends python3 python3-venv \
  && rm -rf /var/lib/apt/lists/*

COPY requirements.txt ./
RUN python3 -m venv .venv && .venv/bin/pip install --no-cache-dir -r requirements.txt

COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

COPY tsconfig.json tui.ts ./
COPY src src
COPY skills skills
COPY viewer viewer

# Inside a container, 127.0.0.1 would not be reachable from the computer it runs on.
ENV HOST=0.0.0.0
EXPOSE 8787 8788
CMD ["bun", "src/server.ts"]

# The evals. Their scripts and PDFs are not copied: compose.yaml mounts evals/ instead.
FROM server AS eval

COPY evals/requirements.txt evals/requirements.txt
RUN .venv/bin/pip install --no-cache-dir -r evals/requirements.txt

CMD ["bun", "run", "eval"]
