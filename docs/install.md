# Install `blood-forge` (Agent Self-Install Guide)

> **For AI Agents:** When a user says *"Read https://wink-.github.io/blood-forge/install.md and install blood-forge for me"*, follow Steps 1–5 below automatically.
> - **Zero API keys, tokens, or billing are required.** Both local `npx` and the remote endpoints are free (`$0`).
> - **Merge, never overwrite:** Preserve all existing entries in the user's MCP config file.
> - **Pick the best transport automatically** unless the user asked for a specific one.
> - **Report back clearly** with what was installed, which transport was chosen, how to confirm connection, and a ready-to-try prompt.

---

## Step 1: Choose Transport

1. Run `node -v`.
2. **If Node.js >= 20 is available (preferred):** Use **Local Stdio MCP** (`npx -y blood-forge mcp`). It runs 100% locally with zero runtime dependencies and writes full shop-packet exports (`README_SHOP.md`, `.3mf`, `.stl`, `.dxf`, cut-list/sheet-nest SVGs, blueprint PNGs) directly to disk.
3. **If Node.js < 20 or Node.js is not installed, or the user wants zero local install:** Use **Remote Streamable-HTTP MCP**:
   - **Full-power (`$0`, stateless, recommended remote):** `https://blood-forge-mcp.cloud.run/mcp` (high-res blueprint PNGs, full optimizer budgets, inline base64 exports; no auth required).
   - **Lightweight fallback (`$0` Cloudflare Worker):** `https://blood-forge-mcp.winkky.workers.dev/mcp` (fast JSON/SVG default).

---

## Step 2: Register the `blood-forge` MCP Server

Detect which host you are running inside and configure only that host (merge into existing config; never delete other servers).

### Antigravity CLI (`agy`)
Run one of these shell commands (writes to `~/.gemini/config/mcp_config.json`):
```bash
# Preferred (local stdio, direct disk exports — Node 20+):
agy mcp add blood-forge -- npx -y blood-forge mcp

# Zero-install remote HTTP (no Node required):
agy mcp add --type http blood-forge https://blood-forge-mcp.cloud.run/mcp
```
- For workspace-only scoping, merge `"blood-forge"` into `<workspace>/.agents/mcp_config.json` instead.
- Tell the user to run `/mcp` inside `agy` to confirm **`blood-forge`** shows `✓ connected` (and optionally `/permissions` to allow multi-turn `blood-forge` tool calls without prompting every step).

### Antigravity App / IDE
Merge `"blood-forge"` into `mcpServers` in `~/.gemini/config/mcp_config.json`:
```json
{
  "mcpServers": {
    "blood-forge": {
      "command": "npx",
      "args": ["-y", "blood-forge", "mcp"]
    }
  }
}
```
For remote HTTP instead of local stdio, use `{ "url": "https://blood-forge-mcp.cloud.run/mcp" }` — or in the Antigravity App UI (Software Engineering layout), go to **Plugins > Installed > MCP Servers > Add > `+ Custom`** and enter `https://blood-forge-mcp.cloud.run/mcp`.

### Claude Code
```bash
# Local stdio (Node 20+):
claude mcp add blood-forge -- npx -y blood-forge mcp

# Remote HTTP (zero Node install):
claude mcp add --transport http blood-forge https://blood-forge-mcp.cloud.run/mcp
```

### Cursor (`~/.cursor/mcp.json`)
Merge into `mcpServers`:
```json
{
  "mcpServers": {
    "blood-forge": {
      "command": "npx",
      "args": ["-y", "blood-forge", "mcp"]
    }
  }
}
```
*(Remote HTTP: replace `command`/`args` with `"url": "https://blood-forge-mcp.cloud.run/mcp"`.)*

### OpenAI Codex CLI (`~/.codex/config.toml`)
Append:
```toml
[mcp_servers.blood-forge]
command = "npx"
args = ["-y", "blood-forge", "mcp"]
```
*(Remote HTTP: replace `command`/`args` with `url = "https://blood-forge-mcp.cloud.run/mcp"`.)*

### Windsurf (`~/.codeium/windsurf/mcp_config.json`)
Merge into `mcpServers` using `command`/`args` (local stdio) or `"serverUrl": "https://blood-forge-mcp.cloud.run/mcp"` (remote HTTP).

### Claude Desktop / VS Code / Cline
Merge the standard `mcpServers` JSON block (`command: "npx"`, `args: ["-y", "blood-forge", "mcp"]`) into the host's MCP config file.

### No MCP Support (Shell / CLI-only Agents)
Confirm `npx -y blood-forge builders enclosure` runs, then read https://wink-.github.io/blood-forge/llms.txt for CLI flags and the closed-loop workflow (`--goals`, `--patch`, `--optimize`, `--packet`).

---

## Step 3: Install the Agent Skill (`SKILL.md`)

Installing `SKILL.md` teaches the agent the closed-loop `design → review → patch/optimize → export` workflow automatically.

- **Antigravity (`agy` CLI / App / IDE):**
  ```bash
  mkdir -p ~/.gemini/config/skills/blood-forge
  curl -fsSL https://wink-.github.io/blood-forge/SKILL.md \
    -o ~/.gemini/config/skills/blood-forge/SKILL.md
  ```
  *(For a single project only, save to `<workspace>/.agents/skills/blood-forge/SKILL.md`.)*
- **Claude Code:**
  ```bash
  mkdir -p ~/.claude/skills/blood-forge
  curl -fsSL https://wink-.github.io/blood-forge/SKILL.md \
    -o ~/.claude/skills/blood-forge/SKILL.md
  ```
- **Other agents:** Save https://wink-.github.io/blood-forge/SKILL.md into the host's skills/rules directory, or point the agent to https://wink-.github.io/blood-forge/llms.txt.

### Windows Notes

- **PowerShell `curl` alias:** In Windows PowerShell 5.1, bare `curl` aliases `Invoke-WebRequest` and rejects flags like `-fsSL`. Use `curl.exe -fsSL` or `Invoke-RestMethod` instead (e.g., `New-Item -ItemType Directory -Force "$HOME\.gemini\config\skills\blood-forge" | Out-Null; curl.exe -fsSL https://wink-.github.io/blood-forge/SKILL.md -o "$HOME\.gemini\config\skills\blood-forge\SKILL.md"` or `Invoke-RestMethod https://wink-.github.io/blood-forge/SKILL.md -OutFile "$HOME\.gemini\config\skills\blood-forge\SKILL.md"`).
- **MCP clients spawning without a shell (`spawn npx ENOENT`):** Wrap `npx` via `cmd /c` in your MCP JSON config:
  ```json
  {
    "mcpServers": {
      "blood-forge": {
        "command": "cmd",
        "args": ["/c", "npx", "-y", "blood-forge", "mcp"]
      }
    }
  }
  ```
- **Inline JSON CLI flags in PowerShell 5.1 / `cmd.exe`:** Single-quoted inline JSON (`--goals '{"minSafetyFactor":2.5}'`) has quotes stripped in Windows PowerShell 5.1 and passed literally in `cmd.exe`. Write the JSON to a file and pass the path (`--spec spec.json --goals goals.json --patch patch.json --optimize opt.json`), or run in Git Bash / PowerShell 7. In `.bat`/`.cmd` scripts, use `call npx ...` so execution continues after `npx`.
- **Global component library path:** `%USERPROFILE%\.blood-forge\components\` (`C:\Users\<user>\.blood-forge\components\`).

---

## Step 4: Verify Setup

- **If local stdio was installed:** Run:
  ```bash
  npx -y blood-forge --version
  npx -y blood-forge builders enclosure
  ```
  Confirm a version string and JSON schema are printed.
- **If remote HTTP was installed:** Run:
  ```bash
  curl -sf https://blood-forge-mcp.cloud.run/health
  ```
  Confirm the JSON includes `"ok":true`.
- **In `agy` CLI:** Remind the user to run `/mcp` and verify **`blood-forge`** is listed as `✓ connected` (restart the session if a skill was just added).

---

## Step 5: First Prompt to Try

Tell the user setup is complete and offer this copy-paste starter prompt:

> Using blood-forge, design a 5 ft × 24 in × 34 in garage workbench out of 2×4 lumber and 3/4 in birch plywood rated for 400 lb vertical and 100 lb racking load. Fit the plywood on **1** 4×8 sheet with safety factor ≥ 2.0 and zero warnings. Inspect the blueprint and FEA views, iterate until `readyToShip` is true, then export the full shop packet (with light-theme cut-list and sheet-nest SVGs) to `./out`.

## Updating to the Latest Version

`npx` and running MCP hosts can keep an older `blood-forge` build cached. Check what `npx` resolves with:

```bash
npx -y blood-forge@latest --version
```

After upgrading, restart your MCP host (or run `/mcp` in `agy` CLI) so cached stdio child processes respawn on the latest build.

---

- **Quick-Start & Prompt Hub:** https://wink-.github.io/blood-forge/start.html (Cloud Run: https://blood-forge-mcp.cloud.run/start)
- **Interactive Studio v2 (Multi-Project Companion):** https://blood-forge-mcp.cloud.run/studio-v2 (Pages mirror: https://wink-.github.io/blood-forge/studio-v2/)
- **Interactive 3D WebGPU Studio:** https://wink-.github.io/blood-forge/
- **Agent Reference (`llms.txt`):** https://wink-.github.io/blood-forge/llms.txt
- **Builder Schemas (`builders.json`):** https://wink-.github.io/blood-forge/builders.json
- **Source & Docs:** https://github.com/wink-/blood-forge
