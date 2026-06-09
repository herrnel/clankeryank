import type { ExtensionAPI, ExtensionContext, ExecResult} from "@earendil-works/pi-coding-agent";
// import { Type } from "typebox";

type HttpServerResolution = {ok: true; url: string} | { ok: false; error: string };
type Block = {
	id: number, 
	file_path: string,
	line_start: number, 
	line_end: number, 
	text: string
}

type State = {
	sinceId: number, 
	blocks:  Map<string, Block>, 
	pollId?: ReturnType<typeof setInterval>
}

const REGISTERED_URLS = ["http://127.0.0.1:3000"]

const LANG_BY_EXT: Record<string, string> = {
	rs: "rust",
	ts: "typescript",
	tsx: "tsx",
	js: "javascript",
	jsx: "jsx",
	py: "python",
	go: "go",
	java: "java",
	c: "c",
	h: "c",
	cpp: "cpp",
	hpp: "cpp",
	cs: "csharp",
	rb: "ruby",
	php: "php",
	sh: "bash",
	bash: "bash",
	zsh: "bash",
	lua: "lua",
	vim: "vim",
	md: "markdown",
	json: "json",
	yaml: "yaml",
	yml: "yaml",
	toml: "toml",
	html: "html",
	css: "css",
	sql: "sql",
};


async function resolveHttpServer(pi: ExtensionAPI, ctx: ExtensionContext ): Promise<HttpServerResolution> {
	for (const url of REGISTERED_URLS) {
		const pingEndpoint = `${url}/ping`;
		const result: ExecResult = await pi.exec("curl", [pingEndpoint, "--fail"], {});
		ctx.ui.notify(result.stdout, "info");
		ctx.ui.notify(result.stderr, "error");
		ctx.ui.notify(`${result.code}`, "info");
		ctx.ui.notify(`${result.killed}`, "error");

		if (result.code === 0 && result.stdout.trim() === "ok") {
			return {ok: true, url};
		}
	}
	
	return {ok: false, error: "unable to ping from any of the REGISTERED_URLS"};
}

async function pollServer(pi: ExtensionAPI, ctx: ExtensionContext,  url: string, state: State){
	try { 
		const getContextUrl = url + "/get-context?since=" + state.sinceId;
		const response = await pi.exec("curl", [getContextUrl, "--fail"]);
		const blocks: Block[] = JSON.parse(response.stdout);
		if (blocks.length > 0) {
			state.sinceId = Math.max(...blocks.map((b: Block) => b.id));	
			let blockString = blocks.map((b: Block) => {
				// let filename = b.file_path.split(/[/\\]/).pop()
				let tokenString = `[+ ${b.file_path}:${b.line_start}-${b.line_end}]`
				state.blocks.set(tokenString, b);
				return tokenString	
			})

			const tokens = blockString.join(" ")
			ctx.ui.setEditorText((ctx.ui.getEditorText() ?? "") + " " + tokens);
			ctx.ui.notify(`Clanker Yanked! ${blockString.join()}`, "info")
		}
	} catch (e) {
		ctx.ui.notify(`poll error: ${String(e)}`, "error");
	}
}

async function clearServer(pi: ExtensionAPI, ctx: ExtensionContext,  url: string) {
	try {
		const clearContexUrl = url + "/clear-context"
		await pi.exec("curl", ["-X", "DELETE", clearContexUrl, "--fail"]);
	} catch (e) {
		ctx.ui.notify(`clear server error: ${String(e)}`, "error");
	}
}

function formatBlock(block: Block): string {
	let tokenString = `[+ ${block.file_path}:${block.line_start}-${block.line_end}]`
	return `${tokenString}
\`\`\`${inferLang(block.file_path)}
${block.text}
\`\`\`
`
}

function inferLang(filePath: string): string {
	const ext = filePath.split(".").pop()?.toLowerCase() ?? "";
	return LANG_BY_EXT[ext] ?? "";
}

export default function (pi: ExtensionAPI) {

	// Okay lets first check that the http server is running at session start
	pi.on("session_start", async (_event, ctx) => {
		let resolvedHttpServer: HttpServerResolution;
			
		resolvedHttpServer = await resolveHttpServer(pi, ctx); // This should try to check all of the registered local ip's that the server could be running
		if (!resolvedHttpServer.ok) {
			ctx.ui.notify(resolvedHttpServer.error, "error");
			return;
		}

		ctx.ui.notify("connected to server", "info");
		const { url } = resolvedHttpServer;	
		
		// Initialize our state
		let state: State = {
			sinceId: 0,
			blocks: new Map<string, Block>()
		}
 
		// Remove any past context
		await clearServer(pi, ctx, url)
		

		// After checking that the server is running we can create an interval that hits the same endpoint get_context
		state.pollId = setInterval(async () => {
			await pollServer(pi, ctx, url, state)
		}
		, 1000); 

		// When the user sends a prompt, expand the tokens and clear the local and server context using the /clear-context endpoint
		pi.on("input", async (event, ctx) => {
			if (event.source === "extension") return { action: "continue" }

			// Expand the tokens 
			const TOKEN_RE = /\[\+ [^\]]+:\d+-\d+\]/g;
			const expanded = event.text.replace(TOKEN_RE, (match) => {
				const block = state.blocks.get(match);
				if (!block) return match;
				return formatBlock(block)
			})

			ctx.ui.notify(`${expanded}`)

			// Clear local and server state.
			void clearServer(pi, ctx, url)
			state.sinceId = 0;
			state.blocks.clear();

			return { action: "continue"};
		})
		

		// Then on session end we should make sure the clear the interval 
		pi.on("session_shutdown", async (_event, ctx) => {
			clearInterval(state.pollId);
		})
	});

}


// Next step is to determine the shape of the state. Then we want to move all of the other hanlders in the sesssion_start so taht they can have access to the state. 
// I need to decide how to keep track of the token based on its design. I wonder if its possible to store the token as a hash and use it to retrieve the block. 
// Before expanding the tokens I want to first test out that the clearing work properly.
