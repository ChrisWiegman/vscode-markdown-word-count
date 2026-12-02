import * as vscode from "vscode";
import { ParsedMarkdown, parseMarkdown } from "./parser";

interface WordCountLimits {
	minWords: number;
	maxWords: number;
}

interface ActiveMarkdown {
	document: vscode.TextDocument;
	// Only set when the document is open in a regular text editor. Custom
	// editors (such as VS Code's built-in Markdown Editor) render inside a
	// webview and do not expose their selection to other extensions.
	editor?: vscode.TextEditor;
}

const HEX_COLOR_RE = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

// Custom editors that always present their document as Markdown, even when the
// underlying file has a different language (the built-in Markdown Editor can
// also open .txt files, for example).
const MARKDOWN_CUSTOM_EDITOR_VIEW_TYPES = new Set([
	"vscode.markdown.editor",
	"vscode.markdown.preview.editor",
]);

const MARKDOWN_FILE_EXTENSION_RE = /\.(md|mkd|mkdn|mdwn|mdown|markdown|markdn|mdtxt|mdtext)$/i;

function validHexColor(value: string, fallback: string): string {
	return HEX_COLOR_RE.test(value) ? value : fallback;
}

function parsePositiveInteger(value: string): number {
	const parsed = Number.parseInt(value, 10);

	return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function getFrontmatterWordCountLimit(parsed: ParsedMarkdown, key: string): number {
	const field = parsed.frontmatterFields.find((item) => item.key === key);

	return field ? parsePositiveInteger(field.value) : 0;
}

function getWordCountLimits(parsed: ParsedMarkdown): WordCountLimits {
	const config = vscode.workspace.getConfiguration("markdownWordCount");
	const configuredMinWords = config.get<number>("minWordCount", 0);
	const configuredMaxWords = config.get<number>("maxWordCount", 0);
	const frontmatterMinWords = getFrontmatterWordCountLimit(parsed, "min-word-count");
	const frontmatterMaxWords = getFrontmatterWordCountLimit(parsed, "max-word-count");

	return {
		minWords: frontmatterMinWords || configuredMinWords,
		maxWords: frontmatterMaxWords || configuredMaxWords,
	};
}

function getSelectedText(editor: vscode.TextEditor): string {
	return editor.selections
		.filter((selection) => !selection.isEmpty)
		.map((selection) => editor.document.getText(selection))
		.join("\n");
}

function findOpenDocument(uri: vscode.Uri): vscode.TextDocument | undefined {
	const target = uri.toString();

	return vscode.workspace.textDocuments.find((document) => document.uri.toString() === target);
}

function isCountableCustomEditorDocument(document: vscode.TextDocument, viewType: string): boolean {
	return document.languageId === "markdown" || MARKDOWN_CUSTOM_EDITOR_VIEW_TYPES.has(viewType);
}

function getActiveCustomEditorInput(): vscode.TabInputCustom | undefined {
	const input = vscode.window.tabGroups.activeTabGroup.activeTab?.input;

	return input instanceof vscode.TabInputCustom ? input : undefined;
}

function buildDetails(parsed: ParsedMarkdown, selectedParsed?: ParsedMarkdown): string[] {
	const lines: string[] = [];

	lines.push(`Content: ${parsed.contentWords} words, ${parsed.contentChars} chars`);

	if (selectedParsed) {
		lines.push(`Selection: ${selectedParsed.contentWords} words, ${selectedParsed.contentChars} chars`);
	}

	if (parsed.hasFrontmatter && parsed.frontmatterFields.length > 0) {
		lines.push("");
		lines.push("Frontmatter:");

		for (const field of parsed.frontmatterFields) {
			lines.push(`  ${field.key}: ${field.words} words, ${field.chars} chars`);
		}
	}

	return lines;
}

export interface ExtensionApi {
	readonly statusBarItem: vscode.StatusBarItem;
}

export function activate(context: vscode.ExtensionContext): ExtensionApi {
	const statusBarItem = vscode.window.createStatusBarItem(
		vscode.StatusBarAlignment.Left,
		0,
	);

	statusBarItem.command = "markdownWordCount.showDetails";

	context.subscriptions.push(statusBarItem);

	// URIs we have asked VS Code to load because a custom editor that does not
	// keep a TextDocument open (e.g. a CustomEditorProvider) is showing them.
	const pendingDocumentLoads = new Set<string>();

	function loadDocumentForCustomEditor(input: vscode.TabInputCustom): void {
		const { uri, viewType } = input;
		const key = uri.toString();
		const isMarkdown = MARKDOWN_CUSTOM_EDITOR_VIEW_TYPES.has(viewType) || MARKDOWN_FILE_EXTENSION_RE.test(uri.path);

		if (pendingDocumentLoads.has(key) || !isMarkdown) {
			return;
		}

		pendingDocumentLoads.add(key);

		vscode.workspace.openTextDocument(uri).then(
			() => {
				pendingDocumentLoads.delete(key);
				updateStatusBar();
			},
			() => {
				// Leave the URI marked as pending so we do not retry a file
				// that cannot be read as text on every event.
			},
		);
	}

	function resolveActiveMarkdown(): ActiveMarkdown | undefined {
		const customInput = getActiveCustomEditorInput();

		if (customInput) {
			const document = findOpenDocument(customInput.uri);

			if (!document) {
				loadDocumentForCustomEditor(customInput);
				return undefined;
			}

			return isCountableCustomEditorDocument(document, customInput.viewType)
				? { document }
				: undefined;
		}

		const editor = vscode.window.activeTextEditor;

		if (editor && editor.document.languageId === "markdown") {
			return { document: editor.document, editor };
		}

		return undefined;
	}

	function parseActiveMarkdown(active: ActiveMarkdown): { parsed: ParsedMarkdown; selectedParsed?: ParsedMarkdown } {
		const parsed = parseMarkdown(active.document.getText());
		const selectedText = active.editor ? getSelectedText(active.editor) : "";
		const selectedParsed = selectedText ? parseMarkdown(selectedText, false) : undefined;

		return { parsed, selectedParsed };
	}

	function updateStatusBar(): void {
		const active = resolveActiveMarkdown();

		if (!active) {
			statusBarItem.hide();
			return;
		}

		const { parsed, selectedParsed } = parseActiveMarkdown(active);
		const wordCount = parsed.contentWords;

		const { minWords, maxWords } = getWordCountLimits(parsed);
		const config = vscode.workspace.getConfiguration("markdownWordCount");
		const colorBelowMin = validHexColor(config.get<string>("colorBelowMin", "#f44747"), "#f44747");
		const colorAboveMax = validHexColor(config.get<string>("colorAboveMax", "#f44747"), "#f44747");
		const colorInRange = validHexColor(config.get<string>("colorInRange", "#89d185"), "#89d185");

		const hasMin = minWords > 0;
		const hasMax = maxWords > 0;

		let color: string | undefined;
		let arrow = "";

		if (hasMin || hasMax) {
			const belowMin = hasMin && wordCount < minWords;
			const aboveMax = hasMax && wordCount > maxWords;

			if (belowMin) {
				color = colorBelowMin;

				if (hasMax) arrow = "↓ ";
			} else if (aboveMax) {
				color = colorAboveMax;

				if (hasMin) arrow = "↑ ";
			} else {
				color = colorInRange;
			}
		}

		statusBarItem.color = color;

		const countText = selectedParsed
			? `${wordCount} / ${selectedParsed.contentWords}`
			: `${wordCount}`;

		statusBarItem.text = `$(book) ${arrow}${countText} Words`;
		statusBarItem.tooltip = buildDetails(parsed, selectedParsed).join("\n");

		statusBarItem.show();
	}

	// Register command to show a detail panel in an information message
	context.subscriptions.push(
		vscode.commands.registerCommand("markdownWordCount.showDetails", () => {
			const active = resolveActiveMarkdown();

			if (!active) {
				return;
			}

			const { parsed, selectedParsed } = parseActiveMarkdown(active);

			vscode.window.showInformationMessage(buildDetails(parsed, selectedParsed).join("\n"));
		}),
	);

	context.subscriptions.push(
		vscode.window.onDidChangeActiveTextEditor(() => updateStatusBar()),
		vscode.window.tabGroups.onDidChangeTabs(() => updateStatusBar()),
		vscode.window.tabGroups.onDidChangeTabGroups(() => updateStatusBar()),
		// A custom editor's tab can become active before its TextDocument has
		// been synced to the extension host, so refresh once it arrives.
		vscode.workspace.onDidOpenTextDocument(() => updateStatusBar()),
	);

	context.subscriptions.push(
		vscode.workspace.onDidChangeTextDocument((event) => {
			if (event.document === resolveActiveMarkdown()?.document) {
				updateStatusBar();
			}
		}),
	);

	let selectionDebounceTimer: ReturnType<typeof setTimeout> | undefined;

	context.subscriptions.push({
		dispose: () => {
			if (selectionDebounceTimer !== undefined) {
				clearTimeout(selectionDebounceTimer);
			}
		},
	});

	context.subscriptions.push(
		vscode.window.onDidChangeTextEditorSelection((event) => {
			if (event.textEditor === vscode.window.activeTextEditor) {
				if (selectionDebounceTimer !== undefined) {
					clearTimeout(selectionDebounceTimer);
				}

				selectionDebounceTimer = setTimeout(() => {
					selectionDebounceTimer = undefined;
					updateStatusBar();
				}, 50);
			}
		}),
	);

	context.subscriptions.push(
		vscode.workspace.onDidChangeConfiguration((event: vscode.ConfigurationChangeEvent) => {
			if (event.affectsConfiguration("markdownWordCount")) {
				updateStatusBar();
			}
		}),
	);

	// Initialize for currently open editor
	updateStatusBar();

	return { statusBarItem };
}

export function deactivate(): void {
	// intentionally empty
}
