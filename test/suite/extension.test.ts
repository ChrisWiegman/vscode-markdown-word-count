import * as assert from "assert";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import * as sinon from "sinon";
import * as vscode from "vscode";
import type { ExtensionApi } from "../../src/extension";

const EXTENSION_ID = "chriswiegman.cw-markdown-word-count";
const COMMAND_ID = "markdownWordCount.showDetails";
const MARKDOWN_EDITOR_VIEW_TYPE = "vscode.markdown.editor";
const MARKDOWN_PREVIEW_VIEW_TYPE = "vscode.markdown.preview.editor";
// Contributed by test/fixtures/readonly-custom-editor.
const READONLY_FIXTURE_VIEW_TYPE = "markdownWordCountTest.readonlyEditor";

suite("Extension", () => {
	let ext: vscode.Extension<ExtensionApi>;
	let sandbox: sinon.SinonSandbox;

	suiteSetup(async () => {
		const found = vscode.extensions.getExtension<ExtensionApi>(EXTENSION_ID);
		assert.ok(found, `Extension ${EXTENSION_ID} not found`);
		await found.activate();
		ext = found;
	});

	setup(() => {
		sandbox = sinon.createSandbox();
	});

	teardown(() => {
		sandbox.restore();
	});

	test("activates", () => {
		assert.strictEqual(ext.isActive, true);
	});

	test("registers the showDetails command", async () => {
		const commands = await vscode.commands.getCommands(true);
		assert.ok(commands.includes(COMMAND_ID));
	});

	test("counts for other extensions like the status bar does", () => {
		const text = "---\ntitle: Not counted\nend-word-count: STOP\n---\nThree **bold** words.\n\nSTOP Nothing here.\n";
		assert.strictEqual(ext.exports.version, 1);
		assert.strictEqual(ext.exports.countWords(text), 3);
	});

	suite("status bar item properties", () => {
		test("is left-aligned", () => {
			assert.strictEqual(ext.exports.statusBarItem.alignment, vscode.StatusBarAlignment.Left);
		});

		test("has lowest left-side priority", () => {
			assert.strictEqual(ext.exports.statusBarItem.priority, 0);
		});

		test("is bound to the showDetails command", () => {
			assert.strictEqual(ext.exports.statusBarItem.command, COMMAND_ID);
		});
	});

	suite("with an active markdown editor", () => {
		let doc: vscode.TextDocument;

		setup(async () => {
			doc = await vscode.workspace.openTextDocument({
				content: "Hello world foo bar",
				language: "markdown",
			});
			await vscode.window.showTextDocument(doc);
			await new Promise((resolve) => setTimeout(resolve, 100));
		});

		teardown(async () => {
			await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
		});

		test("status bar displays word count", () => {
			assert.match(ext.exports.statusBarItem.text, /4 Words/);
		});

		test("status bar tooltip contains word and char counts", () => {
			const tooltip = String(ext.exports.statusBarItem.tooltip);
			assert.ok(tooltip.includes("4 words"), `Tooltip was: ${tooltip}`);
		});

		test("showDetails command shows correct content", async () => {
			const stub = sandbox.stub(vscode.window, "showInformationMessage").resolves(undefined);

			await Promise.resolve(vscode.commands.executeCommand(COMMAND_ID));

			assert.strictEqual(stub.callCount, 1);
			const message = String(stub.firstCall.args[0]);
			assert.ok(message.includes("4 words"), `Message was: ${message}`);
		});

		test("status bar displays selection word count after full count", async () => {
			const editor = vscode.window.activeTextEditor;
			assert.ok(editor);
			editor.selection = new vscode.Selection(0, 0, 0, 11);
			await new Promise((resolve) => setTimeout(resolve, 100));

			assert.match(ext.exports.statusBarItem.text, /4 \/ 2 Words/);
		});

		test("showDetails command includes selection count", async () => {
			const editor = vscode.window.activeTextEditor;
			assert.ok(editor);
			editor.selection = new vscode.Selection(0, 0, 0, 11);
			await new Promise((resolve) => setTimeout(resolve, 100));
			const stub = sandbox.stub(vscode.window, "showInformationMessage").resolves(undefined);

			await Promise.resolve(vscode.commands.executeCommand(COMMAND_ID));

			assert.strictEqual(stub.callCount, 1);
			const message = String(stub.firstCall.args[0]);
			assert.ok(message.includes("Content: 4 words"), `Message was: ${message}`);
			assert.ok(message.includes("Selection: 2 words"), `Message was: ${message}`);
		});

		test("status bar reverts to full count when selection is cleared", async () => {
			const editor = vscode.window.activeTextEditor;
			assert.ok(editor);
			editor.selection = new vscode.Selection(0, 0, 0, 11);
			await new Promise((resolve) => setTimeout(resolve, 150));
			editor.selection = new vscode.Selection(0, 0, 0, 0);
			await new Promise((resolve) => setTimeout(resolve, 150));

			assert.match(ext.exports.statusBarItem.text, /4 Words$/);
			assert.doesNotMatch(ext.exports.statusBarItem.text, /\//);
		});
	});

	suite("with an active markdown editor that has frontmatter", () => {
		let doc: vscode.TextDocument;

		setup(async () => {
			doc = await vscode.workspace.openTextDocument({
				content: "---\ntitle: My Post\n---\nHello world",
				language: "markdown",
			});
			await vscode.window.showTextDocument(doc);
			await new Promise((resolve) => setTimeout(resolve, 100));
		});

		teardown(async () => {
			await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
		});

		test("status bar shows only content word count, excluding frontmatter", () => {
			assert.match(ext.exports.statusBarItem.text, /2 Words/);
		});

		test("tooltip includes frontmatter field breakdown", () => {
			const tooltip = String(ext.exports.statusBarItem.tooltip);
			assert.ok(tooltip.includes("Frontmatter:"), `Tooltip was: ${tooltip}`);
			assert.ok(tooltip.includes("title:"), `Tooltip was: ${tooltip}`);
		});

		test("showDetails message includes frontmatter section", async () => {
			const stub = sandbox.stub(vscode.window, "showInformationMessage").resolves(undefined);

			await Promise.resolve(vscode.commands.executeCommand(COMMAND_ID));

			assert.strictEqual(stub.callCount, 1);
			const message = String(stub.firstCall.args[0]);
			assert.ok(message.includes("Frontmatter:"), `Message was: ${message}`);
			assert.ok(message.includes("title:"), `Message was: ${message}`);
			// Notifications collapse line breaks, so the message must not rely on them.
			assert.strictEqual(message, "Content: 2 words, 11 chars | Frontmatter: title: 2 words, 7 chars");
		});
	});

	suite("with a single word", () => {
		teardown(async () => {
			await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
		});

		test("uses singular units", async () => {
			const doc = await vscode.workspace.openTextDocument({ content: "a", language: "markdown" });
			await vscode.window.showTextDocument(doc);
			await new Promise((resolve) => setTimeout(resolve, 100));

			assert.match(ext.exports.statusBarItem.text, /1 Word$/);
			assert.strictEqual(ext.exports.statusBarItem.tooltip, "Content: 1 word, 1 char");
		});
	});

	suite("with frontmatter word count limits", () => {
		teardown(async () => {
			const config = vscode.workspace.getConfiguration("markdownWordCount");
			await config.update("minWordCount", undefined, vscode.ConfigurationTarget.Global);
			await config.update("maxWordCount", undefined, vscode.ConfigurationTarget.Global);
			await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
		});

		test("uses min-word-count frontmatter for below-min highlighting", async () => {
			const doc = await vscode.workspace.openTextDocument({
				content: "---\nmin-word-count: 10\n---\nHello world foo bar",
				language: "markdown",
			});
			await vscode.window.showTextDocument(doc);
			await new Promise((resolve) => setTimeout(resolve, 100));

			assert.strictEqual(ext.exports.statusBarItem.color, "#f44747");
		});

		test("uses max-word-count frontmatter for above-max highlighting", async () => {
			const doc = await vscode.workspace.openTextDocument({
				content: "---\nmax-word-count: 2\n---\nHello world foo bar",
				language: "markdown",
			});
			await vscode.window.showTextDocument(doc);
			await new Promise((resolve) => setTimeout(resolve, 100));

			assert.strictEqual(ext.exports.statusBarItem.color, "#f44747");
		});

		test("selection spanning frontmatter counts all selected words, not just content", async () => {
			const doc = await vscode.workspace.openTextDocument({
				content: "---\ntitle: hello\n---\nworld",
				language: "markdown",
			});
			await vscode.window.showTextDocument(doc);
			const editor = vscode.window.activeTextEditor;
			assert.ok(editor);
			const lastLine = doc.lineCount - 1;
			editor.selection = new vscode.Selection(0, 0, lastLine, doc.lineAt(lastLine).text.length);
			await new Promise((resolve) => setTimeout(resolve, 150));

			// Full doc has 1 content word; selection across the whole doc (including frontmatter)
			// should produce a higher selection count rather than re-applying frontmatter parsing.
			// The --- delimiters are not words.
			assert.match(ext.exports.statusBarItem.text, /1 \/ 3 Words/);
		});

		const limitCases: [name: string, frontmatter: string, color: string | undefined][] = [
			["an underscore in a TOML number", "+++\nmin-word-count = 1_000\n+++", "#f44747"],
			["a comma in a number", "---\nmin-word-count: 1,000\n---", "#f44747"],
			["a quoted number with a comment", "---\nmin-word-count: \"500\" # words\n---", "#f44747"],
			["a quoted key", "---\n\"min-word-count\": 500\n---", "#f44747"],
			["no limit in a value that is not a number", "---\nmin-word-count: 5 or more\n---", undefined],
		];

		for (const [name, frontmatter, color] of limitCases) {
			test(`reads ${name}`, async () => {
				const doc = await vscode.workspace.openTextDocument({
					content: `${frontmatter}\nHello world foo bar`,
					language: "markdown",
				});
				await vscode.window.showTextDocument(doc);
				await new Promise((resolve) => setTimeout(resolve, 100));

				assert.match(ext.exports.statusBarItem.text, /4 Words$/);
				assert.strictEqual(ext.exports.statusBarItem.color, color);
			});
		}

		test("a frontmatter limit of 0 disables the configured limit", async () => {
			const config = vscode.workspace.getConfiguration("markdownWordCount");
			await config.update("minWordCount", 10, vscode.ConfigurationTarget.Global);
			const doc = await vscode.workspace.openTextDocument({
				content: "---\nmin-word-count: 0\n---\nHello world foo bar",
				language: "markdown",
			});
			await vscode.window.showTextDocument(doc);
			await new Promise((resolve) => setTimeout(resolve, 100));

			assert.match(ext.exports.statusBarItem.text, /4 Words$/);
			assert.strictEqual(ext.exports.statusBarItem.color, undefined);
		});

		test("frontmatter limits override workspace settings", async () => {
			const doc = await vscode.workspace.openTextDocument({
				content: "---\nmin-word-count: 3\nmax-word-count: 10\n---\nHello world foo bar",
				language: "markdown",
			});
			await vscode.window.showTextDocument(doc);
			// Let any editor-change event still in flight from the previous test's
			// (async) closeActiveEditor teardown settle before we start asserting,
			// otherwise it can land after showTextDocument below and steal focus.
			await new Promise((resolve) => setTimeout(resolve, 100));

			const config = vscode.workspace.getConfiguration("markdownWordCount");
			await config.update("minWordCount", 10, vscode.ConfigurationTarget.Global);
			await config.update("maxWordCount", 20, vscode.ConfigurationTarget.Global);
			await vscode.window.showTextDocument(doc);
			await new Promise((resolve) => setTimeout(resolve, 100));

			assert.strictEqual(ext.exports.statusBarItem.color, "#89d185");
		});
	});

	suite("with frontmatter word count boundaries", () => {
		teardown(async () => {
			await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
		});

		test("status bar shows only words between configured boundary tags", async () => {
			const doc = await vscode.workspace.openTextDocument({
				content:
					"---\nbegin-word-count: <!-- START-COUNT -->\nend-word-count: <!-- END-COUNT -->\n---\nIgnored intro words\n<!-- START-COUNT -->\nCount these words\n<!-- END-COUNT -->\nIgnored outro words",
				language: "markdown",
			});
			await vscode.window.showTextDocument(doc);
			await new Promise((resolve) => setTimeout(resolve, 100));

			assert.match(ext.exports.statusBarItem.text, /3 Words/);
		});
	});

	suite("with a non-markdown editor", () => {
		setup(async () => {
			const doc = await vscode.workspace.openTextDocument({
				content: "Hello world",
				language: "plaintext",
			});
			await vscode.window.showTextDocument(doc);
			await new Promise((resolve) => setTimeout(resolve, 100));
		});

		teardown(async () => {
			await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
		});

		test("showDetails command does not show a message", async () => {
			const stub = sandbox.stub(vscode.window, "showInformationMessage").resolves(undefined);

			await Promise.resolve(vscode.commands.executeCommand(COMMAND_ID));

			assert.strictEqual(stub.callCount, 0);
		});
	});

	suite("with a markdown file open in a custom editor", () => {
		let tmpDir: string;

		async function writeTempFile(name: string, content: string): Promise<vscode.Uri> {
			const uri = vscode.Uri.file(path.join(tmpDir, name));
			await vscode.workspace.fs.writeFile(uri, Buffer.from(content, "utf8"));
			return uri;
		}

		async function openWith(uri: vscode.Uri, viewType: string): Promise<void> {
			await vscode.commands.executeCommand("vscode.openWith", uri, viewType);
			await new Promise((resolve) => setTimeout(resolve, 300));
		}

		function activeCustomInput(): vscode.TabInputCustom {
			const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;
			assert.ok(input instanceof vscode.TabInputCustom, "Expected a custom editor tab to be active");
			return input;
		}

		suiteSetup(() => {
			tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "markdown-word-count-"));
		});

		suiteTeardown(() => {
			fs.rmSync(tmpDir, { recursive: true, force: true });
		});

		teardown(async () => {
			await vscode.commands.executeCommand("workbench.action.closeAllEditors");
			await new Promise((resolve) => setTimeout(resolve, 100));
		});

		suite("built-in Markdown Editor", () => {
			test("status bar displays word count", async () => {
				const uri = await writeTempFile("editor-count.md", "Hello world foo bar");
				await openWith(uri, MARKDOWN_EDITOR_VIEW_TYPE);

				assert.strictEqual(activeCustomInput().viewType, MARKDOWN_EDITOR_VIEW_TYPE);
				assert.strictEqual(vscode.window.activeTextEditor, undefined);
				assert.match(ext.exports.statusBarItem.text, /4 Words$/);
			});

			test("status bar updates live as the document changes", async () => {
				const uri = await writeTempFile("editor-live.md", "Hello world foo bar");
				await openWith(uri, MARKDOWN_EDITOR_VIEW_TYPE);
				const doc = vscode.workspace.textDocuments.find((d) => d.uri.toString() === uri.toString());
				assert.ok(doc, "Expected the Markdown Editor to keep a TextDocument open");

				const edit = new vscode.WorkspaceEdit();
				edit.insert(uri, doc.positionAt(doc.getText().length), " baz qux");
				assert.ok(await vscode.workspace.applyEdit(edit));
				await doc.save();
				await new Promise((resolve) => setTimeout(resolve, 150));

				assert.match(ext.exports.statusBarItem.text, /6 Words$/);
			});

			test("showDetails command shows content count without a selection line", async () => {
				const uri = await writeTempFile("editor-details.md", "---\ntitle: My Post\n---\nHello world foo bar");
				await openWith(uri, MARKDOWN_EDITOR_VIEW_TYPE);
				const stub = sandbox.stub(vscode.window, "showInformationMessage").resolves(undefined);

				await Promise.resolve(vscode.commands.executeCommand(COMMAND_ID));

				assert.strictEqual(stub.callCount, 1);
				const message = String(stub.firstCall.args[0]);
				assert.ok(message.includes("Content: 4 words"), `Message was: ${message}`);
				assert.ok(message.includes("title:"), `Message was: ${message}`);
				assert.ok(!message.includes("Selection:"), `Message was: ${message}`);
			});

			test("applies frontmatter word count limits", async () => {
				const uri = await writeTempFile("editor-limits.md", "---\nmin-word-count: 10\n---\nHello world foo bar");
				await openWith(uri, MARKDOWN_EDITOR_VIEW_TYPE);

				assert.strictEqual(ext.exports.statusBarItem.color, "#f44747");
			});

			test("counts a .txt file opened in the Markdown Editor", async () => {
				const uri = await writeTempFile("editor-notes.txt", "One two three");
				await openWith(uri, MARKDOWN_EDITOR_VIEW_TYPE);

				assert.strictEqual(activeCustomInput().viewType, MARKDOWN_EDITOR_VIEW_TYPE);
				assert.match(ext.exports.statusBarItem.text, /3 Words$/);
			});

			test("stops counting when switching to a non-markdown text editor", async () => {
				const uri = await writeTempFile("editor-switch.md", "Hello world foo bar");
				await openWith(uri, MARKDOWN_EDITOR_VIEW_TYPE);
				const plain = await vscode.workspace.openTextDocument({ content: "Hello world", language: "plaintext" });
				await vscode.window.showTextDocument(plain);
				await new Promise((resolve) => setTimeout(resolve, 150));
				const stub = sandbox.stub(vscode.window, "showInformationMessage").resolves(undefined);

				await Promise.resolve(vscode.commands.executeCommand(COMMAND_ID));

				assert.strictEqual(stub.callCount, 0);
			});
		});

		suite("built-in Markdown Preview editor", () => {
			test("status bar displays word count", async () => {
				const uri = await writeTempFile("preview-count.md", "Hello world foo bar");
				await openWith(uri, MARKDOWN_PREVIEW_VIEW_TYPE);

				assert.strictEqual(activeCustomInput().viewType, MARKDOWN_PREVIEW_VIEW_TYPE);
				assert.match(ext.exports.statusBarItem.text, /4 Words$/);
			});
		});

		suite("custom editor without a TextDocument", () => {
			test("status bar displays word count loaded from the file", async () => {
				const uri = await writeTempFile("readonly-count.md", "Hello world foo bar");
				await openWith(uri, READONLY_FIXTURE_VIEW_TYPE);

				assert.strictEqual(activeCustomInput().viewType, READONLY_FIXTURE_VIEW_TYPE);
				assert.match(ext.exports.statusBarItem.text, /4 Words$/);
			});

			test("status bar displays word count when the file is open under a different casing", async function() {
				const uri = await writeTempFile("readonly-case.md", "Hello world foo bar");
				const otherUri = vscode.Uri.file(path.join(tmpDir, "READONLY-CASE.md"));

				if (!fs.existsSync(otherUri.fsPath)) {
					this.skip(); // The file system is case-sensitive
				}

				await vscode.window.showTextDocument(uri, { preview: false });
				const load = sandbox.spy(vscode.workspace, "openTextDocument");
				await openWith(otherUri, READONLY_FIXTURE_VIEW_TYPE);

				assert.match(ext.exports.statusBarItem.text, /4 Words$/);
				assert.ok(load.callCount <= 2, `Loaded the document ${load.callCount} times`);
			});

			test("status bar updates when the file changes on disk", async () => {
				const uri = await writeTempFile("readonly-live.md", "Hello world foo bar");
				await openWith(uri, READONLY_FIXTURE_VIEW_TYPE);
				assert.match(ext.exports.statusBarItem.text, /4 Words$/);

				await writeTempFile("readonly-live.md", "Hello world foo bar baz qux");
				await new Promise((resolve) => setTimeout(resolve, 500));

				assert.match(ext.exports.statusBarItem.text, /6 Words$/);
			});

			test("status bar keeps updating after VS Code closes the unused document", async () => {
				const uri = await writeTempFile("readonly-closed.md", "Hello world foo bar");
				await openWith(uri, READONLY_FIXTURE_VIEW_TYPE);
				let closed = false;
				const listener = vscode.workspace.onDidCloseTextDocument((doc) => {
					closed ||= doc.uri.toString() === uri.toString();
				});

				try {
					// VS Code only keeps a limited number of documents that no
					// editor is using, so opening more evicts the oldest ones.
					for (let i = 0; i < 60; i++) {
						await vscode.workspace.openTextDocument(await writeTempFile(`filler-${i}.txt`, "x"));
					}
					await new Promise((resolve) => setTimeout(resolve, 500));
				} finally {
					listener.dispose();
				}
				assert.ok(closed, "Expected VS Code to close the unused document");

				await writeTempFile("readonly-closed.md", "Hello world foo bar baz qux");
				await new Promise((resolve) => setTimeout(resolve, 500));

				assert.match(ext.exports.statusBarItem.text, /6 Words$/);
			});
		});
	});

	suite("word count color and arrow indicators", () => {
		// 4-word document used across all sub-suites
		setup(async () => {
			const doc = await vscode.workspace.openTextDocument({
				content: "Hello world foo bar",
				language: "markdown",
			});
			await vscode.window.showTextDocument(doc);
			await new Promise((resolve) => setTimeout(resolve, 100));
		});

		teardown(async () => {
			const config = vscode.workspace.getConfiguration("markdownWordCount");
			await config.update("minWordCount", undefined, vscode.ConfigurationTarget.Global);
			await config.update("maxWordCount", undefined, vscode.ConfigurationTarget.Global);
			await config.update("colorBelowMin", undefined, vscode.ConfigurationTarget.Global);
			await config.update("colorAboveMax", undefined, vscode.ConfigurationTarget.Global);
			await config.update("colorInRange", undefined, vscode.ConfigurationTarget.Global);
			await vscode.commands.executeCommand("workbench.action.closeActiveEditor");
		});

		test("no color when no limits are configured", () => {
			assert.strictEqual(ext.exports.statusBarItem.color, undefined);
		});

		test("no arrow when no limits are configured", () => {
			assert.match(ext.exports.statusBarItem.text, /4 Words$/);
		});

		suite("only minWordCount set, count below minimum", () => {
			setup(async () => {
				await vscode.workspace
					.getConfiguration("markdownWordCount")
					.update("minWordCount", 10, vscode.ConfigurationTarget.Global);
				await new Promise((resolve) => setTimeout(resolve, 100));
			});

			test("uses below-min color", () => {
				assert.strictEqual(ext.exports.statusBarItem.color, "#f44747");
			});

			test("shows no arrow (only one limit set)", () => {
				assert.match(ext.exports.statusBarItem.text, /4 Words$/);
			});
		});

		suite("only minWordCount set, count at or above minimum", () => {
			setup(async () => {
				await vscode.workspace
					.getConfiguration("markdownWordCount")
					.update("minWordCount", 3, vscode.ConfigurationTarget.Global);
				await new Promise((resolve) => setTimeout(resolve, 100));
			});

			test("uses in-range color", () => {
				assert.strictEqual(ext.exports.statusBarItem.color, "#89d185");
			});

			test("shows no arrow (only one limit set)", () => {
				assert.match(ext.exports.statusBarItem.text, /4 Words$/);
			});
		});

		suite("only maxWordCount set, count at or below maximum", () => {
			setup(async () => {
				await vscode.workspace
					.getConfiguration("markdownWordCount")
					.update("maxWordCount", 10, vscode.ConfigurationTarget.Global);
				await new Promise((resolve) => setTimeout(resolve, 100));
			});

			test("uses in-range color", () => {
				assert.strictEqual(ext.exports.statusBarItem.color, "#89d185");
			});

			test("shows no arrow (only one limit set)", () => {
				assert.match(ext.exports.statusBarItem.text, /4 Words$/);
			});
		});

		suite("only maxWordCount set, count above maximum", () => {
			setup(async () => {
				await vscode.workspace
					.getConfiguration("markdownWordCount")
					.update("maxWordCount", 3, vscode.ConfigurationTarget.Global);
				await new Promise((resolve) => setTimeout(resolve, 100));
			});

			test("uses above-max color", () => {
				assert.strictEqual(ext.exports.statusBarItem.color, "#f44747");
			});

			test("shows no arrow (only one limit set)", () => {
				assert.match(ext.exports.statusBarItem.text, /4 Words$/);
			});
		});

		suite("both limits set, count below minimum", () => {
			setup(async () => {
				const config = vscode.workspace.getConfiguration("markdownWordCount");
				await config.update("minWordCount", 10, vscode.ConfigurationTarget.Global);
				await config.update("maxWordCount", 20, vscode.ConfigurationTarget.Global);
				await new Promise((resolve) => setTimeout(resolve, 100));
			});

			test("uses below-min color", () => {
				assert.strictEqual(ext.exports.statusBarItem.color, "#f44747");
			});

			test("shows down arrow", () => {
				assert.match(ext.exports.statusBarItem.text, /↓ 4 Words$/);
			});
		});

		suite("both limits set, count in range", () => {
			setup(async () => {
				const config = vscode.workspace.getConfiguration("markdownWordCount");
				await config.update("minWordCount", 3, vscode.ConfigurationTarget.Global);
				await config.update("maxWordCount", 10, vscode.ConfigurationTarget.Global);
				await new Promise((resolve) => setTimeout(resolve, 100));
			});

			test("uses in-range color", () => {
				assert.strictEqual(ext.exports.statusBarItem.color, "#89d185");
			});

			test("shows no arrow", () => {
				assert.match(ext.exports.statusBarItem.text, /4 Words$/);
			});
		});

		suite("both limits set, count above maximum", () => {
			setup(async () => {
				const config = vscode.workspace.getConfiguration("markdownWordCount");
				await config.update("minWordCount", 1, vscode.ConfigurationTarget.Global);
				await config.update("maxWordCount", 3, vscode.ConfigurationTarget.Global);
				await new Promise((resolve) => setTimeout(resolve, 100));
			});

			test("uses above-max color", () => {
				assert.strictEqual(ext.exports.statusBarItem.color, "#f44747");
			});

			test("shows up arrow", () => {
				assert.match(ext.exports.statusBarItem.text, /↑ 4 Words$/);
			});
		});

		suite("custom colors", () => {
			setup(async () => {
				const config = vscode.workspace.getConfiguration("markdownWordCount");
				await config.update("minWordCount", 10, vscode.ConfigurationTarget.Global);
				await config.update("maxWordCount", 20, vscode.ConfigurationTarget.Global);
				await config.update("colorBelowMin", "#aabbcc", vscode.ConfigurationTarget.Global);
				await new Promise((resolve) => setTimeout(resolve, 100));
			});

			test("applies custom below-min color", () => {
				assert.strictEqual(ext.exports.statusBarItem.color, "#aabbcc");
			});
		});

		suite("custom in-range color", () => {
			setup(async () => {
				const config = vscode.workspace.getConfiguration("markdownWordCount");
				await config.update("minWordCount", 3, vscode.ConfigurationTarget.Global);
				await config.update("colorInRange", "#00ff00", vscode.ConfigurationTarget.Global);
				await new Promise((resolve) => setTimeout(resolve, 100));
			});

			test("applies custom in-range color", () => {
				assert.strictEqual(ext.exports.statusBarItem.color, "#00ff00");
			});
		});

		suite("custom above-max color", () => {
			setup(async () => {
				const config = vscode.workspace.getConfiguration("markdownWordCount");
				await config.update("maxWordCount", 3, vscode.ConfigurationTarget.Global);
				await config.update("colorAboveMax", "#ff00ff", vscode.ConfigurationTarget.Global);
				await new Promise((resolve) => setTimeout(resolve, 100));
			});

			test("applies custom above-max color", () => {
				assert.strictEqual(ext.exports.statusBarItem.color, "#ff00ff");
			});
		});
	});
});
