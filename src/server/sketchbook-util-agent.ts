/*
**  SketchBook - Easy Concept Sketching
**  Copyright (c) 2026 Dr. Ralf S. Engelschall <rse@engelschall.com>
**  Licensed under Apache 2.0 <https://spdx.org/licenses/Apache-2.0>
*/

import * as fs              from "node:fs"
import * as path            from "node:path"

import { execa }            from "execa"
import which                from "which"

import type { AgentEffort } from "../common/sketchbook-common.js"

/*  the supported agent tools (CLIs of the AI agents)  */
export const AGENT_TOOLS = [ "claude", "codex", "copilot" ] as const
export type AgentTool = typeof AGENT_TOOLS[number]

/*  an agent tool with its model and effort (each the default of the tool, if missing)  */
export type Agent = { tool: AgentTool, model?: string, effort?: AgentEffort }

/*  an image attached to the prompt (also stored under its file name in the working directory)  */
export type AgentImage = { file: string, data: Buffer }

/*  the per-tool headless invocation of a prompt with attached images inside a working directory,
    answered in a single reply, without any file writing and nothing prompted for: Claude gets the
    images inline in a "stream-json" message and runs without any tools, Codex and Copilot attach
    the image files and may only read the files of this directory, but never any ".env" file, and
    all of them run without the customizations of the user (instructions, plugins, hooks, MCP
    servers, sessions) and Codex also without its built-in apps, browser, and computer use, which
    only cost tokens and time and open a prompt injection, and with the model and effort, if any  */
const toolArgs: Record<AgentTool, (prompt: string, images: AgentImage[], agent: Agent) => {
    args: string[], input?: string, reply: (stdout: string, dir: string) => Promise<string>
}> = {
    claude: (prompt, images, agent) => ({
        args: [
            "-p",
            ...(agent.model  !== undefined ? [ "--model",  agent.model  ] : []),
            ...(agent.effort !== undefined ? [ "--effort", agent.effort ] : []),
            "--restricted",
            "--safe-mode",
            "--strict-mcp-config",
            "--disable-slash-commands",
            "--no-session-persistence",
            "--permission-prompts", "none",
            "--tools", "",
            "--system-prompt", "You answer the prompt of the user with the requested content alone.",
            "--input-format", "stream-json",
            "--output-format", "stream-json",
            "--verbose"
        ],
        input: JSON.stringify({ type: "user", message: { role: "user", content: [
            ...images.flatMap((image) => [
                { type: "text", text: `"${image.file}":` },
                { type: "image", source: { type: "base64", media_type: "image/png", data: image.data.toString("base64") } }
            ]),
            { type: "text", text: prompt }
        ] } }) + "\n",
        reply: async (stdout) => {
            const result = stdout.split("\n").map((line) => {
                try {
                    return JSON.parse(line) as { type?: string, is_error?: boolean, result?: string }
                }
                catch (_err: unknown) {
                    return null
                }
            }).find((msg) => msg?.type === "result")
            if (!result || result.is_error || typeof result.result !== "string")
                throw new Error(`agent "claude" failed: ${result?.result ?? "no result"}`)
            return result.result
        }
    }),
    codex: (prompt, images, agent) => ({
        args: [
            "exec",
            ...(agent.model  !== undefined ? [ "--model", agent.model ] : []),
            ...(agent.effort !== undefined ? [ "-c", `model_reasoning_effort="${agent.effort}"` ] : []),
            "--skip-git-repo-check",
            "--ephemeral",
            "--ignore-user-config",
            "--ignore-rules",
            ...[ "apps", "plugins", "hooks", "browser_use", "computer_use" ].flatMap((feature) => [ "--disable", feature ]),
            "-c", "default_permissions=\"sketchbook\"",
            "-c", "permissions.sketchbook.filesystem={\":minimal\"=\"read\",\":workspace_roots\"=" +
                "{\".\"=\"read\",\"**/.env\"=\"deny\",\"**/.env.*\"=\"deny\"}}",
            "--color", "never",
            ...images.flatMap((image) => [ "--image", image.file ]),
            "--output-last-message", "reply.txt",
            "-"
        ],
        input: prompt,
        reply: async (_stdout, dir) => fs.promises.readFile(path.join(dir, "reply.txt"), "utf8")
    }),
    copilot: (prompt, images, agent) => ({
        args: [
            ...(agent.model  !== undefined ? [ `--model=${agent.model}` ] : []),
            ...(agent.effort !== undefined ? [ `--reasoning-effort=${agent.effort}` ] : []),
            "--deny-tool=write",
            "--deny-tool=shell",
            "--deny-tool=read(.env)",
            "--deny-tool=read(.env.*)",
            "--disallow-temp-dir",
            "--no-ask-user",
            "--no-custom-instructions",
            "--disable-builtin-mcps",
            "--no-color",
            "--silent",
            ...images.flatMap((image) => [ "--attachment", image.file ])
        ],
        input: prompt,
        reply: async (stdout) => stdout
    })
}

/*  determine whether an agent tool is available in the "$PATH"  */
export const agentAvailable = async (tool: AgentTool): Promise<boolean> =>
    (await which(tool, { nothrow: true })) !== null

/*  run an agent tool (with its model and effort) headless on a prompt inside a working directory,
    with the images of the directory to attach, up to a timeout (in milliseconds) or the abort of
    a signal, and return its reply  */
export const runAgent = async (agent: Agent, prompt: string, dir: string, images: AgentImage[],
    timeout: number, signal?: AbortSignal): Promise<string> => {
    const tool = agent.tool
    const { args, input, reply } = toolArgs[tool](prompt, images, agent)
    const result = await execa(tool, args, { cwd: dir, ...(input !== undefined ? { input } : { stdin: "ignore" as const }),
        timeout, cancelSignal: signal, reject: false, all: true })
    if (result.isCanceled)
        throw new Error("generation cancelled")
    if (result.timedOut)
        throw new Error(`agent "${tool}" timed out`)
    if (result.failed)
        throw new Error(`agent "${tool}" failed: ${(result.all ?? "").trim().split("\n").slice(-3).join(" ") || result.shortMessage}`)
    return reply(result.stdout, dir)
}

