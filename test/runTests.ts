import * as path from "path";
import { runTests } from "@vscode/test-electron";

function sanitizeLaunchEnv(): void {
	// When tests are started from inside VS Code, these inherited flags can cause
	// the downloaded test host to boot as plain Electron/Node instead of VS Code.
	delete process.env.ELECTRON_RUN_AS_NODE;
	delete process.env.VSCODE_CLI;
}

async function main(): Promise<void> {
	sanitizeLaunchEnv();

	const extensionDevelopmentPath = path.resolve(__dirname, "../../");
	const extensionTestsPath = path.resolve(__dirname, "./suite/index");
	// A minimal extension that contributes a non-text-backed custom editor, so the
	// suite can cover custom editors that do not keep a TextDocument open.
	const readonlyEditorFixturePath = path.resolve(__dirname, "../../test/fixtures/readonly-custom-editor");

	await runTests({
		extensionDevelopmentPath: [extensionDevelopmentPath, readonlyEditorFixturePath],
		extensionTestsPath,
	});
}

main().catch((err: unknown) => {
	console.error("Failed to run tests:", err);
	process.exit(1);
});
