// Test-only extension: a CustomReadonlyEditorProvider that never opens a
// TextDocument, mirroring third-party Markdown editors with their own model.
const vscode = require("vscode");

function activate(context) {
	context.subscriptions.push(
		vscode.window.registerCustomEditorProvider("markdownWordCountTest.readonlyEditor", {
			openCustomDocument(uri) {
				return { uri, dispose() {} };
			},
			resolveCustomEditor(_document, panel) {
				panel.webview.html = "<!doctype html><p>Read-only test editor</p>";
			},
		}),
	);
}

module.exports = { activate };
